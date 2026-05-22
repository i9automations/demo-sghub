import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { useShopeeSalesSummary, type SalesSummary } from "./useSalesSummary";
import type { DateRange } from "@/lib/sg-types";

interface ShopeeOrder {
  order_sn: string;
  order_status: string;
  create_time: string;
  total_amount: number;
  [key: string]: any;
}

interface ShopeeOrdersResult {
  orders: ShopeeOrder[];
  items: { orderId: string; sku: string; quantity: number; price: number; revenue: number; name?: string }[];
  revenue: number;
  orderCount: number;
  unitsSold: number;
  shippingCost: number;
  byDate: { date: string; revenue: number }[];
}

// Paid statuses (matches the shopee_daily_agg matview filter)
const PAID_STATUSES = ["PROCESSED", "SHIPPED", "READY_TO_SHIP", "TO_CONFIRM_RECEIVE", "COMPLETED"];

interface QueryOptions {
  enabled?: boolean;
}

// Phase 2a: thin composition over useShopeeSalesSummary + 15-row recent fetch.
export function useShopeeOrders(range: DateRange, options: QueryOptions = {}) {
  const summary = useShopeeSalesSummary(range, options);

  const endTime = range.endTime ?? "23:59:59";
  const recent = useQuery<ShopeeOrder[]>({
    queryKey: ["sg-shopee-recent-orders", range.startDate, range.endDate, range.endTime ?? ""],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("shopee_orders")
        .select("order_sn, order_status, create_time, total_amount, actual_shipping_fee")
        .in("order_status", PAID_STATUSES)
        .gte("create_time", `${range.startDate}T00:00:00-03:00`)
        .lte("create_time", `${range.endDate}T${endTime}-03:00`)
        .order("create_time", { ascending: false })
        .limit(15);
      if (error) throw error;
      return (data ?? []) as ShopeeOrder[];
    },
    enabled: options.enabled ?? true,
    staleTime: 30 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
    placeholderData: (prev) => prev,
  });

  const data = useMemo<ShopeeOrdersResult | undefined>(() => {
    if (!summary.data) return undefined;
    const s = summary.data as SalesSummary;
    return {
      orders: recent.data ?? [],
      items: s.bySku.map((b) => ({
        orderId: "",
        sku: b.sku,
        quantity: b.qty,
        price: 0,
        revenue: b.revenue,
        name: b.title ?? undefined,
      })),
      revenue: s.revenue,
      orderCount: s.orderCount,
      unitsSold: s.unitsSold,
      shippingCost: s.shippingCost ?? 0,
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
