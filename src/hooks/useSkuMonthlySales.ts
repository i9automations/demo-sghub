import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange } from "@/lib/sg-types";

export interface MonthlyHistoricalBucket {
  qty: number;
  revenue: number;
}

interface RpcRow {
  sku: string;
  monthKey: string;
  qty: number;
  revenue: number;
}

/**
 * Per-SKU per-month qty + revenue across ML / Nuvemshop / Shopee / TikTok,
 * for the given date range. Drives the CMV% tooltip on the Demanda page.
 *
 * Backed by the RPC public.get_sku_monthly_sales — see migration
 * supabase/migrations/20260519080000_sku_monthly_sales_rpc.sql. Falls back to
 * an empty map if the RPC is missing (e.g. dev environments where the
 * migration hasn't been applied yet) so the page still renders.
 */
export function useSkuMonthlySales(range: DateRange) {
  return useQuery({
    queryKey: ["sg-sku-monthly-sales", range.startDate, range.endDate],
    queryFn: async (): Promise<Map<string, Record<string, MonthlyHistoricalBucket>>> => {
      const { data, error } = await supabaseSG.rpc("get_sku_monthly_sales", {
        p_start: `${range.startDate}T00:00:00-03:00`,
        p_end: `${range.endDate}T23:59:59-03:00`,
      });
      if (error) {
        console.warn("[useSkuMonthlySales] RPC failed:", error.message);
        return new Map();
      }
      const rows = (data ?? []) as RpcRow[];
      const out = new Map<string, Record<string, MonthlyHistoricalBucket>>();
      for (const r of rows) {
        if (!r.sku || !r.monthKey) continue;
        let buckets = out.get(r.sku);
        if (!buckets) {
          buckets = {};
          out.set(r.sku, buckets);
        }
        buckets[r.monthKey] = { qty: Number(r.qty ?? 0), revenue: Number(r.revenue ?? 0) };
      }
      return out;
    },
    staleTime: 15 * 60 * 1000,
    retry: false,
  });
}
