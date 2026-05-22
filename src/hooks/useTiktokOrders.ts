import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { useTiktokSalesSummary } from "./useSalesSummary";
import type { DateRange, TikTokOrder, TikTokOrderItem } from "@/lib/sg-types";

// Phase 2b: useTiktokOrders is now a thin composition over:
//   1. get_tiktok_sales_summary RPC (40+ pre-aggregated fields, refreshed every 15min)
//   2. A tiny 15-row recent orders fetch (display panel only)
//
// All the client-side aggregation that used to run here — fetching every order,
// every line item, every statement transaction, then iterating to build 40+
// metrics — moved into the SQL matviews:
//   - tiktok_daily_orders_agg
//   - tiktok_daily_units_agg
//   - tiktok_daily_sku_agg
//   - tiktok_daily_statements_agg
//   - tiktok_daily_sample_items_agg
//   - get_tiktok_recent_fee_rate(p_end_at)
//
// The fetched "orders" array is just 15 most recent rows; the panel uses it
// for the recent-orders table. All KPI math reads from the pre-aggregated
// summary fields.

interface TikTokOrdersResult {
  orders: TikTokOrder[];
  items: TikTokOrderItem[];
  revenue: number;
  gmv: number;
  orderCount: number;
  unitsSold: number;
  shippingCost: number;
  platformDiscount: number;
  saleFee: number;
  ordersSaleFee: number;
  actualSaleFeeTotal: number;
  taxesAndFeesTotal: number;
  taxesAndFeesTotalAdjusted: number;
  estimatedExtraTaxes: number;
  estimatedFeeRate: number;
  estimatedFeeRateDaysUsed: number;
  platformCommission: number;
  affiliateCommission: number;
  affiliateCommissionDirect: number;
  affiliateAdsCommission: number;
  affiliatePartnerCommission: number;
  referralFee: number;
  transactionFee: number;
  serviceFee: number;
  sellerShippingCost: number;
  financialReturnShippingCost: number;
  logisticsReimbursement: number;
  logisticsReimbursementCount: number;
  platformReimbursement: number;
  saleFeeOrdersRevenue: number;
  saleFeeOrdersCount: number;
  sampleCount: number;
  sampleItems: { sku: string; quantity: number; name?: string }[];
  sampleShippingCost: number;
  buyerShippingFee: number;
  returnCount: number;
  returnRevenue: number;
  returnShippingCost: number;
  refundedCount: number;
  refundedRevenue: number;
  byDate: { date: string; revenue: number }[];
}

interface QueryOptions {
  enabled?: boolean;
}

interface TiktokSummaryPayload {
  revenue: number;
  orderCount: number;
  unitsSold: number;
  gmv: number;
  buyerShippingFee: number;
  platformDiscount: number;
  shippingCost: number;
  sellerShippingCost: number;
  ordersSaleFee: number;
  saleFeeOrdersCount: number;
  saleFeeOrdersRevenue: number;
  sampleCount: number;
  sampleShippingCost: number;
  returnCount: number;
  returnRevenue: number;
  returnShippingCost: number;
  refundedCount: number;
  refundedRevenue: number;
  taxesAndFeesTotal: number;
  platformCommission: number;
  affiliateCommissionDirect: number;
  affiliateAdsCommission: number;
  affiliatePartnerCommission: number;
  affiliateCommission: number;
  referralFee: number;
  transactionFee: number;
  serviceFee: number;
  financialReturnShippingCost: number;
  logisticsReimbursement: number;
  logisticsReimbursementCount: number;
  platformReimbursement: number;
  estimatedFeeRate: number;
  estimatedFeeRateDaysUsed: number;
  estimatedExtraTaxes: number;
  actualSaleFeeTotal: number;
  taxesAndFeesTotalAdjusted: number;
  saleFee: number;
  byDate: { date: string; revenue: number }[];
  bySku: { sku: string; title: string | null; qty: number; revenue: number }[];
  sampleItems: { sku: string; quantity: number; name?: string }[];
}

