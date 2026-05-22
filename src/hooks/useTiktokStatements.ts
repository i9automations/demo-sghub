import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange } from "@/lib/sg-types";

export interface TikTokStatement {
  id: string;
  statement_time: string;
  payment_id: string | null;
  payment_status: string | null;
  payment_time: string | null;
  revenue_amount: number | null;
  fee_amount: number | null;
  shipping_cost_amount: number | null;
  adjustment_amount: number | null;
  /** Full bank deposit for the whole statement (all sale periods). */
  settlement_amount: number | null;
  /** Settlement of only the transactions tied to orders sold in the period. */
  settlement_in_period: number | null;
  order_count?: number;
  transaction_count?: number;
}

export interface TikTokStatementTransaction {
  id: string;
  statement_id: string;
  statement_time: string;
  type: string;
  order_id: string | null;
  adjustment_order_id: string | null;
  fee_amount: number | null;
  settlement_amount: number | null;
  adjustment_amount: number | null;
  revenue_amount: number | null;
  platform_commission_amount: number | null;
  affiliate_commission_amount: number | null;
  affiliate_ads_commission_amount: number | null;
  affiliate_partner_commission_amount: number | null;
  referral_fee_amount: number | null;
  transaction_fee_amount: number | null;
  actual_return_shipping_fee_amount: number | null;
  shipping_cost_amount: number | null;
}

function rangeParams(range: DateRange) {
  const endTime = range.endTime ?? "23:59:59";
  return {
    p_start: `${range.startDate}T00:00:00-03:00`,
    p_end: `${range.endDate}T${endTime}-03:00`,
  };
}

export function useTiktokStatements(range: DateRange) {
  return useQuery<TikTokStatement[]>({
    queryKey: ["sg-tiktok-statements", range.startDate, range.endDate, range.endTime ?? ""],
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc(
        "get_tiktok_finance_statements_by_sale_period",
        rangeParams(range),
      );
      if (error) throw error;
      return (data ?? []) as TikTokStatement[];
    },
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

export interface TikTokSampleShippingSummary {
  totalShipping: number;
  totalSettlement: number;
  invoicedOrders: number;
  sampleOrdersInPeriod: number;
  byType: Record<
    string,
    { shipping: number; settlement: number; orders: number }
  >;
}

export function useTiktokSampleShipping(range: DateRange) {
  return useQuery<TikTokSampleShippingSummary>({
    queryKey: ["sg-tiktok-sample-shipping", range.startDate, range.endDate, range.endTime ?? ""],
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc(
        "get_tiktok_sample_shipping_summary",
        rangeParams(range),
      );
      if (error) throw error;
      return (data ?? {
        totalShipping: 0,
        totalSettlement: 0,
        invoicedOrders: 0,
        sampleOrdersInPeriod: 0,
        byType: {},
      }) as TikTokSampleShippingSummary;
    },
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

export function useTiktokStatementTransactions(statementId: string | null, range: DateRange) {
  return useQuery<TikTokStatementTransaction[]>({
    queryKey: [
      "sg-tiktok-statement-transactions",
      statementId ?? "",
      range.startDate,
      range.endDate,
      range.endTime ?? "",
    ],
    enabled: !!statementId,
    queryFn: async () => {
      if (!statementId) return [];
      const { data, error } = await supabaseSG.rpc(
        "get_tiktok_finance_statement_transactions_by_sale_period",
        {
          p_statement_id: statementId,
          ...rangeParams(range),
        },
      );
      if (error) throw error;
      return (data ?? []) as TikTokStatementTransaction[];
    },
    staleTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}
