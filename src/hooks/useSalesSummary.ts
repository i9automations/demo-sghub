/**
 * useSalesSummary — RPC-based hooks for server-side sales aggregation.
 *
 * Each hook calls a Supabase SQL function that computes revenue, order count,
 * units sold, per-day breakdown, and per-SKU breakdown entirely in the database.
 * This replaces the previous approach of paginating raw orders + items and
 * aggregating client-side (which required ~100 HTTP round-trips for 30 days).
 *
 * Used by useUnifiedSales for Dashboard / Supply / KPI pages.
 * The original channel hooks (useMLOrders, etc.) are kept for Canais.tsx which
 * needs individual order/item records.
 */

import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { fetchAllRows as fetchAll } from "@/lib/supabase-utils";
import type { DateRange, NSOrder, NSOrderItem } from "@/lib/sg-types";

export interface SalesSummary {
  revenue: number;
  grossRevenue?: number;
  sellerCouponAmount?: number;
  orderCount: number;
  unitsSold: number;
  byDate: { date: string; revenue: number }[];
  bySku: { sku: string; title: string | null; qty: number; revenue: number }[];
  // Channel-specific extras returned by certain summary RPCs:
  shippingCost?: number; // ML, Shopee
  saleFee?: number;      // ML
  buyerShippingFee?: number; // TikTok, included in displayed net revenue
}

function makeParams(range: DateRange) {
  const endTime = range.endTime ?? "23:59:59";
  return {
    p_start: `${range.startDate}T00:00:00-03:00`,
    p_end:   `${range.endDate}T${endTime}-03:00`,
  };
}

const STALE = 15 * 60 * 1000; // 15 min

interface QueryOptions {
  enabled?: boolean;
}

const BATCH = 500;

function summaryRangeKey(range: DateRange) {
  return [range.startDate, range.endDate, range.endTime ?? ""] as const;
}

export const salesSummaryQueryKeys = {
  ml: (range: DateRange) => ["sg-ml-sales-summary", ...summaryRangeKey(range)] as const,
  ns: (range: DateRange, storeId?: string) => ["sg-ns-sales-summary", ...summaryRangeKey(range), storeId ?? "all"] as const,
  shopee: (range: DateRange) => ["sg-shopee-sales-summary", ...summaryRangeKey(range)] as const,
  tiktok: (range: DateRange) => ["sg-tiktok-sales-summary", ...summaryRangeKey(range)] as const,
};

function needsPreciseDaySlice(range: DateRange) {
  return !!range.endTime && range.startDate === range.endDate;
}

