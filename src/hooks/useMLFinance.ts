import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { fetchAllRows as fetchAll } from "@/lib/supabase-utils";
import type { DateRange } from "@/lib/sg-types";

export interface MLFinanceSummary {
  grossRevenue?: number;
  sellerCouponAmount?: number;
  revenue: number;
  orderCount: number;
  effectiveRevenue: number;
  effectiveOrdersCount: number;
  settledRevenue: number;
  settledOrdersCount: number;
  expectedRevenue: number;
  expectedOrdersCount: number;
  effectiveChargesTotal: number;
  effectiveSellerDeductionsTotal?: number;
  effectiveFinancialChargesTotal?: number;
  effectivePassThroughFinancingFee?: number;
  effectiveNetFinancingCost?: number;
  effectiveCouponAmount?: number;
  effectiveSaleFee: number;
  effectiveMlFee: number;
  effectiveMpFee: number;
  effectiveFinancingFee: number;
  effectiveShippingFee: number;
  effectiveTaxes: number;
  effectiveNetReceived: number;
  settledTransactionAmount?: number;
  settledNetReceived: number;
  expectedChargesTotal: number;
  expectedNetReceived: number;
  expectedFeeFloorTotal: number;
  expectedShippingTotal: number;
  adjustedChargesTotal: number;
  adjustedSellerDeductionsTotal?: number;
  adjustedNetReceived: number;
  financeCoverageRevenuePct: number;
  financeCoverageOrdersPct: number;
  settlementCoverageRevenuePct: number;
  settlementCoverageOrdersPct: number;
  estimatedFeeRate: number;
  estimatedFeeRateDaysUsed: number;
  pendingBillingOrdersCount: number;
  pendingSettlementOrdersCount: number;
  byStatus: { status: string; orders: number; revenue: number }[];
  byDate: {
    date: string;
    revenue: number;
    effectiveCharges: number;
    expectedCharges: number;
    settledOrders: number;
    orders: number;
  }[];
}

export interface MLFinanceOrderRow {
  order_id: string;
  date_created: string | null;
  paid_amount: number | null;
  seller_shipping_cost: number | null;
  legacy_sale_fee_amount: number | null;
  payment_ids: string[] | null;
  transaction_amount: number | null;
  total_paid_amount: number | null;
  payment_net_received_amount: number | null;
  money_release_date: string | null;
  money_release_status: string | null;
  sale_fee_net: number | null;
  ml_fee_effective: number | null;
  mp_fee_effective: number | null;
  financing_fee_effective: number | null;
  shipping_fee_effective: number | null;
  taxes_effective: number | null;
  charges_total_effective: number | null;
  settlement_net_amount: number | null;
  settlement_fee_amount: number | null;
  settlement_coupon_amount: number | null;
  settlement_source_ids: string[] | null;
  settlement_movement_count: number | null;
  finance_status: string;
  coverage_source: string;
  expected_shipping_amount: number | null;
  expected_fee_floor_amount: number | null;
}

export interface MLFinanceSettlementLink {
  order_id: string;
  source_id: string | null;
  report_id: string | null;
  file_name: string | null;
  transaction_type: string | null;
  transaction_date: string | null;
  settlement_date: string | null;
  transaction_amount: number | null;
  fee_amount: number | null;
  mkp_fee_amount: number | null;
  financing_fee_amount: number | null;
  shipping_fee_amount: number | null;
  taxes_amount: number | null;
  coupon_amount: number | null;
  settlement_net_amount: number | null;
  real_amount: number | null;
  payment_method: string | null;
  payment_method_type: string | null;
  installments: number | null;
  shipping_id: string | null;
  pack_id: string | null;
}

