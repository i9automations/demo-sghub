import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";

// Wait this long after the last event before invalidating queries. Higher
// debounce = fewer thundering-herd refetches when a sync batch dumps dozens
// of upserts in a few seconds.
const DEBOUNCE_MS = 5000;

/**
 * Subscribes to Supabase Realtime for the **6 hot order tables** that change
 * via webhook (every marketplace's orders + their item children). All the
 * other tables (bling_stock, sg_sku_*, fiscal_*, mercadolivre_stock_full,
 * tiktok_order_line_items, shopee_returns) update on schedule via the VPS
 * syncs and a full page reload (F5) is acceptable for those — they aren't
 * worth the WebSocket overhead and thundering herd they cause when a sync
 * runs.
 */
export function useRealtimeSync() {
  const queryClient = useQueryClient();
  const pendingKeys = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    function scheduleInvalidation(...prefixes: string[]) {
      for (const p of prefixes) pendingKeys.current.add(p);

      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const keys = Array.from(pendingKeys.current);
        pendingKeys.current.clear();
        console.log("[SG Realtime] Refetching:", keys);
        for (const key of keys) {
          queryClient.invalidateQueries({
            queryKey: [key],
            refetchType: "active",
          });
        }
      }, DEBOUNCE_MS);
    }

    const channel = supabaseSG
      .channel("sg-dashboard-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "mercadolivre_orders" },
        () => scheduleInvalidation("sg-ml-orders", "sg-ml-cancelled", "fiscal-cancellation-candidates")
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "mercadolivre_order_items" },
        () => scheduleInvalidation("sg-ml-orders")
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "nuvemshop_orders" },
        () => scheduleInvalidation("sg-ns-orders", "sg-ns-cancelled")
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "nuvemshop_order_items" },
        () => scheduleInvalidation("sg-ns-orders")
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "shopee_orders" },
        () => scheduleInvalidation("sg-shopee-orders", "sg-shopee-cancelled", "fiscal-cancellation-candidates")
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tiktok_orders" },
        () => scheduleInvalidation("sg-tiktok-orders", "sg-tiktok-cancelled", "sg-kpis", "sg-unified-sales", "sg-revenue-chart", "fiscal-cancellation-candidates")
      )
      .subscribe((status, err) => {
        console.log("[SG Realtime] Status:", status);
        if (err) console.error("[SG Realtime] Error:", err);
      });

    return () => {
      clearTimeout(timer.current);
      supabaseSG.removeChannel(channel);
    };
  }, [queryClient]);
}
