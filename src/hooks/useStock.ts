import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { supabaseSG } from "@/lib/supabase";
import { calculateSeasonalCoverage } from "@/lib/sg-utils";
import type { MLStockItem, BlingStockItem, UnifiedStockRow } from "@/lib/sg-types";

/** Per-SKU breakdown of last-90d sales split into three rolling 30-day windows */
export interface SalesBreakdown90d {
  m0_30: number;   // units sold in last 30 days
  m30_60: number;  // units sold 30–60 days ago
  m60_90: number;  // units sold 60–90 days ago
}

interface UseStockOptions {
  enabled?: boolean;
  /** Average daily sales by SKU (from useUnifiedSales last 90 days) — used as fallback */
  avgDailySalesBySku?: Map<string, number>;
  /** Per-SKU breakdown of last-90d sales into three rolling 30-day windows */
  salesBreakdownBySku?: Map<string, SalesBreakdown90d>;
  /** SKU activation status map from sg_sku_status table */
  skuStatusMap?: Map<string, { is_active: boolean }>;
  /**
   * Seasonal demand profile from useHistoricalDemand (M1).
   * Map<sku, Record<"YYYY-MM", avgDailyUnits>>
   * When provided, calculateSeasonalCoverage() is used instead of linear 30d avg.
   */
  demandProfileBySku?: Map<string, Record<string, number>>;
}

