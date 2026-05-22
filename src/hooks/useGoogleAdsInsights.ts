import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange, GoogleAdsInsightsSummary, GoogleAdsCampaign, GoogleAdsAssetGroup } from "@/lib/sg-types";

const PAGE_SIZE = 1000;

async function fetchDailyRows(startDate: string, endDate: string): Promise<any[]> {
  const rows: any[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabaseSG
      .from("google_ads_daily")
      .select("campaign_id, date, cost, impressions, clicks, conversions, conversions_value")
      .gte("date", startDate)
      .lte("date", endDate)
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function fetchCampaigns(): Promise<Pick<GoogleAdsCampaign, "id" | "name" | "advertising_channel_type" | "product_category">[]> {
  const rows: Pick<GoogleAdsCampaign, "id" | "name" | "advertising_channel_type" | "product_category">[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabaseSG
      .from("google_ads_campaigns")
      .select("id, name, advertising_channel_type, product_category")
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...(data as any[]));
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function fetchAssetGroups(): Promise<Pick<GoogleAdsAssetGroup, "id" | "campaign_id" | "name">[]> {
  const { data, error } = await supabaseSG
    .from("google_ads_asset_groups")
    .select("id, campaign_id, name");

  if (error) throw error;
  return (data as any[]) || [];
}

async function fetchAgCategoryWeights(): Promise<{ asset_group_id: string; subcategoria: string; product_count: number }[]> {
  const { data, error } = await supabaseSG
    .from("google_ads_ag_category_weights")
    .select("asset_group_id, subcategoria, product_count");

  if (error) throw error;
  return (data as any[]) || [];
}

async function fetchAssetGroupDaily(startDate: string, endDate: string): Promise<any[]> {
  const rows: any[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabaseSG
      .from("google_ads_asset_group_daily")
      .select("asset_group_id, campaign_id, date, cost, impressions, clicks, conversions, conversions_value")
      .gte("date", startDate)
      .lte("date", endDate)
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

interface QueryOptions {
  enabled?: boolean;
}

export function useGoogleAdsInsights(range: DateRange, options: QueryOptions = {}) {
  return useQuery<GoogleAdsInsightsSummary>({
    queryKey: ["google-ads-insights", range.startDate, range.endDate],
    queryFn: async () => {
      const [dailyRows, campaigns, assetGroups, agDailyRows, agCategoryWeights] = await Promise.all([
        fetchDailyRows(range.startDate, range.endDate),
        fetchCampaigns(),
        fetchAssetGroups(),
        fetchAssetGroupDaily(range.startDate, range.endDate),
        fetchAgCategoryWeights(),
      ]);

      // Build campaign lookup maps
      const campaignNameMap = new Map<string, string>();     // campaign_id → name
      const campaignTypeMap = new Map<string, string>();     // campaign_id → advertising_channel_type
      const campaignCategoryMap = new Map<string, string>(); // campaign_id → product_category
      for (const c of campaigns) {
        campaignNameMap.set(c.id, c.name);
        campaignTypeMap.set(c.id, c.advertising_channel_type);
        if (c.product_category) campaignCategoryMap.set(c.id, c.product_category);
      }

      // Build asset group name lookup
      const agNameMap = new Map<string, string>(); // asset_group_id → name
      for (const ag of assetGroups) {
        agNameMap.set(ag.id, ag.name);
      }

      // Aggregate asset group daily metrics by campaign_id → asset_group_id
      // Key: "campaign_id::asset_group_id"
      const agMetricsMap = new Map<string, { spend: number; impressions: number; clicks: number; conversions: number; conversions_value: number }>();
      for (const r of agDailyRows) {
        const key = `${r.campaign_id}::${r.asset_group_id}`;
        const m = agMetricsMap.get(key) || { spend: 0, impressions: 0, clicks: 0, conversions: 0, conversions_value: 0 };
        m.spend += r.cost || 0;
        m.impressions += r.impressions || 0;
        m.clicks += r.clicks || 0;
        m.conversions += r.conversions || 0;
        m.conversions_value += r.conversions_value || 0;
        agMetricsMap.set(key, m);
      }

      // Group asset groups by campaign_id
      const agByCampaign = new Map<string, { asset_group_id: string; asset_group_name: string; spend: number; impressions: number; clicks: number; conversions: number; conversions_value: number }[]>();
      for (const [key, metrics] of agMetricsMap) {
        const [campaignId, agId] = key.split("::");
        if (!agByCampaign.has(campaignId)) agByCampaign.set(campaignId, []);
        agByCampaign.get(campaignId)!.push({
          asset_group_id: agId,
          asset_group_name: agNameMap.get(agId) || agId,
          ...metrics,
        });
      }
      // Sort each campaign's asset groups by spend desc
      for (const [, groups] of agByCampaign) {
        groups.sort((a, b) => b.spend - a.spend);
      }

      // ── Build asset_group → subcategoria weight map ──
      // { asset_group_id → { subcategoria → product_count } }
      const agWeightMap = new Map<string, Map<string, number>>();
      for (const w of agCategoryWeights) {
        if (!agWeightMap.has(w.asset_group_id)) agWeightMap.set(w.asset_group_id, new Map());
        agWeightMap.get(w.asset_group_id)!.set(w.subcategoria, w.product_count);
      }

      // Accumulators
      let totalSpend = 0;
      let totalImpressions = 0;
      let totalClicks = 0;
      let totalConversions = 0;
      let totalConversionsValue = 0;

      const dailyMap = new Map<string, { spend: number; impressions: number; clicks: number }>();
      const campaignMap = new Map<string, { spend: number; impressions: number; clicks: number; conversions: number }>();
      const typeMap = new Map<string, { spend: number; conversions: number; conversions_value: number }>();

      // Single-pass aggregation — NOT average of averages
      for (const r of dailyRows) {
        const cost = r.cost || 0;
        const impressions = r.impressions || 0;
        const clicks = r.clicks || 0;
        const conversions = r.conversions || 0;
        const conversions_value = r.conversions_value || 0;

        totalSpend += cost;
        totalImpressions += impressions;
        totalClicks += clicks;
        totalConversions += conversions;
        totalConversionsValue += conversions_value;

        // Daily spend grouping
        const d = dailyMap.get(r.date) || { spend: 0, impressions: 0, clicks: 0 };
        d.spend += cost;
        d.impressions += impressions;
        d.clicks += clicks;
        dailyMap.set(r.date, d);

        // By campaign grouping
        const cm = campaignMap.get(r.campaign_id) || { spend: 0, impressions: 0, clicks: 0, conversions: 0 };
        cm.spend += cost;
        cm.impressions += impressions;
        cm.clicks += clicks;
        cm.conversions += conversions;
        campaignMap.set(r.campaign_id, cm);

        // By type grouping (resolve campaign_id → advertising_channel_type)
        const campaignType = campaignTypeMap.get(r.campaign_id) || "UNKNOWN";
        const tm = typeMap.get(campaignType) || { spend: 0, conversions: 0, conversions_value: 0 };
        tm.spend += cost;
        tm.conversions += conversions;
        tm.conversions_value += conversions_value;
        typeMap.set(campaignType, tm);
      }

      // ── Proportional spend + conversion-value attribution via listing groups ──
      // Aggregate asset_group_daily spend AND conversion value per asset_group
      const agSpendTotal = new Map<string, number>();
      const agConvValueTotal = new Map<string, number>();
      for (const r of agDailyRows) {
        agSpendTotal.set(r.asset_group_id, (agSpendTotal.get(r.asset_group_id) || 0) + (r.cost || 0));
        agConvValueTotal.set(r.asset_group_id, (agConvValueTotal.get(r.asset_group_id) || 0) + (r.conversions_value || 0));
      }

      // Distribute each asset_group's spend AND conversion value proportionally
      // by subcategoria. The conversion value carries the same share as spend
      // so per-category ROAS reflects the platform-reported attribution.
      const categoryMap = new Map<string, { spend: number; conversions_value: number }>();
      let attributedSpend = 0;
      let attributedConvValue = 0;

      for (const [agId, agSpend] of agSpendTotal) {
        const weights = agWeightMap.get(agId);
        if (!weights || weights.size === 0) continue; // no listing group mapping
        const totalProducts = Array.from(weights.values()).reduce((s, v) => s + v, 0);
        const agConvValue = agConvValueTotal.get(agId) ?? 0;
        for (const [subcategoria, count] of weights) {
          const subShare = count / totalProducts;
          const spendShare = agSpend * subShare;
          const convShare = agConvValue * subShare;
          const cat = categoryMap.get(subcategoria) || { spend: 0, conversions_value: 0 };
          cat.spend += spendShare;
          cat.conversions_value += convShare;
          categoryMap.set(subcategoria, cat);
          attributedSpend += spendShare;
          attributedConvValue += convShare;
        }
      }

      // Unattributed = total - attributed (Search campaigns, unmapped asset groups)
      const unattributedSpend = totalSpend - attributedSpend;
      const unattributedConvValue = totalConversionsValue - attributedConvValue;
      if (unattributedSpend > 0 || unattributedConvValue > 0) {
        categoryMap.set("__busca__", {
          spend: Math.max(0, unattributedSpend),
          conversions_value: Math.max(0, unattributedConvValue),
        });
      }

      // Build output arrays
      const dailySpend = Array.from(dailyMap.entries())
        .map(([date, v]) => ({ date, ...v }))
        .sort((a, b) => a.date.localeCompare(b.date));

      const spendByCampaign = Array.from(campaignMap.entries())
        .map(([campaign_id, v]) => ({
          campaign_id,
          campaign_name: campaignNameMap.get(campaign_id) || campaign_id,
          campaign_type: campaignTypeMap.get(campaign_id) || "UNKNOWN",
          ...v,
          assetGroups: agByCampaign.get(campaign_id),
        }))
        .sort((a, b) => b.spend - a.spend);

      const spendByType = Array.from(typeMap.entries())
        .map(([type, v]) => ({ type, ...v }))
        .sort((a, b) => b.spend - a.spend);

      const spendByCategory = Array.from(categoryMap.entries())
        .map(([category, v]) => ({ category, ...v }))
        .sort((a, b) => b.spend - a.spend);

      return {
        totalSpend,
        totalImpressions,
        totalClicks,
        totalConversions,
        totalConversionsValue,
        // Derived averages — computed from raw totals (NOT average of averages)
        avgCpc: totalClicks > 0 ? totalSpend / totalClicks : 0,
        avgCpm: totalImpressions > 0 ? (totalSpend / totalImpressions) * 1000 : 0,
        avgCtr: totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0,
        roas: totalSpend > 0 ? totalConversionsValue / totalSpend : 0,
        dailySpend,
        spendByCampaign,
        spendByType,
        spendByCategory,
      };
    },
    enabled: options.enabled ?? true,
    staleTime: 15 * 60 * 1000, // 15 minutes — same as useMetaInsights
    placeholderData: (prev) => prev,
  });
}