async function fetchPreciseNSSalesSummary(range: DateRange, storeId?: string): Promise<SalesSummary> {
  const endTime = range.endTime ?? "23:59:59";
  const orderList = await fetchAll<NSOrder>(() => {
    let q = supabaseSG
      .from("nuvemshop_orders")
      .select("id, payment_status, paid_at, nuvemshop_created_at, total, store_id")
      .eq("payment_status", "paid")
      .gte("nuvemshop_created_at", `${range.startDate}T00:00:00-03:00`)
      .lte("nuvemshop_created_at", `${range.endDate}T${endTime}-03:00`);
    if (storeId) q = q.eq("store_id", storeId);
    return q;
  });

  if (orderList.length === 0) {
    return {
      revenue: 0,
      orderCount: 0,
      unitsSold: 0,
      byDate: [],
      bySku: [],
    };
  }

  const batches: (string | number)[][] = [];
  for (let i = 0; i < orderList.length; i += BATCH) {
    batches.push(orderList.slice(i, i + BATCH).map((o) => o.id));
  }

  const batchResults = await Promise.all(
    batches.map((batch) =>
      fetchAll<NSOrderItem>(() => {
        let q = supabaseSG
          .from("nuvemshop_order_items")
          .select("order_id, sku, quantity, unit_price, total_price, product_name")
          .in("order_id", batch);
        if (storeId) q = q.eq("store_id", storeId);
        return q;
      }),
    ),
  );
  const items = batchResults.flat();

  const orderTotalMap = new Map(orderList.map((o) => [o.id, o.total ?? 0]));
  const itemSumByOrder = new Map<string | number, number>();
  for (const item of items) {
    itemSumByOrder.set(item.order_id, (itemSumByOrder.get(item.order_id) ?? 0) + (item.total_price || 0));
  }
  for (const item of items) {
    const orderTotal = orderTotalMap.get(item.order_id) ?? 0;
    const itemsSum = itemSumByOrder.get(item.order_id) ?? 0;
    if (itemsSum > 0 && orderTotal > 0) {
      item.total_price = (item.total_price || 0) * (orderTotal / itemsSum);
    }
  }

  const revenue = orderList.reduce((sum, order) => sum + (order.total ?? 0), 0);
  const unitsSold = items.reduce((sum, item) => sum + (item.quantity || 0), 0);

  const byDateMap = new Map<string, number>();
  for (const order of orderList) {
    const date = String(order.nuvemshop_created_at).slice(0, 10);
    byDateMap.set(date, (byDateMap.get(date) ?? 0) + (order.total ?? 0));
  }

  const bySkuMap = new Map<string, { sku: string; title: string | null; qty: number; revenue: number }>();
  for (const item of items) {
    const sku = item.sku?.trim();
    if (!sku) continue;
    const existing = bySkuMap.get(sku) ?? {
      sku,
      title: item.product_name ?? null,
      qty: 0,
      revenue: 0,
    };
    existing.qty += item.quantity || 0;
    existing.revenue += item.total_price || 0;
    if (!existing.title && item.product_name) existing.title = item.product_name;
    bySkuMap.set(sku, existing);
  }

  return {
    revenue,
    orderCount: orderList.length,
    unitsSold,
    byDate: Array.from(byDateMap.entries())
      .map(([date, value]) => ({ date, revenue: value }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    bySku: Array.from(bySkuMap.values()).sort((a, b) => b.revenue - a.revenue),
  };
}

export function useMLSalesSummary(range: DateRange, options: QueryOptions = {}) {
  return useQuery<SalesSummary>({
    queryKey: salesSummaryQueryKeys.ml(range),
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_ml_sales_summary", makeParams(range));
      if (error) throw error;
      return data as SalesSummary;
    },
    enabled: options.enabled ?? true,
    staleTime: STALE,
    placeholderData: (prev) => prev,
  });
}

export function useNSSalesSummary(range: DateRange, storeId?: string, options: QueryOptions = {}) {
  return useQuery<SalesSummary>({
    queryKey: salesSummaryQueryKeys.ns(range, storeId),
    queryFn: async () => {
      if (needsPreciseDaySlice(range)) {
        return fetchPreciseNSSalesSummary(range, storeId);
      }
      const params: Record<string, string> = makeParams(range);
      if (storeId) params.p_store_id = storeId;
      const { data, error } = await supabaseSG.rpc("get_ns_sales_summary", params);
      if (error) throw error;
      return data as SalesSummary;
    },
    enabled: options.enabled ?? true,
    staleTime: STALE,
    placeholderData: (prev) => prev,
  });
}

export function useShopeeSalesSummary(range: DateRange, options: QueryOptions = {}) {
  return useQuery<SalesSummary>({
    queryKey: salesSummaryQueryKeys.shopee(range),
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_shopee_sales_summary", makeParams(range));
      if (error) throw error;
      return data as SalesSummary;
    },
    enabled: options.enabled ?? true,
    staleTime: STALE,
    placeholderData: (prev) => prev,
  });
}

export function useTiktokSalesSummary(range: DateRange, options: QueryOptions = {}) {
  return useQuery<SalesSummary>({
    queryKey: salesSummaryQueryKeys.tiktok(range),
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_tiktok_sales_summary", makeParams(range));
      if (error) throw error;
      return data as SalesSummary;
    },
    enabled: options.enabled ?? true,
    staleTime: STALE,
    placeholderData: (prev) => prev,
  });
}
