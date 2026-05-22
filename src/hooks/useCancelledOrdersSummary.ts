import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange } from "@/lib/sg-types";
import type { CancelledOrdersResult } from "./useCancelledOrders";

const STALE = 15 * 60 * 1000;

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

function cancelledRangeKey(range: DateRange) {
  return [range.startDate, range.endDate, range.endTime ?? ""] as const;
}

export const cancelledSummaryQueryKey = (range: DateRange) =>
  ["sg-cancelled-orders-summary", ...cancelledRangeKey(range)] as const;

const EMPTY_CANCELLED: CancelledOrdersResult = {
  totalCancelledRevenue: 0,
  totalCancelledOrders: 0,
  byChannel: {
    ml: { revenue: 0, orders: 0 },
    site: { revenue: 0, orders: 0 },
    atacado: { revenue: 0, orders: 0 },
    shopee: { revenue: 0, orders: 0 },
    tiktok: { revenue: 0, orders: 0 },
  },
  rawOrders: {
    ml: [],
    site: [],
    atacado: [],
    shopee: [],
    tiktok: [],
  },
  tiktokShippingCostLost: 0,
  tiktokReturnCount: 0,
  tiktokReturnRevenue: 0,
  isLoading: false,
};

export function useCancelledOrdersSummary(range: DateRange, options: QueryOptions = {}): CancelledOrdersResult {
  const query = useQuery<Omit<CancelledOrdersResult, "rawOrders" | "isLoading">>({
    queryKey: cancelledSummaryQueryKey(range),
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_cancelled_orders_summary", makeParams(range));
      if (error) throw error;
      return data as Omit<CancelledOrdersResult, "rawOrders" | "isLoading">;
    },
    enabled: options.enabled ?? true,
    staleTime: STALE,
    placeholderData: (prev) => prev,
  });

  return {
    ...EMPTY_CANCELLED,
    ...query.data,
    rawOrders: EMPTY_CANCELLED.rawOrders,
    isLoading: query.isLoading,
  };
}
