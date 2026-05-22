import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { META_TAX_MULTIPLIER } from "@/lib/sg-utils";
import type { DateRange, MetaInsightsSummary } from "@/lib/sg-types";

const PAGE_SIZE = 1000;

async function fetchInsights(startDate: string, endDate: string, accountId?: string, excludeAccountId?: string) {
  const rows: any[] = [];
  let from = 0;

  while (true) {
    let query = supabaseSG
      .from("meta_daily_insights")
      .select(
        "date_start, ad_id, adset_id, campaign_id, account_id, spend, impressions, clicks, reach, cpc, cpm, ctr, purchases, purchase_value"
      )
      .gte("date_start", startDate)
      .lte("date_start", endDate);

    if (accountId) {
      query = query.eq("account_id", accountId);
    } else if (excludeAccountId) {
      query = query.neq("account_id", excludeAccountId);
    }

    const { data, error } = await query.range(from, from + PAGE_SIZE - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function fetchAllRows<T>(table: string, select: string): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabaseSG
      .from(table)
      .select(select)
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    if (!data?.length) break;
    rows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

interface QueryOptions {
  enabled?: boolean;
}

export function useMetaInsights(range: DateRange, accountId?: string | null, excludeAccountId?: string, options: QueryOptions = {}) {
  return useQuery<MetaInsightsSummary>({
    queryKey: ["sg-meta-insights", range.startDate, range.endDate, accountId ?? "all", excludeAccountId ?? ""],
    queryFn: async () => {
      const [rows, adsRows, creativesRows, campaignsRows] = await Promise.all([
        fetchInsights(range.startDate, range.endDate, accountId ?? undefined, excludeAccountId),
        fetchAllRows<{ id: string; creative_id: string | null }>("meta_ads", "id,creative_id"),
        fetchAllRows<{ id: string; product_category: string | null }>("meta_creatives", "id,product_category"),
        fetchAllRows<{ id: string; product_category: string | null }>("meta_campaigns", "id,product_category"),
      ]);

      // Build lookup maps for category resolution
      const adToCreative = new Map<string, string>();
      for (const ad of adsRows) {
        if (ad.creative_id) adToCreative.set(ad.id, ad.creative_id);
      }
      const creativeToCategory = new Map<string, string>();
      for (const c of creativesRows) {
        if (c.product_category) creativeToCategory.set(c.id, c.product_category);
      }
      // Fallback: campaign.product_category (for ads not in meta_ads catalog)
      const campaignToCategory = new Map<string, string>();
      for (const c of campaignsRows) {
        if (c.product_category) campaignToCategory.set(c.id, c.product_category);
      }

      let totalSpend = 0;
      let totalImpressions = 0;
      let totalClicks = 0;
      let totalReach = 0;
      let totalPurchases = 0;
      let totalPurchaseValue = 0;

      const dailyMap = new Map<string, { spend: number; impressions: number; clicks: number }>();
      const accountMap = new Map<string, number>();
      const uncategorizedMap = new Map<string, number>(); // creativeId → spend
      // Tracks campaigns whose ads can't resolve to a creative (ad not in
      // meta_ads) AND campaign has no product_category — the "invisible"
      // portion of "sem categoria" that the UI previously couldn't list.
      // Stores account_id too so upsert can satisfy NOT NULL on meta_campaigns.
      const uncategorizedCampaignMap = new Map<string, { spend: number; accountId: string }>();
      const campaignMap = new Map<
        string,
        { spend: number; impressions: number; clicks: number; purchases: number; name: string }
      >();
      const adsetMap = new Map<string, { spend: number; impressions: number; clicks: number }>();
      const adMap = new Map<string, { spend: number; impressions: number; clicks: number }>();
      const categoryMap = new Map<string, { spend: number; purchase_value: number }>();

      for (const r of rows) {
        const spend = (r.spend || 0) * META_TAX_MULTIPLIER;
        const impressions = r.impressions || 0;
        const clicks = r.clicks || 0;
        const reach = r.reach || 0;
        const purchases = r.purchases || 0;
        const purchaseValue = r.purchase_value || 0;

        totalSpend += spend;
        totalImpressions += impressions;
        totalClicks += clicks;
        totalReach += reach;
        totalPurchases += purchases;
        totalPurchaseValue += purchaseValue;

        // Daily
        const d = dailyMap.get(r.date_start) || { spend: 0, impressions: 0, clicks: 0 };
        d.spend += spend;
        d.impressions += impressions;
        d.clicks += clicks;
        dailyMap.set(r.date_start, d);

        // By account
        accountMap.set(r.account_id, (accountMap.get(r.account_id) || 0) + spend);

        // By campaign
        const cm = campaignMap.get(r.campaign_id) || {
          spend: 0,
          impressions: 0,
          clicks: 0,
          purchases: 0,
          name: "",
        };
        cm.spend += spend;
        cm.impressions += impressions;
        cm.clicks += clicks;
        cm.purchases += purchases;
        campaignMap.set(r.campaign_id, cm);

        // By adset
        if (r.adset_id) {
          const am = adsetMap.get(r.adset_id) || { spend: 0, impressions: 0, clicks: 0 };
          am.spend += spend;
          am.impressions += impressions;
          am.clicks += clicks;
          adsetMap.set(r.adset_id, am);
        }

        // By ad
        if (r.ad_id) {
          const dm = adMap.get(r.ad_id) || { spend: 0, impressions: 0, clicks: 0 };
          dm.spend += spend;
          dm.impressions += impressions;
          dm.clicks += clicks;
          adMap.set(r.ad_id, dm);
        }

        // By creative category: ad_id → creative_id → product_category
        // Fallback: campaign_id → product_category (for ads not in meta_ads catalog)
        if (r.ad_id) {
          const creativeId = adToCreative.get(r.ad_id);
          let category = creativeId ? (creativeToCategory.get(creativeId) ?? null) : null;

          // Fallback to campaign category when ad is not in catalog or creative has no category
          if (!category && r.campaign_id) {
            category = campaignToCategory.get(r.campaign_id) ?? null;
          }

          const catKey = category ?? "__sem_categoria__";
          const catVal = categoryMap.get(catKey) ?? { spend: 0, purchase_value: 0 };
          catVal.spend += spend;
          catVal.purchase_value += purchaseValue;
          categoryMap.set(catKey, catVal);

          // Track uncategorized creatives with their spend (only if creative exists but has no category)
          if (!category && creativeId) {
            uncategorizedMap.set(creativeId, (uncategorizedMap.get(creativeId) ?? 0) + spend);
          }
          // If no creativeId AND no category resolved, track the campaign instead
          // so the user can still categorize it (via campaign fallback).
          if (!category && !creativeId && r.campaign_id) {
            const existing = uncategorizedCampaignMap.get(r.campaign_id);
            uncategorizedCampaignMap.set(r.campaign_id, {
              spend: (existing?.spend ?? 0) + spend,
              accountId: existing?.accountId ?? r.account_id,
            });
          }
        }
      }

      const dailySpend = Array.from(dailyMap.entries())
        .map(([date, v]) => ({ date, ...v }))
        .sort((a, b) => a.date.localeCompare(b.date));

      const spendByAccount = Array.from(accountMap.entries())
        .map(([account_id, spend]) => ({ account_id, spend }))
        .sort((a, b) => b.spend - a.spend);

      const spendByCampaign = Array.from(campaignMap.entries())
        .map(([campaign_id, v]) => ({ campaign_id, campaign_name: v.name, ...v }))
        .sort((a, b) => b.spend - a.spend);

      const spendByAdset = Array.from(adsetMap.entries())
        .map(([adset_id, v]) => ({ adset_id, ...v }))
        .sort((a, b) => b.spend - a.spend);

      const spendByAd = Array.from(adMap.entries())
        .map(([ad_id, v]) => ({ ad_id, ...v }))
        .sort((a, b) => b.spend - a.spend);

      const spendByCategory = Array.from(categoryMap.entries())
        .map(([category, v]) => ({ category, ...v }))
        .sort((a, b) => b.spend - a.spend);

      const uncategorizedCreatives = Array.from(uncategorizedMap.entries())
        .map(([creativeId, spend]) => ({ creativeId, spend }))
        .sort((a, b) => b.spend - a.spend);

      const uncategorizedCampaigns = Array.from(uncategorizedCampaignMap.entries())
        .map(([campaignId, { spend, accountId }]) => ({ campaignId, accountId, spend }))
        .sort((a, b) => b.spend - a.spend);

      return {
        totalSpend,
        totalImpressions,
        totalClicks,
        totalReach,
        totalPurchases,
        totalPurchaseValue,
        avgCpc: totalClicks > 0 ? totalSpend / totalClicks : 0,
        avgCpm: totalImpressions > 0 ? (totalSpend / totalImpressions) * 1000 : 0,
        avgCtr: totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0,
        roas: totalSpend > 0 ? totalPurchaseValue / totalSpend : 0,
        dailySpend,
        spendByAccount,
        spendByCampaign,
        spendByAdset,
        spendByAd,
        spendByCategory,
        uncategorizedCreatives,
        uncategorizedCampaigns,
      };
    },
    enabled: options.enabled ?? true,
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}
