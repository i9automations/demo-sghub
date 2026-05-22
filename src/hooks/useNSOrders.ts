import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { useNSSalesSummary, type SalesSummary } from "./useSalesSummary";
import type { DateRange, NSOrder, NSOrderItem } from "@/lib/sg-types";

interface NSOrdersResult {
  orders: NSOrder[];
  items: NSOrderItem[];
  revenue: number;
  orderCount: number;
  unitsSold: number;
  byDate: { date: string; revenue: number }[];
}

interface QueryOptions {
  enabled?: boolean;
}

// Phase 2a: thin composition over useNSSalesSummary + a 15-row recent orders
// fetch. The summary RPC already reads from ns_daily_agg/ns_daily_sku_agg
// (pre-existing rollups), so this is a 2-call hook with bounded payload.
export function useNSOrders(range: DateRange, storeId?: string, options: QueryOptions = {}) {
  const summary = useNSSalesSummary(range, storeId, options);

  const endTime = range.endTime ?? "23:59:59";
  const recent = useQuery<NSOrder[]>({
    queryKey: ["sg-ns-recent-orders", range.startDate, range.endDate, range.endTime ?? "", storeId ?? "all"],
    queryFn: async () => {
      let q = supabaseSG
        .from("nuvemshop_orders")
        .select("id, payment_status, paid_at, nuvemshop_created_at, total, store_id")
        .eq("payment_status", "paid")
        .gte("nuvemshop_created_at", `${range.startDate}T00:00:00-03:00`)
        .lte("nuvemshop_created_at", `${range.endDate}T${endTime}-03:00`)
        .order("nuvemshop_created_at", { ascending: false })
        .limit(15);
      if (storeId) q = q.eq("store_id", storeId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as NSOrder[];
    },
    enabled: options.enabled ?? true,
    staleTime: 30 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
    placeholderData: (prev) => prev,
  });

  const data = useMemo<NSOrdersResult | undefined>(() => {
    if (!summary.data) return undefined;
    const s = summary.data as SalesSummary;
    return {
      orders: recent.data ?? [],
      items: s.bySku.map((b) => ({
        id: b.sku,
        order_id: "",
        sku: b.sku,
        quantity: b.qty,
        unit_price: 0,
        total_price: b.revenue,
        product_name: b.title ?? undefined,
      })) as NSOrderItem[],
      revenue: s.revenue,
      orderCount: s.orderCount,
      unitsSold: s.unitsSold,
      byDate: s.byDate,
    };
  }, [summary.data, recent.data]);

  return {
    data,
    isLoading: summary.isLoading || recent.isLoading,
    isFetching: summary.isFetching || recent.isFetching,
    isError: summary.isError || recent.isError,
    error: summary.error ?? recent.error,
  };
}
