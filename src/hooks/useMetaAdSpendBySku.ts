import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange } from "@/lib/sg-types";

const PAGE_SIZE = 1000;

async function fetchAll(table: string, select: string, filters?: { gte?: [string, string]; lte?: [string, string] }) {
  const rows: any[] = [];
  let from = 0;

  while (true) {
    let query = supabaseSG.from(table).select(select).range(from, from + PAGE_SIZE - 1);
    if (filters?.gte) query = query.gte(filters.gte[0], filters.gte[1]);
    if (filters?.lte) query = query.lte(filters.lte[0], filters.lte[1]);

    const { data, error } = await query;
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

export interface SkuAdSpend {
  sku: string;
  spend: number;
  impressions: number;
  clicks: number;
  purchases: number;
}

export function useMetaAdSpendBySku(range: DateRange) {
  return useQuery<{ spendBySku: Map<string, SkuAdSpend>; totalLinkedSpend: number; totalUnlinkedSpend: number }>({
    queryKey: ["sg-meta-spend-by-sku", range.startDate, range.endDate],
    queryFn: async () => {
      // 1. Fetch creative-SKU links
      const links = await fetchAll("meta_creative_sku", "creative_id, sku, weight");

      // 2. Fetch ad -> creative mapping
      const ads = await fetchAll("meta_ads", "id, creative_id");

      // 3. Fetch insights aggregated by ad
      const insights = await fetchAll(
        "meta_daily_insights",
        "ad_id, spend, impressions, clicks, purchases",
        {
          gte: ["date_start", range.startDate],
          lte: ["date_start", range.endDate],
        }
      );

      // Build maps
      const adToCreative = new Map<string, string>();
      for (const a of ads) {
        if (a.creative_id) adToCreative.set(a.id, a.creative_id);
      }

      const creativeToSkus = new Map<string, { sku: string; weight: number }[]>();
      for (const link of links) {
        const arr = creativeToSkus.get(link.creative_id) || [];
        arr.push({ sku: link.sku, weight: link.weight || 1.0 });
        creativeToSkus.set(link.creative_id, arr);
      }

      // Aggregate spend per ad
      const adMetrics = new Map<string, { spend: number; impressions: number; clicks: number; purchases: number }>();
      for (const row of insights) {
        const existing = adMetrics.get(row.ad_id) || { spend: 0, impressions: 0, clicks: 0, purchases: 0 };
        existing.spend += row.spend || 0;
        existing.impressions += row.impressions || 0;
        existing.clicks += row.clicks || 0;
        existing.purchases += row.purchases || 0;
        adMetrics.set(row.ad_id, existing);
      }

      // Distribute to SKUs
      const spendBySku = new Map<string, SkuAdSpend>();
      let totalLinkedSpend = 0;
      let totalUnlinkedSpend = 0;

      for (const [adId, metrics] of adMetrics) {
        const creativeId = adToCreative.get(adId);
        if (!creativeId) {
          totalUnlinkedSpend += metrics.spend;
          continue;
        }
        const skuLinks = creativeToSkus.get(creativeId);
        if (!skuLinks || skuLinks.length === 0) {
          totalUnlinkedSpend += metrics.spend;
          continue;
        }

        const totalWeight = skuLinks.reduce((s, l) => s + l.weight, 0);
        for (const link of skuLinks) {
          const ratio = link.weight / totalWeight;
          const existing = spendBySku.get(link.sku) || { sku: link.sku, spend: 0, impressions: 0, clicks: 0, purchases: 0 };
          existing.spend += metrics.spend * ratio;
          existing.impressions += metrics.impressions * ratio;
          existing.clicks += metrics.clicks * ratio;
          existing.purchases += metrics.purchases * ratio;
          spendBySku.set(link.sku, existing);
          totalLinkedSpend += metrics.spend * ratio;
        }
      }

      return { spendBySku, totalLinkedSpend, totalUnlinkedSpend };
    },
    staleTime: 15 * 60 * 1000,
  });
}
