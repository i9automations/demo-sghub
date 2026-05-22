// Types used by the cancelled-orders pipeline. The actual data hook is
// `useCancelledOrdersSummary`, which calls the `get_cancelled_orders_summary`
// RPC and returns the same shape (rawOrders[] is left empty on purpose —
// the dashboard only needs the byChannel totals). The previous client-side
// aggregation (4 paginated queries × 5 channels) lived here and was removed.

import type { Channel } from "@/lib/sg-utils";

export interface CancelledOrderRow {
  id: string;
  date: string | number;
  amount: number;
  channel: Channel;
}

export interface CancelledOrdersResult {
  totalCancelledRevenue: number;
  totalCancelledOrders: number;
  byChannel: Record<Channel, { revenue: number; orders: number }>;
  rawOrders: Record<Channel, CancelledOrderRow[]>;
  tiktokShippingCostLost: number;
  tiktokReturnCount: number;
  tiktokReturnRevenue: number;
  isLoading: boolean;
}
