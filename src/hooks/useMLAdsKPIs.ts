import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange } from "@/lib/sg-types";

interface MLAdsKPIs {
  totalCost: number;
  totalClicks: number;
  totalImpressions: number;
  totalRevenue: number;
  roas: number | null;
  acos: number | null;
}

export function useMLAdsKPIs(range: DateRange, enabled: boolean = true) {
  return useQuery<MLAdsKPIs>({
    queryKey: ["sg-ml-ads-kpis", range.startDate, range.endDate],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("mercadolivre_ads_daily")
        .select("cost, clicks, impressions, total_amount")
        .eq("campaign_id", "_total_")
        .eq("ad_type", "product_ads")
        .gte("date", range.startDate)
        .lte("date", range.endDate);

      if (error) throw error;

      let totalCost = 0;
      let totalClicks = 0;
      let totalImpressions = 0;
      let totalRevenue = 0;

      for (const row of data ?? []) {
        totalCost += Number(row.cost) || 0;
        totalClicks += Number(row.clicks) || 0;
        totalImpressions += Number(row.impressions) || 0;
        totalRevenue += Number(row.total_amount) || 0;
      }

      // Also fetch brand_ads totals
      const { data: badsData } = await supabaseSG
        .from("mercadolivre_ads_daily")
        .select("cost, clicks, impressions, total_amount")
        .eq("campaign_id", "_total_")
        .eq("ad_type", "brand_ads")
        .gte("date", range.startDate)
        .lte("date", range.endDate);

      for (const row of badsData ?? []) {
        totalCost += Number(row.cost) || 0;
        totalClicks += Number(row.clicks) || 0;
        totalImpressions += Number(row.impressions) || 0;
        totalRevenue += Number(row.total_amount) || 0;
      }

      return {
        totalCost,
        totalClicks,
        totalImpressions,
        totalRevenue,
        roas: totalCost > 0 ? totalRevenue / totalCost : null,
        acos: totalRevenue > 0 ? totalCost / totalRevenue : null,
      };
    },
    enabled,
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}
