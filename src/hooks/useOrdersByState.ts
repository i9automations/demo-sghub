import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { fetchAllRows as fetchAll } from "@/lib/supabase-utils";
import { normalizeToUF } from "@/components/brazil-states";
import type { DateRange } from "@/lib/sg-types";

interface StateRow {
  state: string | null;
}

export interface OrdersByStateResult {
  ordersByState: Record<string, number>;
  totalMapped: number;
  isLoading: boolean;
}

export function useOrdersByState(range: DateRange, nsStoreId?: string, enabled: boolean = true): OrdersByStateResult {
  // Nuvemshop — shipping_state (full name: "São Paulo")
  const ns = useQuery({
    queryKey: ["sg-ns-states", range.startDate, range.endDate, nsStoreId ?? "all"],
    queryFn: () =>
      fetchAll<StateRow>(() => {
        let q = supabaseSG
          .from("nuvemshop_orders")
          .select("shipping_state")
          .eq("payment_status", "paid")
          .not("paid_at", "is", null)
          .gte("paid_at", `${range.startDate}T00:00:00-03:00`)
          .lte("paid_at", `${range.endDate}T23:59:59-03:00`);
        if (nsStoreId) q = q.eq("store_id", nsStoreId);
        return q;
      }),
    enabled,
    staleTime: 5 * 60 * 1000,
  });

  // Mercado Livre — shipping_state (full name: "Goiás")
  const ml = useQuery({
    queryKey: ["sg-ml-states", range.startDate, range.endDate],
    queryFn: () =>
      fetchAll<StateRow>(() =>
        supabaseSG
          .from("mercadolivre_orders")
          .select("shipping_state")
          .eq("status", "paid")
          .gte("date_created", `${range.startDate}T00:00:00-03:00`)
          .lte("date_created", `${range.endDate}T23:59:59-03:00`)
      ),
    enabled,
    staleTime: 5 * 60 * 1000,
  });

  // TikTok — recipient_state (2-letter UF: "SP")
  const tiktok = useQuery({
    queryKey: ["sg-tiktok-states", range.startDate, range.endDate],
    queryFn: () =>
      fetchAll<StateRow>(() =>
        supabaseSG
          .from("tiktok_orders")
          .select("recipient_state")
          .not("status", "in", '("CANCELLED","ON_HOLD")')
          .gte("create_time", `${range.startDate}T00:00:00-03:00`)
          .lte("create_time", `${range.endDate}T23:59:59-03:00`)
      ),
    enabled,
    staleTime: 5 * 60 * 1000,
  });

  // Shopee recipient_state is masked ("****") — skip

  const isLoading = ns.isLoading || ml.isLoading || tiktok.isLoading;

  const result: Record<string, number> = {};
  let totalMapped = 0;

  if (!isLoading) {
    const allRows: string[] = [];

    // NS uses "shipping_state" column
    for (const row of ns.data || []) {
      const raw = (row as any).shipping_state;
      if (raw) allRows.push(raw);
    }
    // ML uses "shipping_state" column
    for (const row of ml.data || []) {
      const raw = (row as any).shipping_state;
      if (raw) allRows.push(raw);
    }
    // TikTok uses "recipient_state" column
    for (const row of tiktok.data || []) {
      const raw = (row as any).recipient_state;
      if (raw && raw !== "****") allRows.push(raw);
    }

    for (const raw of allRows) {
      const uf = normalizeToUF(raw);
      if (uf) {
        result[uf] = (result[uf] || 0) + 1;
        totalMapped++;
      }
    }
  }

  return { ordersByState: result, totalMapped, isLoading };
}
