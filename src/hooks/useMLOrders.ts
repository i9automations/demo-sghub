import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { useMLSalesSummary, type SalesSummary } from "./useSalesSummary";
import type { DateRange, MLOrder, MLOrderItem } from "@/lib/sg-types";

interface MLOrdersResult {
  orders: MLOrder[];
  items: MLOrderItem[];
  revenue: number;
  orderCount: number;
  unitsSold: number;
  shippingCost: number;
  saleFee: number;
  byDate: { date: string; revenue: number }[];
}

interface QueryOptions {
  enabled?: boolean;
}

// Phase 2a: useMLOrders now composes the cached summary RPC (cheap, server-side
// aggregated) with a tiny "15 most recent orders" fetch for the Canais detail
// panel. Replaces the previous full-period orders+items pagination which pulled
// thousands of rows per page load.
export function useMLOrders(range: DateRange, options: QueryOptions = {}) {
  const summary = useMLSalesSummary(range, options);

  const endTime = range.endTime ?? "23:59:59";
  const recent = useQuery<MLOrder[]>({
    queryKey: ["sg-ml-recent-orders", range.startDate, range.endDate, range.endTime ?? ""],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("mercadolivre_orders")
        .select("id, status, date_created, paid_amount, total_amount, seller_shipping_cost")
        .eq("status", "paid")
        .gte("date_created", `${range.startDate}T00:00:00-03:00`)
        .lte("date_created", `${range.endDate}T${endTime}-03:00`)
        .order("date_created", { ascending: false })
        .limit(15);
      if (error) throw error;
      return (data ?? []) as MLOrder[];
    },
    enabled: options.enabled ?? true,
    staleTime: 30 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
    placeholderData: (prev) => prev,
  });

  const data = useMemo<MLOrdersResult | undefined>(() => {
    if (!summary.data) return undefined;
    const s = summary.data as SalesSummary;
    return {
      orders: recent.data ?? [],
      // Pre-aggregated bySku mapped to the line-item shape consumers expect.
      // getAllSKUs / InsightsView read `sku`, `quantity`, `total_price`, `title`.
      items: s.bySku.map((b) => ({
        id: b.sku,
        order_id: "",
        sku: b.sku,
        quantity: b.qty,
        unit_price: 0,
        total_price: b.revenue,
        title: b.title ?? undefined,
      })) as MLOrderItem[],
      revenue: s.revenue,
      orderCount: s.orderCount,
      unitsSold: s.unitsSold,
      shippingCost: s.shippingCost ?? 0,
      saleFee: s.saleFee ?? 0,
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
