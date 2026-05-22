import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createSyncHealth, logSyncHealth } from "../_shared/sync-health.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

/**
 * meta-sync-insights — Syncs Meta (Facebook) Ads data for 3 client ad accounts.
 *
 * Uses a System User Token (permanent, no refresh needed) from Business Manager.
 * Syncs: accounts, campaigns, ad sets, ads, creatives, and daily insights.
 *
 * POST body: { from?: "YYYY-MM-DD", to?: "YYYY-MM-DD" }
 *   Defaults to last 3 days if omitted.
 */

const META_API = "https://graph.facebook.com/v21.0";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const SB_UPSERT_BATCH = 200;
const SLEEP_MS = 300;

function getSupabase() {
  return createClient(supabaseUrl, supabaseKey);
}

function jsonResponse(body: Record<string, any>, status: number, corsHeaders: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ── Config management ───────────────────────────────────────────────────────

interface MetaConfig {
  system_user_token: string;
  ad_account_ids: string[];
}

async function loadConfig(): Promise<MetaConfig | null> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("meta_config")
    .select("key, value")
    .in("key", ["system_user_token", "ad_account_ids"]);

  if (error || !data || data.length < 2) {
    console.error("Erro ao carregar config Meta:", error?.message);
    return null;
  }

  const map: Record<string, string> = {};
  for (const row of data) map[row.key] = row.value;

  if (!map.system_user_token || !map.ad_account_ids) return null;

  return {
    system_user_token: map.system_user_token,
    ad_account_ids: map.ad_account_ids.split(",").map((s) => s.trim()),
  };
}

// ── Meta Graph API call ─────────────────────────────────────────────────────