export function useTiktokOrders(range: DateRange, options: QueryOptions = {}) {
  const summary = useTiktokSalesSummary(range, options);

  const endTime = range.endTime ?? "23:59:59";
  const recent = useQuery<TikTokOrder[]>({
    queryKey: ["sg-tiktok-recent-orders", range.startDate, range.endDate, range.endTime ?? ""],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("tiktok_orders")
        .select("id, status, paid_time, sub_total, total_amount, original_total_product_price, seller_discount, platform_discount, order_type")
        .not("paid_time", "is", null)
        .gte("paid_time", `${range.startDate}T00:00:00-03:00`)
        .lte("paid_time", `${range.endDate}T${endTime}-03:00`)
        .or("order_type.is.null,order_type.neq.SELLER_FUND_FREE_SAMPLE")
        .order("paid_time", { ascending: false })
        .limit(15);
      if (error) throw error;
      return (data ?? []) as TikTokOrder[];
    },
    enabled: options.enabled ?? true,
    staleTime: 30 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
    placeholderData: (prev) => prev,
  });

  const data = useMemo<TikTokOrdersResult | undefined>(() => {
    if (!summary.data) return undefined;
    const s = summary.data as unknown as TiktokSummaryPayload;
    return {
      orders: recent.data ?? [],
      // bySku mapped to look like line items so getAllSKUs() works unchanged
      items: s.bySku.map((b) => ({
        id: b.sku,
        order_id: "",
        seller_sku: b.sku,
        sku_id: b.sku,
        product_name: b.title ?? undefined,
        quantity: b.qty,
        sale_price: 0,
        // SKU-level revenue already pre-aggregated; getAllSKUs reads `revenue` or `total_price`
        total_price: b.revenue,
      })) as unknown as TikTokOrderItem[],
      revenue: s.revenue,
      gmv: s.gmv,
      orderCount: s.orderCount,
      unitsSold: s.unitsSold,
      shippingCost: s.shippingCost,
      platformDiscount: s.platformDiscount,
      saleFee: s.saleFee,
      ordersSaleFee: s.ordersSaleFee,
      actualSaleFeeTotal: s.actualSaleFeeTotal,
      taxesAndFeesTotal: s.taxesAndFeesTotal,
      taxesAndFeesTotalAdjusted: s.taxesAndFeesTotalAdjusted,
      estimatedExtraTaxes: s.estimatedExtraTaxes,
      estimatedFeeRate: s.estimatedFeeRate,
      estimatedFeeRateDaysUsed: s.estimatedFeeRateDaysUsed,
      platformCommission: s.platformCommission,
      affiliateCommission: s.affiliateCommission,
      affiliateCommissionDirect: s.affiliateCommissionDirect,
      affiliateAdsCommission: s.affiliateAdsCommission,
      affiliatePartnerCommission: s.affiliatePartnerCommission,
      referralFee: s.referralFee,
      transactionFee: s.transactionFee,
      serviceFee: s.serviceFee,
      sellerShippingCost: s.sellerShippingCost,
      financialReturnShippingCost: s.financialReturnShippingCost,
      logisticsReimbursement: s.logisticsReimbursement,
      logisticsReimbursementCount: s.logisticsReimbursementCount,
      platformReimbursement: s.platformReimbursement,
      saleFeeOrdersRevenue: s.saleFeeOrdersRevenue,
      saleFeeOrdersCount: s.saleFeeOrdersCount,
      sampleCount: s.sampleCount,
      sampleItems: s.sampleItems ?? [],
      sampleShippingCost: s.sampleShippingCost,
      buyerShippingFee: s.buyerShippingFee,
      returnCount: s.returnCount,
      returnRevenue: s.returnRevenue,
      returnShippingCost: s.returnShippingCost,
      refundedCount: s.refundedCount,
      refundedRevenue: s.refundedRevenue,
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
