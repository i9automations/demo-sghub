import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";

interface DemandRow {
  sku: string;
  month_key: string;     // "YYYY-MM"
  total_units: number;
  avg_daily: number;
}

/**
 * Fetches the pre-computed seasonal demand profile from Supabase.
 *
 * The sg_sku_monthly_demand table is populated by running:
 *   python generate_demand_sql.py   (from C:/Users/Eduardo/Downloads/Supply/)
 * then executing the generated SQL in the Supabase SQL Editor.
 *
 * Returns a Map<sku, Record<"YYYY-MM", avgDailyUnits>> used by
 * calculateSeasonalCoverage() in sg-utils.ts (M1 — Seasonal Demand Engine).
 */
export function useHistoricalDemand() {
  return useQuery({
    queryKey: ["sg-sku-monthly-demand"],
    queryFn: async (): Promise<Map<string, Record<string, number>>> => {
      const allRows: DemandRow[] = [];
      const pageSize = 1000;
      let from = 0;

      while (true) {
        const { data, error } = await supabaseSG
          .from("sg_sku_monthly_demand")
          .select("sku, month_key, avg_daily")
          .range(from, from + pageSize - 1);

        if (error) {
          // Table may not exist yet — return empty profile gracefully
          console.warn("[useHistoricalDemand] Table not found or error:", error.message);
          return new Map();
        }

        allRows.push(...((data || []) as DemandRow[]));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }

      // Build Map<sku, Record<"YYYY-MM", avgDaily>>
      const profile = new Map<string, Record<string, number>>();
      for (const row of allRows) {
        if (!row.sku || !row.month_key) continue;
        const existing = profile.get(row.sku) ?? {};
        existing[row.month_key] = row.avg_daily;
        profile.set(row.sku, existing);
      }

      return profile;
    },
    // Demand profiles change slowly — cache for 30 minutes
    staleTime: 30 * 60 * 1000,
    // Fail silently: system works with fallback 30d average if table doesn't exist
    retry: false,
  });
}
