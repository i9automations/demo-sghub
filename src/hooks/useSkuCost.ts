import { useMemo } from "react";
import type { PurchaseOrder, SkuCostData, SkuKit } from "@/lib/sg-types";
import { COSTED_PURCHASE_ORDER_STATUSES } from "@/lib/purchase-order-status";

/**
 * Derives weighted average cost per SKU from active/delivered purchase orders.
 * This is a useMemo hook — no extra DB query needed; it processes
 * the already-fetched orders array from usePurchaseOrders.
 *
 * Returns a Map<sku, SkuCostData> where SkuCostData includes:
 * - weightedAvgCost: current R$/unit weighted average
 * - orderCount: number of cost-bearing purchase orders containing this SKU
 * - sparklinePoints: running weighted average series for trend visualization
 *
 * Zero-cost items (total_cost: 0) are included per user decision —
 * they correctly pull the weighted average down.
 */
export function useSkuCost(orders: PurchaseOrder[]): Map<string, SkuCostData> {
  return useMemo(() => {
    // Keep orders that already represent committed cost in the purchasing flow.
    const confirmed = orders
      .filter((o) => COSTED_PURCHASE_ORDER_STATUSES.includes(o.status))
      .sort((a, b) => a.expected_at.localeCompare(b.expected_at));

    // Build per-SKU timeline: sku -> [{date, qty, cost}, ...]
    const timeline = new Map<string, { date: string; qty: number; cost: number }[]>();

    for (const order of confirmed) {
      for (const item of order.items) {
        if (!item.sku) continue;
        const entries = timeline.get(item.sku) || [];
        entries.push({
          date: order.expected_at,
          qty: item.quantity,
          cost: item.total_cost,
        });
        timeline.set(item.sku, entries);
      }
    }

    // Compute SkuCostData for each SKU
    const result = new Map<string, SkuCostData>();

    for (const [sku, entries] of timeline.entries()) {
      let totalQty = 0;
      let totalCost = 0;
      const sparklinePoints: { x: number; value: number }[] = [];

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        totalQty += entry.qty;
        totalCost += entry.cost;
        const runningAvg = totalQty > 0 ? totalCost / totalQty : 0;
        sparklinePoints.push({ x: i, value: runningAvg });
      }

      const weightedAvgCost = totalQty > 0 ? totalCost / totalQty : 0;

      result.set(sku, {
        sku,
        weightedAvgCost,
        orderCount: entries.length,
        sparklinePoints,
        totalQty,
        totalCost,
      });
    }

    return result;
  }, [orders]);
}

/**
 * Enriches a cost map with kit costs: for each active kit whose kit_sku
 * is not already in the map, derives cost = sum(component.weightedAvgCost * component.quantity).
 * This ensures that when a kit_sku appears in sales, computeCmv picks it up automatically.
 */
export function useSkuCostWithKits(
  orders: PurchaseOrder[],
  kits: SkuKit[] | undefined,
): Map<string, SkuCostData> {
  const baseCostMap = useSkuCost(orders);

  return useMemo(() => {
    if (!kits || kits.length === 0) return baseCostMap;

    const enriched = new Map(baseCostMap);

    for (const kit of kits) {
      if (!kit.is_active) continue;
      // Don't override if the kit_sku already has a cost from purchase orders
      if (enriched.has(kit.kit_sku)) continue;

      let kitCost = 0;
      let allComponentsHaveCost = true;

      for (const comp of kit.components) {
        const compCost = enriched.get(comp.parent_sku);
        if (compCost) {
          kitCost += compCost.weightedAvgCost * comp.quantity;
        } else {
          allComponentsHaveCost = false;
        }
      }

      if (allComponentsHaveCost && kit.components.length > 0) {
        enriched.set(kit.kit_sku, {
          sku: kit.kit_sku,
          weightedAvgCost: kitCost,
          orderCount: 0,
          sparklinePoints: [{ x: 0, value: kitCost }],
          totalQty: 1,
          totalCost: kitCost,
        });
      }
    }

    return enriched;
  }, [baseCostMap, kits]);
}