export function useStock(options: UseStockOptions = {}) {
  const mlStock = useQuery({
    queryKey: ["sg-ml-stock"],
    queryFn: async () => {
      // Supabase default limit is 1000 rows — paginate to fetch all
      const allData: MLStockItem[] = [];
      const pageSize = 1000;
      let from = 0;
      while (true) {
        const { data, error } = await supabaseSG
          .from("mercadolivre_stock_full")
          .select("item_id, variation_id, sku, title, available_quantity, updated_at")
          .range(from, from + pageSize - 1);
        if (error) throw error;
        allData.push(...((data || []) as MLStockItem[]));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      return allData;
    },
    enabled: options.enabled ?? true,
    staleTime: 30 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
  });

  const blingStock = useQuery({
    queryKey: ["sg-bling-stock"],
    queryFn: async () => {
      // Supabase default limit is 1000 rows — paginate to fetch all
      const allData: BlingStockItem[] = [];
      const pageSize = 1000;
      let from = 0;
      while (true) {
        const { data, error } = await supabaseSG
          .from("bling_stock")
          .select("sku, product_name, quantity")
          .range(from, from + pageSize - 1);
        if (error) throw error;
        allData.push(...((data || []) as BlingStockItem[]));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      return allData;
    },
    enabled: options.enabled ?? true,
    staleTime: 30 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
  });

  const isLoading = mlStock.isLoading || blingStock.isLoading;

  const unified = useMemo((): UnifiedStockRow[] => {
    const skuMap = new Map<string, {
      productName: string;
      mlStock: number;
      blingStock: number;
    }>();

    // ML stock — handle synchronized "catálogo" listings correctly.
    //
    // For listings WITHOUT variations (variation_id = 0), multiple item_ids for the
    // same SKU are ML catalog-synchronized publications that all share the SAME
    // physical Full warehouse pool. Summing them would multiply the real stock by N.
    // Correct approach: take MAX(available_quantity) per SKU (= the shared pool size).
    //
    // For listings WITH variations (variation_id != 0), each variation has its own
    // bin in the warehouse, so they should be summed — but they also have distinct
    // SKUs in our setup, so they naturally land in separate skuMap entries.
    //
    // TODO (long-term): store catalog_product_id from GET /items/{item_id} in this
    // table and UPSERT by (catalog_product_id) in n8n — then dedup is at DB level.
    const seenSkuItemIds = new Set<string>();
    // First pass: collect max available_quantity per SKU for variation_id=0 items
    const maxQtyBySku = new Map<string, number>();
    for (const item of mlStock.data || []) {
      const sku = item.sku || "";
      if (!sku || (item.variation_id ?? 0) !== 0) continue;
      const qty = item.available_quantity || 0;
      if (qty > (maxQtyBySku.get(sku) ?? 0)) maxQtyBySku.set(sku, qty);
    }
    for (const item of mlStock.data || []) {
      const sku = item.sku || "";
      if (!sku) continue;
      // Deduplicate repeated rows for the same item_id
      if (item.item_id) {
        const itemKey = `${sku}|${item.item_id}`;
        if (seenSkuItemIds.has(itemKey)) continue;
        seenSkuItemIds.add(itemKey);
      }
      const existing = skuMap.get(sku) || { productName: item.title || sku, mlStock: 0, blingStock: 0 };
      if (item.title) existing.productName = item.title;
      if ((item.variation_id ?? 0) === 0) {
        // For non-variation items: only the FIRST row sets the max qty (skip subsequent rows)
        if (existing.mlStock === 0) {
          existing.mlStock = maxQtyBySku.get(sku) ?? 0;
        }
      } else {
        // For variation items: sum normally (distinct physical bins per variation)
        existing.mlStock += item.available_quantity || 0;
      }
      skuMap.set(sku, existing);
    }

    // Bling stock (physical warehouse stock — replaces nuvemshop_stock)
    for (const item of blingStock.data || []) {
      const sku = item.sku || "";
      if (!sku) continue;
      const existing = skuMap.get(sku) || { productName: item.product_name || sku, mlStock: 0, blingStock: 0 };
      existing.blingStock += item.quantity || 0;
      if (item.product_name) existing.productName = item.product_name;
      skuMap.set(sku, existing);
    }

    const today = new Date();

    const rows: UnifiedStockRow[] = [];
    for (const [sku, data] of skuMap.entries()) {
      const totalStock = data.mlStock + data.blingStock;
      const avgDaily = options.avgDailySalesBySku?.get(sku) || 0;

      // M1 — Seasonal coverage: use demand profile when available, fall back to linear
      const demandProfile = options.demandProfileBySku?.get(sku) ?? {};
      const { coverageDays, coverageUntilDate, coverageStatus } = calculateSeasonalCoverage(
        totalStock,
        demandProfile,
        avgDaily,  // fallback: last-30d average
        today,
      );

      const isActive = options.skuStatusMap
        ? (options.skuStatusMap.get(sku)?.is_active ?? true)
        : true;

      const breakdown = options.salesBreakdownBySku?.get(sku) ?? { m0_30: 0, m30_60: 0, m60_90: 0 };
      const sales90d = breakdown.m0_30 + breakdown.m30_60 + breakdown.m60_90;
      const hasSalesLast90d = sales90d > 0;

      rows.push({
        sku,
        productName: data.productName,
        mlStock: data.mlStock,
        blingStock: data.blingStock,
        totalStock,
        sales90d,
        monthlySales90d: breakdown,
        avgDailySales: avgDaily,
        hasSalesLast90d,
        coverageDays,
        coverageUntilDate,
        coverageStatus,
        isActive,
      });
    }

    return rows.sort((a, b) => a.coverageDays - b.coverageDays);
  }, [mlStock.data, blingStock.data, options.avgDailySalesBySku, options.salesBreakdownBySku, options.skuStatusMap, options.demandProfileBySku]);

  const alerts = useMemo(() => {
    const activeRows = unified.filter((r) => r.isActive);
    const zeroStock = activeRows.filter((r) => r.totalStock === 0).length;
    const critical = activeRows.filter((r) => r.totalStock > 0 && r.totalStock < 5).length;
    const low = activeRows.filter((r) => r.totalStock >= 5 && r.totalStock < 20).length;
    return { zeroStock, critical, low };
  }, [unified]);

  return {
    rows: unified,
    alerts,
    isLoading,
    activeRowCount: unified.filter((r) => r.isActive).length,
  };
}