export interface MLBillingInvoiceSummary {
  period_key: string;
  group_id: string | null;
  document_type: string | null;
  nickname: string | null;
  date_from: string | null;
  date_to: string | null;
  expiration_date: string | null;
  debt_expiration_date: string | null;
  period_status: string | null;
  bill_total_amount: number | null;
  total_perception: number | null;
  operation_discount: number | null;
  total_payment: number | null;
  total_credit_note: number | null;
  total_collected: number | null;
  total_debt: number | null;
  charges_total: number | null;
  bonuses_total: number | null;
  shipping_amount: number | null;
  sale_fee_amount: number | null;
  advertising_amount: number | null;
  financing_amount: number | null;
  affiliate_amount: number | null;
  taxes_amount: number | null;
  full_shipping_amount: number | null;
  other_amount: number | null;
  document_count: number | null;
  documents_amount: number | null;
  documents_unpaid_amount: number | null;
  payment_count: number | null;
  payment_amount: number | null;
  amount_in_this_period: number | null;
  amount_in_other_period: number | null;
  synced_at: string | null;
}

export interface MLBillingSummaryItem {
  id: string;
  period_key: string;
  kind: "charge" | "bonus";
  label: string | null;
  type: string | null;
  group_id: number | null;
  group_description: string | null;
  amount: number | null;
}

export interface MLBillingPeriodPayment {
  id: string;
  period_key: string;
  payment_id: string | null;
  credit_note_number: string | null;
  payment_date: string | null;
  payment_type: string | null;
  payment_type_description: string | null;
  payment_method: string | null;
  payment_method_description: string | null;
  payment_status: string | null;
  payment_status_description: string | null;
  payment_amount: number | null;
  amount_in_this_period: number | null;
  amount_in_other_period: number | null;
  remaining_amount: number | null;
  return_amount: number | null;
}

interface QueryOptions {
  enabled?: boolean;
}

function makeParams(range: DateRange) {
  const endTime = range.endTime ?? "23:59:59";
  return {
    p_start: `${range.startDate}T00:00:00-03:00`,
    p_end: `${range.endDate}T${endTime}-03:00`,
  };
}

const ML_FINANCE_ORDER_COLUMNS =
  "order_id,date_created,paid_amount,seller_shipping_cost,legacy_sale_fee_amount,payment_ids,transaction_amount,total_paid_amount,payment_net_received_amount,money_release_date,money_release_status,sale_fee_net,ml_fee_effective,mp_fee_effective,financing_fee_effective,shipping_fee_effective,taxes_effective,charges_total_effective,settlement_net_amount,settlement_fee_amount,settlement_coupon_amount,settlement_source_ids,settlement_movement_count,finance_status,coverage_source,expected_shipping_amount,expected_fee_floor_amount";