async function metaGet(
  endpoint: string,
  token: string,
  params?: Record<string, string>
): Promise<any> {
  const qs = new URLSearchParams({ access_token: token, ...params });
  const url = `${META_API}${endpoint}?${qs}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(url);

      if (resp.status === 429) {
        const wait = 5000 * (attempt + 1);
        console.warn(`Rate limited (429), aguardando ${wait}ms...`);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }

      if (!resp.ok) {
        const txt = await resp.text();
        console.error(`Meta API erro ${resp.status} [${endpoint}]: ${txt.slice(0, 400)}`);
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
          continue;
        }
        return null;
      }

      return await resp.json();
    } catch (e) {
      console.warn(`Tentativa ${attempt + 1}/3 falhou: ${e}`);
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
  return null;
}

// ── Fetch all pages (cursor-based pagination) ───────────────────────────────

async function fetchAllPaginated(
  endpoint: string,
  token: string,
  fields: string,
  extraParams?: Record<string, string>,
  limit = "500"
): Promise<any[]> {
  const allResults: any[] = [];
  let url: string | null = null;
  let isFirst = true;

  while (true) {
    let data: any;

    if (isFirst) {
      data = await metaGet(endpoint, token, {
        fields,
        limit,
        ...extraParams,
      });
      isFirst = false;
    } else {
      // Use the full paging.next URL directly
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const resp = await fetch(url!);
          if (resp.status === 429) {
            await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
            continue;
          }
          if (!resp.ok) {
            console.error(`Pagination erro: ${resp.status}`);
            return allResults;
          }
          data = await resp.json();
          break;
        } catch (e) {
          console.warn(`Pagination tentativa ${attempt + 1}/3: ${e}`);
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
    }

    if (!data) break;

    const results = data.data || [];
    allResults.push(...results);

    url = data.paging?.next || null;
    if (!url || results.length === 0) break;

    await new Promise((r) => setTimeout(r, SLEEP_MS));
  }

  return allResults;
}

// ── Parse helpers ───────────────────────────────────────────────────────────

/** Meta API returns budgets in cents — divide by 100 */
function centsToReal(val: any): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return isNaN(n) ? null : n / 100;
}

function parseNum(val: any): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return isNaN(n) ? null : n;
}

function findActionValue(actions: any[] | undefined, actionType: string): number {
  if (!actions) return 0;
  const found = actions.find((a: any) => a.action_type === actionType);
  return found ? Number(found.value) || 0 : 0;
}

// ── Parse account ───────────────────────────────────────────────────────────

function parseAccount(acct: any) {
  return {
    id: acct.id,
    name: acct.name || "",
    account_status: acct.account_status,
    currency: acct.currency || "BRL",
    timezone_name: acct.timezone_name || "America/Sao_Paulo",
    timezone_offset: acct.timezone_offset_hours_utc ?? -3,
    business_name: acct.business_name || null,
    amount_spent: centsToReal(acct.amount_spent),
    balance: centsToReal(acct.balance),
    spend_cap: centsToReal(acct.spend_cap),
    min_daily_budget: centsToReal(acct.min_daily_budget),
    synced_at: new Date().toISOString(),
  };
}

// ── Parse campaign ──────────────────────────────────────────────────────────

function parseCampaign(c: any, accountId: string) {
  return {
    id: c.id,
    account_id: accountId,
    name: c.name || "",
    status: c.status,
    effective_status: c.effective_status,
    objective: c.objective || null,
    buying_type: c.buying_type || null,
    daily_budget: centsToReal(c.daily_budget),
    lifetime_budget: centsToReal(c.lifetime_budget),
    budget_remaining: centsToReal(c.budget_remaining),
    bid_strategy: c.bid_strategy || null,
    special_ad_categories: c.special_ad_categories || [],
    start_time: c.start_time || null,
    stop_time: c.stop_time || null,
    created_time: c.created_time || null,
    updated_time: c.updated_time || null,
    synced_at: new Date().toISOString(),
  };
}

// ── Parse ad set ────────────────────────────────────────────────────────────

function parseAdset(a: any, accountId: string) {
  return {
    id: a.id,
    campaign_id: a.campaign_id,
    account_id: accountId,
    name: a.name || "",
    status: a.status,
    effective_status: a.effective_status,
    optimization_goal: a.optimization_goal || null,
    billing_event: a.billing_event || null,
    bid_amount: centsToReal(a.bid_amount),
    daily_budget: centsToReal(a.daily_budget),
    lifetime_budget: centsToReal(a.lifetime_budget),
    budget_remaining: centsToReal(a.budget_remaining),
    targeting: a.targeting || null,
    promoted_object: a.promoted_object || null,
    pacing_type: a.pacing_type || null,
    attribution_spec: a.attribution_spec || null,
    start_time: a.start_time || null,
    end_time: a.end_time || null,
    created_time: a.created_time || null,
    updated_time: a.updated_time || null,
    synced_at: new Date().toISOString(),
  };
}

// ── Parse ad + extract creative ─────────────────────────────────────────────

function parseAd(ad: any, accountId: string) {
  const creative = ad.creative || {};
  return {
    adRow: {
      id: ad.id,
      adset_id: ad.adset_id,
      campaign_id: ad.campaign_id,
      account_id: accountId,
      name: ad.name || "",
      status: ad.status,
      effective_status: ad.effective_status,
      creative_id: creative.id || null,
      tracking_specs: ad.tracking_specs || null,
      conversion_specs: ad.conversion_specs || null,
      created_time: ad.created_time || null,
      updated_time: ad.updated_time || null,
      synced_at: new Date().toISOString(),
    },
    creativeRow: creative.id
      ? {
          id: creative.id,
          account_id: accountId,
          name: creative.name || null,
          title: creative.title || null,
          body: creative.body || null,
          call_to_action_type: creative.call_to_action_type || null,
          image_url: creative.image_url || null,
          image_hash: creative.image_hash || null,
          thumbnail_url: creative.thumbnail_url || null,
          video_id: creative.video_id || null,
          object_story_spec: creative.object_story_spec || null,
          asset_feed_spec: creative.asset_feed_spec || null,
          status: creative.status || null,
          effective_status: creative.effective_status || null,
          synced_at: new Date().toISOString(),
        }
      : null,
  };
}

// ── Parse insight row ───────────────────────────────────────────────────────

function parseInsight(row: any) {
  const actions = row.actions;
  const actionValues = row.action_values;
  const purchases = findActionValue(actions, "purchase");
  const purchaseValue = findActionValue(actionValues, "purchase");

  // Meta API returns account_id without "act_" prefix in insights — normalize
  const rawAccountId = String(row.account_id || "");
  const accountId = rawAccountId.startsWith("act_") ? rawAccountId : `act_${rawAccountId}`;

  return {
    date_start: row.date_start,
    ad_id: row.ad_id,
    adset_id: row.adset_id,
    campaign_id: row.campaign_id,
    account_id: accountId,
    spend: parseNum(row.spend) ?? 0,
    impressions: parseNum(row.impressions) ?? 0,
    clicks: parseNum(row.clicks) ?? 0,
    inline_link_clicks: parseNum(row.inline_link_clicks) ?? 0,
    reach: parseNum(row.reach) ?? 0,
    frequency: parseNum(row.frequency) ?? 0,
    cpc: parseNum(row.cpc),
    cpm: parseNum(row.cpm),
    ctr: parseNum(row.ctr),
    cpp: parseNum(row.cpp),
    purchases,
    purchase_value: purchaseValue,
    add_to_cart: findActionValue(actions, "add_to_cart"),
    initiate_checkout: findActionValue(actions, "initiate_checkout"),
    leads: findActionValue(actions, "lead"),
    link_clicks: findActionValue(actions, "link_click"),
    landing_page_views: findActionValue(actions, "landing_page_view"),
    purchase_roas: purchaseValue && row.spend ? purchaseValue / Number(row.spend) : null,
    video_views: findActionValue(actions, "video_view"),
    video_p25: parseNum(row.video_p25_watched_actions?.[0]?.value) ?? 0,
    video_p50: parseNum(row.video_p50_watched_actions?.[0]?.value) ?? 0,
    video_p75: parseNum(row.video_p75_watched_actions?.[0]?.value) ?? 0,
    video_p100: parseNum(row.video_p100_watched_actions?.[0]?.value) ?? 0,
    post_engagement: findActionValue(actions, "post_engagement"),
    page_engagement: findActionValue(actions, "page_engagement"),
    actions_json: actions || null,
    action_values_json: actionValues || null,
    cost_per_action_type_json: row.cost_per_action_type || null,
    synced_at: new Date().toISOString(),
  };
}

// ── Batch upsert ────────────────────────────────────────────────────────────

/** Fetch creative details in batches of 50 using the Graph batch endpoint */
async function fetchCreativesBatch(creativeIds: string[], token: string, accountId: string): Promise<any[]> {
  const BATCH = 50;
  const results: any[] = [];
  for (let i = 0; i < creativeIds.length; i += BATCH) {
    const ids = creativeIds.slice(i, i + BATCH).join(",");
    const data = await metaGet("", token, {
      ids,
      fields: CREATIVE_DETAIL_FIELDS,
      thumbnail_width: "480",
      thumbnail_height: "480",
    });
    if (data) {
      for (const [id, c] of Object.entries(data as Record<string, any>)) {
        if ((c as any).error) continue;
        const oss = c.object_story_spec || null;
        const afs = c.asset_feed_spec || null;
        let imageUrl = c.image_url || null;
        let thumbUrl = c.thumbnail_url || null;
        // Fallback: extract from object_story_spec / asset_feed_spec
        if (!imageUrl && !thumbUrl) {
          const fallback = extractFallbackImage(oss, afs);
          if (fallback) thumbUrl = fallback;
        }
        results.push({
          id,
          account_id: accountId,
          name: c.name || null,
          title: c.title || null,
          body: c.body || null,
          call_to_action_type: c.call_to_action_type || null,
          image_url: imageUrl,
          image_hash: c.image_hash || null,
          thumbnail_url: thumbUrl,
          video_id: c.video_id || oss?.video_data?.video_id || afs?.videos?.[0]?.video_id || null,
          video_url: null,
          object_story_spec: oss,
          asset_feed_spec: afs,
          synced_at: new Date().toISOString(),
        });
      }
    }
    await new Promise((r) => setTimeout(r, SLEEP_MS));
  }
  return results;
}

async function upsertBatched(
  table: string,
  rows: any[],
  onConflict: string = "id"
): Promise<number> {
  if (rows.length === 0) return 0;
  const sb = getSupabase();
  let upserted = 0;

  for (let i = 0; i < rows.length; i += SB_UPSERT_BATCH) {
    const batch = rows.slice(i, i + SB_UPSERT_BATCH);
    const { error } = await sb
      .from(table)
      .upsert(batch, { onConflict });
    if (error) {
      console.error(`Erro upsert ${table} batch ${i}: ${error.message}`);
    } else {
      upserted += batch.length;
    }
  }

  return upserted;
}

// ── Field lists ─────────────────────────────────────────────────────────────

const ACCOUNT_FIELDS =
  "name,account_status,currency,timezone_name,timezone_offset_hours_utc," +
  "business_name,amount_spent,balance,spend_cap,min_daily_budget";

const CAMPAIGN_FIELDS =
  "id,name,status,effective_status,objective,buying_type,daily_budget," +
  "lifetime_budget,budget_remaining,bid_strategy,special_ad_categories," +
  "start_time,stop_time,created_time,updated_time";

const ADSET_FIELDS =
  "id,campaign_id,name,status,effective_status,optimization_goal," +
  "billing_event,bid_amount,daily_budget,lifetime_budget,budget_remaining," +
  "start_time,end_time,created_time,updated_time";

// Only fetch creative ID inline — details fetched separately to avoid payload limit
const AD_FIELDS =
  "id,adset_id,campaign_id,name,status,effective_status," +
  "creative{id},created_time,updated_time";

const CREATIVE_DETAIL_FIELDS =
  "id,name,title,body,call_to_action_type,image_url,image_hash," +
  "thumbnail_url,video_id,object_story_spec,asset_feed_spec";

/** Extract a fallback image URL from object_story_spec or asset_feed_spec */
function extractFallbackImage(oss: any, afs: any): string | null {
  if (oss) {
    // link_data.picture or link_data.image_url
    if (oss.link_data?.picture) return oss.link_data.picture;
    if (oss.link_data?.image_url) return oss.link_data.image_url;
    // video_data thumbnail
    if (oss.video_data?.image_url) return oss.video_data.image_url;
    // photo_data
    if (oss.photo_data?.url) return oss.photo_data.url;
    if (oss.photo_data?.image_url) return oss.photo_data.image_url;
  }
  if (afs) {
    // asset_feed_spec.images[0].url or .hash (url preferred)
    if (Array.isArray(afs.images) && afs.images.length > 0) {
      if (afs.images[0].url) return afs.images[0].url;
    }
  }
  return null;
}

const INSIGHT_FIELDS =
  "ad_id,adset_id,campaign_id,account_id," +
  "spend,impressions,clicks,inline_link_clicks,reach,frequency," +
  "cpc,cpm,ctr,cpp," +
  "actions,action_values,cost_per_action_type," +
  "video_p25_watched_actions,video_p50_watched_actions," +
  "video_p75_watched_actions,video_p100_watched_actions";

// ── Self-invoke for continuation ────────────────────────────────────────────

const TIME_LIMIT_MS = 120_000; // 120s safe margin (Supabase kills at ~150s)

async function selfInvoke(body: Record<string, any>): Promise<void> {
  const fnUrl = `${supabaseUrl}/functions/v1/meta-sync-insights`;
  try {
    // Fire-and-forget: don't await the full response
    fetch(fnUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify(body),
    }).catch((e) => console.error(`Self-invoke fetch error: ${e}`));
    console.log(`Self-invoked continuation: ${JSON.stringify(body)}`);
  } catch (e) {
    console.error(`Self-invoke error: ${e}`);
  }
}

// ── Targeted structure sync: fill gaps from meta_daily_insights ─────────────
// Fetches campaigns/adsets/ads that appear in insights but are missing or
// partially present in the structural tables. Works regardless of effective_status.

/** Paginate a Supabase table query to bypass the 1000-row default limit */
async function fetchAllIds(sb: any, table: string): Promise<Set<string>> {
  const PAGE = 1000;
  const ids = new Set<string>();
  let from = 0;
  while (true) {
    const { data, error } = await sb.from(table).select("id").range(from, from + PAGE - 1);
    if (error || !data || data.length === 0) break;
    for (const r of data) ids.add(r.id);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return ids;
}

async function fetchAllRowsFromTable<T>(sb: any, table: string, select: string): Promise<T[]> {
  const PAGE = 1000;
  const rows: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await sb.from(table).select(select).range(from, from + PAGE - 1);
    if (error || !data || data.length === 0) break;
    rows.push(...(data as T[]));
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return rows;
}

/** Paginate meta_daily_insights to get all distinct ad/adset/campaign IDs */
async function fetchAllInsightIds(sb: any): Promise<{
  adIds: Set<string>; adsetIds: Set<string>; campaignIds: Set<string>;
  adAccountMap: Map<string, string>; adsetAccountMap: Map<string, string>; campaignAccountMap: Map<string, string>;
}> {
  const PAGE = 1000;
  const adIds = new Set<string>();
  const adsetIds = new Set<string>();
  const campaignIds = new Set<string>();
  const adAccountMap = new Map<string, string>();
  const adsetAccountMap = new Map<string, string>();
  const campaignAccountMap = new Map<string, string>();
  let from = 0;
  while (true) {
    const { data, error } = await sb
      .from("meta_daily_insights")
      .select("ad_id, adset_id, campaign_id, account_id")
      .range(from, from + PAGE - 1);
    if (error || !data || data.length === 0) break;
    for (const r of data) {
      if (r.ad_id) { adIds.add(r.ad_id); adAccountMap.set(r.ad_id, r.account_id); }
      if (r.adset_id) { adsetIds.add(r.adset_id); adsetAccountMap.set(r.adset_id, r.account_id); }
      if (r.campaign_id) { campaignIds.add(r.campaign_id); campaignAccountMap.set(r.campaign_id, r.account_id); }
    }
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return { adIds, adsetIds, campaignIds, adAccountMap, adsetAccountMap, campaignAccountMap };
}

async function syncMissingStructure(token: string, metrics: Record<string, number>): Promise<void> {
  const sb = getSupabase();
  console.log("\n=== Sync Missing Structure ===");

  // 1. Get all ad/adset/campaign IDs that ever had spend (paginated)
  const { adIds, adsetIds, campaignIds, adAccountMap, adsetAccountMap, campaignAccountMap } =
    await fetchAllInsightIds(sb);

  if (adIds.size === 0 && adsetIds.size === 0 && campaignIds.size === 0) {
    console.log("  Nenhum dado em meta_daily_insights");
    return;
  }

  const allAdIds = [...adIds];
  const allAdsetIds = [...adsetIds];
  const allCampaignIds = [...campaignIds];

  // 2. Find which ones are missing or only partially present in structural tables.
  const [adRowsExisting, adsetRowsExisting, campaignRowsExisting, existingCreatives] = await Promise.all([
    fetchAllRowsFromTable<{ id: string; creative_id: string | null; account_id: string | null }>(
      sb,
      "meta_ads",
      "id,creative_id,account_id",
    ),
    fetchAllRowsFromTable<{ id: string; name: string | null; campaign_id: string | null }>(
      sb,
      "meta_adsets",
      "id,name,campaign_id",
    ),
    fetchAllRowsFromTable<{ id: string; name: string | null; account_id: string | null }>(
      sb,
      "meta_campaigns",
      "id,name,account_id",
    ),
    fetchAllIds(sb, "meta_creatives"),
  ]);

  const existingAds = new Map(adRowsExisting.map((row) => [row.id, row]));
  const existingAdsets = new Map(adsetRowsExisting.map((row) => [row.id, row]));
  const existingCampaigns = new Map(campaignRowsExisting.map((row) => [row.id, row]));

  const missingAdIds = allAdIds.filter((id) => {
    const row = existingAds.get(id);
    return !row || !row.creative_id;
  });
  const missingAdsetIds = allAdsetIds.filter((id) => {
    const row = existingAdsets.get(id);
    return !row || !row.name || !row.campaign_id;
  });
  const missingCampaignIds = allCampaignIds.filter((id) => {
    const row = existingCampaigns.get(id);
    return !row || !row.name;
  });

  console.log(`  Missing/partial: campaigns=${missingCampaignIds.length} adsets=${missingAdsetIds.length} ads=${missingAdIds.length}`);


  const BATCH_IDS = 50;

  // 3. Fetch missing campaigns
  if (missingCampaignIds.length > 0) {
    for (let i = 0; i < missingCampaignIds.length; i += BATCH_IDS) {
      const ids = missingCampaignIds.slice(i, i + BATCH_IDS).join(",");
      const data = await metaGet("", token, { ids, fields: CAMPAIGN_FIELDS });
      if (data) {
        const rows = Object.entries(data as Record<string, any>)
          .filter(([, c]) => !(c as any).error)
          .map(([id, c]: [string, any]) => {
          const accountId = campaignAccountMap.get(id) || c.account_id || "unknown";
          return parseCampaign({ ...c, id }, accountId);
        });
        if (rows.length > 0) {
          await upsertBatched("meta_campaigns", rows);
          metrics.campaigns += rows.length;
        }
      }
      await new Promise((r) => setTimeout(r, SLEEP_MS));
    }
    console.log(`  Synced missing campaigns: ${metrics.campaigns}`);
  }

  // 4. Fetch missing adsets
  if (missingAdsetIds.length > 0) {
    for (let i = 0; i < missingAdsetIds.length; i += BATCH_IDS) {
      const ids = missingAdsetIds.slice(i, i + BATCH_IDS).join(",");
      const data = await metaGet("", token, { ids, fields: ADSET_FIELDS });
      if (data) {
        const rows = Object.entries(data as Record<string, any>)
          .filter(([, a]) => !(a as any).error)
          .map(([id, a]: [string, any]) => {
          const accountId = adsetAccountMap.get(id) || a.account_id || "unknown";
          return parseAdset({ ...a, id }, accountId);
        });
        if (rows.length > 0) {
          await upsertBatched("meta_adsets", rows);
          metrics.adsets += rows.length;
        }
      }
      await new Promise((r) => setTimeout(r, SLEEP_MS));
    }
    console.log(`  Synced missing adsets: ${metrics.adsets}`);
  }

  // 5. Fetch missing/partial ads.
  const fetchedAdRows: any[] = [];
  if (missingAdIds.length > 0) {
    for (let i = 0; i < missingAdIds.length; i += BATCH_IDS) {
      const ids = missingAdIds.slice(i, i + BATCH_IDS).join(",");
      const data = await metaGet("", token, { ids, fields: AD_FIELDS });
      if (data) {
        for (const [id, ad] of Object.entries(data as Record<string, any>)) {
          if ((ad as any).error) continue; // skip deleted/invalid IDs
          const accountId = adAccountMap.get(id) || (ad as any).account_id || "unknown";
          const creativeId = (ad as any).creative?.id || null;
          fetchedAdRows.push({
            id,
            adset_id: (ad as any).adset_id || null,
            campaign_id: (ad as any).campaign_id || null,
            account_id: accountId,
            name: (ad as any).name || "",
            status: (ad as any).status,
            effective_status: (ad as any).effective_status,
            creative_id: creativeId,
            created_time: (ad as any).created_time || null,
            updated_time: (ad as any).updated_time || null,
            synced_at: new Date().toISOString(),
          });
        }
      }
      await new Promise((r) => setTimeout(r, SLEEP_MS));
    }

    for (const ad of fetchedAdRows) {
      existingAds.set(ad.id, {
        id: ad.id,
        creative_id: ad.creative_id,
        account_id: ad.account_id,
      });
    }
  }

  // 6. Fetch missing creatives for every insight ad that now has a creative_id.
  const creativeAccountMap = new Map<string, string>();
  for (const adId of allAdIds) {
    const ad = existingAds.get(adId);
    if (ad?.creative_id) {
      creativeAccountMap.set(ad.creative_id, ad.account_id || adAccountMap.get(adId) || "unknown");
    }
  }

  const missingCreativeIds = [...creativeAccountMap.keys()].filter((id) => !existingCreatives.has(id));
  if (missingCreativeIds.length > 0) {
    const creativeRowsByAccount = new Map<string, string[]>();
    for (const creativeId of missingCreativeIds) {
      const accountId = creativeAccountMap.get(creativeId) || "unknown";
      const ids = creativeRowsByAccount.get(accountId) || [];
      ids.push(creativeId);
      creativeRowsByAccount.set(accountId, ids);
    }

    for (const [accountId, ids] of creativeRowsByAccount) {
      const rows = await fetchCreativesBatch(ids, token, accountId);
      if (rows.length > 0) {
        await upsertBatched("meta_creatives", rows);
        metrics.creatives += rows.length;
      }
    }
    console.log(`  Synced missing creatives: ${metrics.creatives}`);
  }

  // 7. Upsert ads after creatives so FK-constrained schemas keep accepting rows.
  if (fetchedAdRows.length > 0) {
    await upsertBatched("meta_ads", fetchedAdRows);
    metrics.ads += fetchedAdRows.length;
    console.log(`  Synced missing/partial ads: ${metrics.ads}`);
  }
}

// ── Sync one account (all steps) ────────────────────────────────────────────

// ── Sync structure from insights (efficient for large accounts) ──────────
// Reads ad_ids from meta_daily_insights for a specific account,
// then batch-fetches ads + creatives via the ?ids= endpoint.
async function syncStructureFromInsights(
  accountId: string,
  token: string,
  metrics: Record<string, number>,
  skipVideos = false,
): Promise<void> {
  const sb = getSupabase();
  console.log(`\n--- syncStructureFromInsights: ${accountId} ---`);

  // 1. Get all unique ad_ids, adset_ids, campaign_ids from insights for this account
  const PAGE = 1000;
  const adIds = new Set<string>();
  const adsetIds = new Set<string>();
  const campaignIds = new Set<string>();
  let from = 0;
  while (true) {
    const { data, error } = await sb
      .from("meta_daily_insights")
      .select("ad_id, adset_id, campaign_id")
      .eq("account_id", accountId)
      .range(from, from + PAGE - 1);
    if (error || !data || data.length === 0) break;
    for (const r of data) {
      if (r.ad_id) adIds.add(r.ad_id);
      if (r.adset_id) adsetIds.add(r.adset_id);
      if (r.campaign_id) campaignIds.add(r.campaign_id);
    }
    if (data.length < PAGE) break;
    from += PAGE;
  }
  console.log(`  Insights: ${adIds.size} ads, ${adsetIds.size} adsets, ${campaignIds.size} campaigns`);

  // 2. Check which are already in the DB
  const existingAds = await fetchAllIds(sb, "meta_ads");
  const existingAdsets = await fetchAllIds(sb, "meta_adsets");
  const existingCampaigns = await fetchAllIds(sb, "meta_campaigns");
  const existingCreatives = await fetchAllIds(sb, "meta_creatives");

  const missingCampaignIds = [...campaignIds].filter((id) => !existingCampaigns.has(id));
  const missingAdsetIds = [...adsetIds].filter((id) => !existingAdsets.has(id));
  const missingAdIds = [...adIds].filter((id) => !existingAds.has(id));

  console.log(`  Missing: ${missingCampaignIds.length} campaigns, ${missingAdsetIds.length} adsets, ${missingAdIds.length} ads`);

  const BATCH_IDS = 50;

  // 3. Fetch missing campaigns
  for (let i = 0; i < missingCampaignIds.length; i += BATCH_IDS) {
    const ids = missingCampaignIds.slice(i, i + BATCH_IDS).join(",");
    const data = await metaGet("", token, { ids, fields: CAMPAIGN_FIELDS });
    if (data) {
      const rows = Object.entries(data as Record<string, any>)
        .filter(([, c]) => !(c as any).error)
        .map(([id, c]: [string, any]) => parseCampaign({ ...c, id }, accountId));
      if (rows.length > 0) {
        await upsertBatched("meta_campaigns", rows);
        metrics.campaigns += rows.length;
      }
    }
    await new Promise((r) => setTimeout(r, SLEEP_MS));
  }
  if (missingCampaignIds.length > 0) console.log(`  Synced campaigns: ${metrics.campaigns}`);

  // 4. Fetch missing adsets
  for (let i = 0; i < missingAdsetIds.length; i += BATCH_IDS) {
    const ids = missingAdsetIds.slice(i, i + BATCH_IDS).join(",");
    const data = await metaGet("", token, { ids, fields: ADSET_FIELDS });
    if (data) {
      const rows = Object.entries(data as Record<string, any>)
        .filter(([, a]) => !(a as any).error)
        .map(([id, a]: [string, any]) => parseAdset({ ...a, id }, accountId));
      if (rows.length > 0) {
        await upsertBatched("meta_adsets", rows);
        metrics.adsets += rows.length;
      }
    }
    await new Promise((r) => setTimeout(r, SLEEP_MS));
  }
  if (missingAdsetIds.length > 0) console.log(`  Synced adsets: ${metrics.adsets}`);

  // 5. Fetch missing ads
  const adRows: any[] = [];
  for (let i = 0; i < missingAdIds.length; i += BATCH_IDS) {
    const ids = missingAdIds.slice(i, i + BATCH_IDS).join(",");
    const data = await metaGet("", token, { ids, fields: AD_FIELDS });
    if (data) {
      for (const [id, ad] of Object.entries(data as Record<string, any>)) {
        if ((ad as any).error) continue;
        const creativeId = (ad as any).creative?.id || null;
        adRows.push({
          id,
          adset_id: (ad as any).adset_id || null,
          campaign_id: (ad as any).campaign_id || null,
          account_id: accountId,
          name: (ad as any).name || "",
          status: (ad as any).status,
          effective_status: (ad as any).effective_status,
          creative_id: creativeId,
          created_time: (ad as any).created_time || null,
          updated_time: (ad as any).updated_time || null,
          synced_at: new Date().toISOString(),
        });
      }
    }
    await new Promise((r) => setTimeout(r, SLEEP_MS));
  }
  if (adRows.length > 0) {
    await upsertBatched("meta_ads", adRows);
    metrics.ads += adRows.length;
  }
  console.log(`  Synced ads: ${adRows.length}`);

  // 6. Find ALL creative_ids from ads in DB (not just new ones)
  // so we can fetch any that are missing from meta_creatives
  const allAdsForAccount: any[] = [];
  let adsFrom = 0;
  while (true) {
    const { data, error } = await sb
      .from("meta_ads")
      .select("creative_id")
      .eq("account_id", accountId)
      .not("creative_id", "is", null)
      .range(adsFrom, adsFrom + PAGE - 1);
    if (error || !data || data.length === 0) break;
    allAdsForAccount.push(...data);
    if (data.length < PAGE) break;
    adsFrom += PAGE;
  }
  const allCreativeIds = [...new Set(allAdsForAccount.map((a) => a.creative_id))];
  const missingCreativeIds = allCreativeIds.filter((id) => !existingCreatives.has(id));
  console.log(`  Creatives: ${allCreativeIds.length} total, ${missingCreativeIds.length} missing`);

  // 7. Fetch missing creatives
  if (missingCreativeIds.length > 0) {
    const creativeRows = await fetchCreativesBatch(missingCreativeIds, token, accountId);
    if (creativeRows.length > 0) {
      await upsertBatched("meta_creatives", creativeRows);
      metrics.creatives += creativeRows.length;
    }
    console.log(`  Synced creatives: ${creativeRows.length}`);

    // 7b. Video URLs
    if (!skipVideos) {
      const videoCreatives = creativeRows.filter((c: any) => c.video_id && !c.video_url);
      if (videoCreatives.length > 0) {
        console.log(`  Fetching ${videoCreatives.length} video URL(s)...`);
        for (const vc of videoCreatives) {
          const videoData = await metaGet(`/${vc.video_id}`, token, {
            fields: "source,picture",
          });
          if (videoData) {
            await sb
              .from("meta_creatives")
              .update({
                video_url: videoData.source || null,
                thumbnail_url: videoData.picture || vc.thumbnail_url,
                synced_at: new Date().toISOString(),
              })
              .eq("id", vc.id);
            metrics.videos++;
          }
          await new Promise((r) => setTimeout(r, SLEEP_MS));
        }
      }
    }
  }

  // 8. Refresh stale creatives (image/video URLs expire on Meta CDN)
  const staleThreshold = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const { data: staleCreatives } = await sb
    .from("meta_creatives")
    .select("id")
    .eq("account_id", accountId)
    .lt("synced_at", staleThreshold)
    .limit(500);

  if (staleCreatives && staleCreatives.length > 0) {
    const staleIds = staleCreatives.map((c) => c.id);
    console.log(`  Refreshing ${staleIds.length} stale creative URL(s)...`);
    const refreshedRows = await fetchCreativesBatch(staleIds, token, accountId);
    if (refreshedRows.length > 0) {
      await upsertBatched("meta_creatives", refreshedRows);
      metrics.creatives += refreshedRows.length;
    }
  }

  console.log(`  Done: campaigns=${metrics.campaigns} adsets=${metrics.adsets} ads=${metrics.ads} creatives=${metrics.creatives}`);
}

async function syncOneAccount(
  accountId: string,
  token: string,
  fromDate: string,
  toDate: string,
  metrics: Record<string, number>,
  insightsOnly = false,
  structureOnly = false,
  skipVideos = false,
  health: { errors: string[] } = { errors: [] },
): Promise<void> {
  console.log(`\n--- Conta: ${accountId} ---`);

  // 1. Sync account info
  const acctData = await metaGet(`/${accountId}`, token, {
    fields: ACCOUNT_FIELDS,
  });
  if (acctData) {
    await upsertBatched("meta_ad_accounts", [parseAccount(acctData)]);
    metrics.accounts++;
    console.log(`  Account: ${acctData.name}`);
  }

  await new Promise((r) => setTimeout(r, SLEEP_MS));

  // structure_step: "campaigns", "adsets", "ads" — run only that step
  // When not set, runs all steps (original behavior)
  const step = (health as any)._structureStep as string | undefined;
  const shouldRun = (s: string) => !insightsOnly && (!step || step === s);

  if (shouldRun("campaigns")) {
  // 2. Sync campaigns (all statuses)
  const campaigns = await fetchAllPaginated(
    `/${accountId}/campaigns`,
    token,
    CAMPAIGN_FIELDS
  );
  const campaignSummary = await metaGet(`/${accountId}/campaigns`, token, {
    summary: "total_count",
    limit: "1",
  });
  const expectedCampaigns = campaignSummary?.summary?.total_count;
  if (expectedCampaigns && campaigns.length < expectedCampaigns) {
    const gap = expectedCampaigns - campaigns.length;
    console.warn(`  AVISO: campaigns esperadas=${expectedCampaigns} recebidas=${campaigns.length} gap=${gap}`);
    health.errors.push(`campaigns_gap:${gap}/${expectedCampaigns}`);
  }
  if (campaigns.length > 0) {
    const campaignRows = campaigns.map((c) => parseCampaign(c, accountId));
    await upsertBatched("meta_campaigns", campaignRows);
    metrics.campaigns += campaignRows.length;
    console.log(`  Campaigns: ${campaignRows.length}`);
  }
  await new Promise((r) => setTimeout(r, SLEEP_MS));
  }

  if (shouldRun("adsets")) {
  // 3. Sync ad sets (all statuses)
  const adsets = await fetchAllPaginated(
    `/${accountId}/adsets`,
    token,
    ADSET_FIELDS
  );
  const adsetSummary = await metaGet(`/${accountId}/adsets`, token, {
    summary: "total_count",
    limit: "1",
  });
  const expectedAdsets = adsetSummary?.summary?.total_count;
  if (expectedAdsets && adsets.length < expectedAdsets) {
    const gap = expectedAdsets - adsets.length;
    console.warn(`  AVISO: adsets esperados=${expectedAdsets} recebidos=${adsets.length} gap=${gap}`);
    health.errors.push(`adsets_gap:${gap}/${expectedAdsets}`);
  }
  if (adsets.length > 0) {
    const adsetRows = adsets.map((a) => parseAdset(a, accountId));
    await upsertBatched("meta_adsets", adsetRows);
    metrics.adsets += adsetRows.length;
    console.log(`  Ad Sets: ${adsetRows.length}`);
  }
  await new Promise((r) => setTimeout(r, SLEEP_MS));
  }

  if (shouldRun("ads")) {
  // 4. Sync ads + inline creatives (all statuses)
  const ads = await fetchAllPaginated(
    `/${accountId}/ads`,
    token,
    AD_FIELDS,
    undefined,
    "100"
  );
  const adSummary = await metaGet(`/${accountId}/ads`, token, {
    summary: "total_count",
    limit: "1",
  });
  const expectedAds = adSummary?.summary?.total_count;
  if (expectedAds && ads.length < expectedAds) {
    const gap = expectedAds - ads.length;
    console.warn(`  AVISO: ads esperados=${expectedAds} recebidos=${ads.length} gap=${gap}`);
    health.errors.push(`ads_gap:${gap}/${expectedAds}`);
  }
  if (ads.length > 0) {
    const adRows = ads.map((ad: any) => ({
      id: ad.id,
      adset_id: ad.adset_id,
      campaign_id: ad.campaign_id,
      account_id: accountId,
      name: ad.name || "",
      status: ad.status,
      effective_status: ad.effective_status,
      creative_id: ad.creative?.id || null,
      created_time: ad.created_time || null,
      updated_time: ad.updated_time || null,
      synced_at: new Date().toISOString(),
    }));

    // Collect unique creative IDs to fetch details separately
    const uniqueCreativeIds = [...new Set(
      adRows.map((a: any) => a.creative_id).filter(Boolean) as string[]
    )];

    // Fetch creative details in batches of 50
    let creativeRows: any[] = [];
    if (uniqueCreativeIds.length > 0) {
      creativeRows = await fetchCreativesBatch(uniqueCreativeIds, token, accountId);
    }

    // Upsert creatives first (ads may reference them via FK)
    if (creativeRows.length > 0) {
      await upsertBatched("meta_creatives", creativeRows);
      metrics.creatives += creativeRows.length;
    }

    await upsertBatched("meta_ads", adRows);
    metrics.ads += adRows.length;
    console.log(`  Ads: ${adRows.length}, Creatives: ${creativeRows.length}`);

    // 4b. Fetch video URLs for video creatives
    if (skipVideos) {
      console.log(`  Skipping video URL fetch (skip_videos=true)`);
    }
    const videoCreatives = skipVideos ? [] : creativeRows.filter(
      (c: any) => c.video_id && !c.video_url
    );
    if (videoCreatives.length > 0) {
      console.log(`  Fetching ${videoCreatives.length} video URL(s)...`);
      const sb = getSupabase();
      for (const vc of videoCreatives) {
        const videoData = await metaGet(`/${vc.video_id}`, token, {
          fields: "source,picture",
        });
        if (videoData) {
          await sb
            .from("meta_creatives")
            .update({
              video_url: videoData.source || null,
              thumbnail_url: videoData.picture || vc.thumbnail_url,
              synced_at: new Date().toISOString(),
            })
            .eq("id", vc.id);
          metrics.videos++;
        }
        await new Promise((r) => setTimeout(r, SLEEP_MS));
      }
    }
  }
  } // end if shouldRun("ads")

  await new Promise((r) => setTimeout(r, SLEEP_MS));

  if (structureOnly) {
    console.log(`  Skipping insights (structure_only=true)`);
    return;
  }

  // 5. Sync daily insights — one day at a time to avoid API truncation
  const WINDOW_DAYS = 1;
  const from = new Date(fromDate + "T00:00:00Z");
  const to = new Date(toDate + "T00:00:00Z");

  let windowStart = new Date(from);
  while (windowStart <= to) {
    const windowEnd = new Date(Math.min(
      windowStart.getTime() + (WINDOW_DAYS - 1) * 86400000,
      to.getTime(),
    ));
    const winFrom = windowStart.toISOString().slice(0, 10);
    const winTo = windowEnd.toISOString().slice(0, 10);

    const timeRange = JSON.stringify({ since: winFrom, until: winTo });
    const insights = await fetchAllPaginated(
      `/${accountId}/insights`,
      token,
      INSIGHT_FIELDS,
      {
        level: "ad",
        time_increment: "1",
        time_range: timeRange,
      }
    );
    if (insights.length > 0) {
      const insightRows = insights.map(parseInsight);
      await upsertBatched(
        "meta_daily_insights",
        insightRows,
        "date_start,ad_id"
      );
      metrics.insights += insightRows.length;
      console.log(`  Insights ${winFrom}→${winTo}: ${insightRows.length} rows`);
    }

    windowStart = new Date(windowEnd.getTime() + 86400000);
    await new Promise((r) => setTimeout(r, SLEEP_MS));
  }
}

// ── Handler ─────────────────────────────────────────────────────────────────

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method === "GET") {
    return jsonResponse(
      {
        status: "running",
        service: "meta-sync-insights",
        timestamp: new Date().toISOString(),
      },
      200,
      corsHeaders,
    );
  }

  if (req.method === "POST") {
    const startTime = Date.now();
    const correlationId = crypto.randomUUID();
    const health: any = createSyncHealth("meta-sync-insights");
    health.metadata = { ...health.metadata, correlation_id: correlationId };
    console.log(`[${correlationId}] Starting meta-sync-insights...`);

    try {
      let body: any = {};
      try {
        body = await req.json();
      } catch {
        // empty body
      }

      // fill_gaps mode: fetch missing campaigns/adsets/ads from meta_daily_insights
      const fillGaps: boolean = body.fill_gaps === true;

      // Default: last 3 days
      const now = new Date();
      const defaultTo = now.toISOString().slice(0, 10);
      const defaultFrom = new Date(now.getTime() - 3 * 86400000)
        .toISOString()
        .slice(0, 10);

      const fromDate = body.from || defaultFrom;
      const toDate = body.to || defaultTo;
      // Optional: sync a single account
      const singleAccount: string | undefined = body.account;
      // Continuation: which accounts still need syncing (set by self-invoke)
      const pendingAccounts: string[] | undefined = body._pending;
      // Skip campaigns/adsets/ads/creatives — only sync account info + insights
      const insightsOnly: boolean = body.insights_only === true;
      // Skip insights — only sync account info + campaigns/adsets/ads/creatives
      const structureOnly: boolean = body.structure_only === true;
      // Skip video URL fetching (faster structure sync)
      const skipVideos: boolean = body.skip_videos === true;
      // Sync only a specific structure step: "campaigns", "adsets", or "ads"
      const structureStep: string | undefined = body.structure_step;

      console.log(`=== Meta Ads Sync: ${fromDate} a ${toDate}${structureStep ? ` [step=${structureStep}]` : ''} ===`);

      const config = await loadConfig();
      if (!config) {
        health.errors.push("config_not_found");
        await logSyncHealth(health);
        return jsonResponse(
          { error: "Config Meta nao encontrada (system_user_token ou ad_account_ids)" },
          500,
          corsHeaders,
        );
      }

      const token = config.system_user_token;

      // fill_gaps mode: targeted sync of missing structural data from insights
      if (fillGaps) {
        console.log("=== Fill Gaps Mode ===");
        const metrics: Record<string, any> = { campaigns: 0, adsets: 0, ads: 0, creatives: 0 };
        await syncMissingStructure(token, metrics);
        health.synced = metrics.campaigns + metrics.adsets + metrics.ads + metrics.creatives;
        health.metadata = { correlation_id: correlationId, mode: "fill_gaps", ...metrics };
        await logSyncHealth(health);
        const elapsed = Date.now() - startTime;
        return jsonResponse(
          { status: "ok", mode: "fill_gaps", ...metrics, elapsed_ms: elapsed },
          200,
          corsHeaders,
        );
      }

      // refresh_creatives mode: only re-fetch creative URLs in batches (no campaigns/ads/insights)
      const refreshCreatives: boolean = body.refresh_creatives === true;
      if (refreshCreatives) {
        console.log("=== Refresh Creatives Mode ===");
        const sb = getSupabase();
        const batchLimit = body.batch_size || 200;
        const { data: staleCreatives } = await sb
          .from("meta_creatives")
          .select("id, account_id")
          .lt("synced_at", new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString()) // older than 1h
          .order("synced_at", { ascending: true })
          .limit(batchLimit);

        let refreshed = 0;
        if (staleCreatives && staleCreatives.length > 0) {
          // Group by account
          const byAccount = new Map<string, string[]>();
          for (const c of staleCreatives) {
            const ids = byAccount.get(c.account_id) || [];
            ids.push(c.id);
            byAccount.set(c.account_id, ids);
          }
          for (const [accountId, ids] of byAccount) {
            const rows = await fetchCreativesBatch(ids, token, accountId);
            if (rows.length > 0) {
              await upsertBatched("meta_creatives", rows);
              refreshed += rows.length;
            }
          }
        }
        const remaining = await sb.from("meta_creatives")
          .select("id", { count: "exact", head: true })
          .lt("synced_at", new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString());

        health.synced = refreshed;
        health.metadata = { correlation_id: correlationId, mode: "refresh_creatives", refreshed, remaining: remaining.count || 0 };
        await logSyncHealth(health);
        const elapsed = Date.now() - startTime;
        return jsonResponse(
          { status: "ok", mode: "refresh_creatives", refreshed, remaining: remaining.count || 0, elapsed_ms: elapsed },
          200,
          corsHeaders,
        );
      }

      // sync_from_insights mode: efficient structure sync for large accounts
      const syncFromInsights: boolean = body.sync_from_insights === true;
      if (syncFromInsights && singleAccount) {
        console.log(`=== Sync From Insights Mode: ${singleAccount} ===`);
        const metrics: Record<string, any> = { campaigns: 0, adsets: 0, ads: 0, creatives: 0, videos: 0 };
        await syncStructureFromInsights(singleAccount, token, metrics, skipVideos);
        health.synced = metrics.campaigns + metrics.adsets + metrics.ads + metrics.creatives;
        health.metadata = { correlation_id: correlationId, mode: "sync_from_insights", account: singleAccount, ...metrics };
        await logSyncHealth(health);
        const elapsed = Date.now() - startTime;
        return jsonResponse(
          { status: "ok", mode: "sync_from_insights", ...metrics, elapsed_ms: elapsed },
          200,
          corsHeaders,
        );
      }

      const accountIds = pendingAccounts
        ? pendingAccounts
        : singleAccount
          ? [singleAccount]
          : config.ad_account_ids;

      console.log(`${accountIds.length} conta(s) para sincronizar${pendingAccounts ? " (continuacao)" : ""}`);
      // Pass structure_step to syncOneAccount via health object
      if (structureStep) health._structureStep = structureStep;

      const metrics: Record<string, any> = {
        accounts: 0,
        campaigns: 0,
        adsets: 0,
        ads: 0,
        creatives: 0,
        insights: 0,
        videos: 0,
        api_errors: [] as string[],
      };

      const completedAccounts: string[] = [];

      for (let i = 0; i < accountIds.length; i++) {
        const accountId = accountIds[i];

        // Check time limit before starting a new account
        const elapsed = Date.now() - startTime;
        if (elapsed > TIME_LIMIT_MS && i > 0) {
          // Self-invoke with remaining accounts
          const remaining = accountIds.slice(i);
          console.log(`\nTempo limite (${Math.round(elapsed / 1000)}s). Enfileirando ${remaining.length} conta(s) restantes...`);
          await selfInvoke({ from: fromDate, to: toDate, _pending: remaining, insights_only: insightsOnly || undefined });

          health.synced = metrics.insights;
          health.errors.push("timeout_self_invoked");
          health.metadata = { correlation_id: correlationId, ...metrics, period: `${fromDate} to ${toDate}`, accounts_completed: completedAccounts, accounts_queued: remaining };
          await logSyncHealth(health);

          return jsonResponse(
            {
              status: "continued",
              ...metrics,
              elapsed_ms: elapsed,
              period: { from: fromDate, to: toDate },
              accounts_completed: completedAccounts,
              accounts_queued: remaining,
            },
            200,
            corsHeaders,
          );
        }

        await syncOneAccount(accountId, token, fromDate, toDate, metrics, insightsOnly, structureOnly, skipVideos, health);
        completedAccounts.push(accountId);
      }

      // Update last_sync_at
      const sb = getSupabase();
      await sb.from("meta_config").upsert([
        {
          key: "last_sync_at",
          value: JSON.stringify({
            timestamp: new Date().toISOString(),
            metrics,
            period: { from: fromDate, to: toDate },
          }),
          updated_at: new Date().toISOString(),
        },
      ]);

      health.synced = metrics.insights;
      health.metadata = { correlation_id: correlationId, ...metrics, period: `${fromDate} to ${toDate}`, accounts_synced: completedAccounts.length };
      await logSyncHealth(health);

      const elapsed = Date.now() - startTime;
      console.log(`\n=== Concluido em ${elapsed}ms ===`);
      console.log(JSON.stringify(metrics, null, 2));

      return jsonResponse(
        {
          status: "ok",
          ...metrics,
          elapsed_ms: elapsed,
          period: { from: fromDate, to: toDate },
          accounts_synced: completedAccounts.length,
        },
        200,
        corsHeaders,
      );
    } catch (e) {
      console.error(`Erro fatal Meta sync: ${e}`);
      health.errors.push(String(e));
      await logSyncHealth(health);
      return jsonResponse(
        {
          error: String(e),
          elapsed_ms: Date.now() - startTime,
        },
        500,
        corsHeaders,
      );
    }
  }

  return new Response("Method not allowed", { status: 405, headers: corsHeaders });
});