export function useMLFinanceSummary(range: DateRange, options: QueryOptions = {}) {
  return useQuery<MLFinanceSummary>({
    queryKey: ["sg-ml-finance-summary", range.startDate, range.endDate, range.endTime ?? ""],
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_ml_finance_summary", makeParams(range));
      if (error) throw error;
      return data as MLFinanceSummary;
    },
    enabled: options.enabled ?? true,
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

export function useMLFinanceOrders(range: DateRange, options: QueryOptions = {}) {
  return useQuery<MLFinanceOrderRow[]>({
    queryKey: ["sg-ml-finance-consolidated-orders", range.startDate, range.endDate, range.endTime ?? ""],
    queryFn: async () => {
      const endTime = range.endTime ?? "23:59:59";
      const baseQuery = (table: string) =>
        supabaseSG
          .from(table)
          .select(ML_FINANCE_ORDER_COLUMNS)
          .gte("date_created", `${range.startDate}T00:00:00-03:00`)
          .lte("date_created", `${range.endDate}T${endTime}-03:00`)
          .order("date_created", { ascending: false })
          .limit(120);

      const consolidated = await baseQuery("ml_finance_consolidated_orders");
      if (!consolidated.error) return (consolidated.data ?? []) as MLFinanceOrderRow[];

      const relationMissing =
        consolidated.error.code === "42P01" ||
        consolidated.error.code === "PGRST205" ||
        consolidated.error.message.toLowerCase().includes("ml_finance_consolidated_orders");
      if (!relationMissing) throw consolidated.error;

      const fallback = await baseQuery("ml_order_finance_summary")
        .eq("status", "paid")
        .eq("finance_status", "settled");
      if (fallback.error) throw fallback.error;
      return (fallback.data ?? []) as MLFinanceOrderRow[];
    },
    enabled: options.enabled ?? true,
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

export function useMLFinanceSettlementLinks(orderIds: string[], options: QueryOptions = {}) {
  const uniqueIds = Array.from(new Set(orderIds.filter(Boolean))).slice(0, 120);

  return useQuery<MLFinanceSettlementLink[]>({
    queryKey: ["sg-ml-finance-settlement-links", uniqueIds.join("|")],
    queryFn: async () => {
      if (uniqueIds.length === 0) return [];
      const { data, error } = await supabaseSG
        .from("ml_order_settlement_links")
        .select("order_id,source_id,report_id,file_name,transaction_type,transaction_date,settlement_date,transaction_amount,fee_amount,mkp_fee_amount,financing_fee_amount,shipping_fee_amount,taxes_amount,coupon_amount,settlement_net_amount,real_amount,payment_method,payment_method_type,installments,shipping_id,pack_id")
        .in("order_id", uniqueIds)
        .order("settlement_date", { ascending: false });
      if (error) throw error;
      return (data ?? []) as MLFinanceSettlementLink[];
    },
    enabled: (options.enabled ?? true) && uniqueIds.length > 0,
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

export function useMLBillingInvoices(range: DateRange, options: QueryOptions = {}) {
  return useQuery<MLBillingInvoiceSummary[]>({
    queryKey: ["sg-ml-billing-invoices", range.startDate, range.endDate],
    queryFn: async () => {
      return fetchAll<MLBillingInvoiceSummary>(() =>
        supabaseSG
          .from("ml_billing_invoice_summary")
          .select("period_key,group_id,document_type,nickname,date_from,date_to,expiration_date,debt_expiration_date,period_status,bill_total_amount,total_perception,operation_discount,total_payment,total_credit_note,total_collected,total_debt,charges_total,bonuses_total,shipping_amount,sale_fee_amount,advertising_amount,financing_amount,affiliate_amount,taxes_amount,full_shipping_amount,other_amount,document_count,documents_amount,documents_unpaid_amount,payment_count,payment_amount,amount_in_this_period,amount_in_other_period,synced_at")
          .lte("date_from", range.endDate)
          .gte("date_to", range.startDate)
          .order("date_to", { ascending: false })
      );
    },
    enabled: options.enabled ?? true,
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

export function useMLBillingSummaryItems(periodKey: string | null, options: QueryOptions = {}) {
  return useQuery<MLBillingSummaryItem[]>({
    queryKey: ["sg-ml-billing-summary-items", periodKey ?? ""],
    queryFn: async () => {
      if (!periodKey) return [];
      return fetchAll<MLBillingSummaryItem>(() =>
        supabaseSG
          .from("mercadolivre_billing_summary_items")
          .select("id,period_key,kind,label,type,group_id,group_description,amount")
          .eq("period_key", periodKey)
          .order("kind", { ascending: true })
      );
    },
    enabled: (options.enabled ?? true) && !!periodKey,
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

export function useMLBillingPeriodPayments(periodKey: string | null, options: QueryOptions = {}) {
  return useQuery<MLBillingPeriodPayment[]>({
    queryKey: ["sg-ml-billing-period-payments", periodKey ?? ""],
    queryFn: async () => {
      if (!periodKey) return [];
      return fetchAll<MLBillingPeriodPayment>(() =>
        supabaseSG
          .from("mercadolivre_billing_period_payments")
          .select("id,period_key,payment_id,credit_note_number,payment_date,payment_type,payment_type_description,payment_method,payment_method_description,payment_status,payment_status_description,payment_amount,amount_in_this_period,amount_in_other_period,remaining_amount,return_amount")
          .eq("period_key", periodKey)
          .order("payment_date", { ascending: false })
      );
    },
    enabled: (options.enabled ?? true) && !!periodKey,
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}
