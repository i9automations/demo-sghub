import { useMemo } from "react";
import { format, subDays } from "date-fns";
import { useUnifiedSales } from "./useUnifiedSales";
import { useHistoricalDemand } from "./useHistoricalDemand";
import { useSkuCategories, SUBCATEGORIA_TO_CATEGORIA, resolveSkuCategory } from "./useSkuCategories";
import { useStock } from "./useStock";
import { usePurchaseOrders } from "./usePurchaseOrders";
import { useSkuHierarchy } from "./useSkuHierarchy";
import { useSkuStatus } from "./useSkuStatus";
import { useSkuMonthlySales, type MonthlyHistoricalBucket } from "./useSkuMonthlySales";
import { REPLENISHMENT_PURCHASE_ORDER_STATUSES } from "@/lib/purchase-order-status";
import { LEAD_TIME_DAYS } from "@/lib/sg-utils";

export type { MonthlyHistoricalBucket };

// Default historical comparison window if the caller does not pass one.
const DEFAULT_LOOKBACK_DAYS = 90;

// Minimum historical volume (units) for a parent SKU to be included in the
// plan. Low-movers clutter the table without being actionable. The threshold
// scales with the lookback so "30 sales in 90 days" (~10/month) stays as the
// semantic intent regardless of the window chosen by the user.
const MIN_SALES_PER_90D = 30;

// ── Types ─────────────────────────────────────────────────────

export interface DemandSkuRow {
  sku: string;
  productName: string;
  subcategoria: string;
  categoria: string;
  skuWeight: number;
  avgDaily: number;
  monthlyVolumes: Record<string, number>; // "YYYY-MM" → units
  totalNeeded: number;
  estoqueBling: number;
  estoqueML: number;
  estoqueAtual: number;
  aReceber: number;
  pedir: number;
  isOverridden: boolean;
  stockoutRisk: boolean;
  airFreightRisk: boolean;
}

export interface DemandSubcatSummary {
  subcategoria: string;
  categoria: string;
  revenueTarget: number;
  ticketMedio: number;
  volumeNeeded: number;
  monthlyDistribution: Record<string, number>;
  currentStockBling: number;
  currentStockML: number;
  currentStock: number;
  aReceber: number;
  totalPedir: number;
  /** Revenue this subcategoria produced in the lookback window. */
  historicalRevenue: number;
  /** Share of total historical revenue (0..1). */
  historicalShare: number;
}

export interface DemandTotals {
  totalVolumeNeeded: number;
  totalStockBling: number;
  totalStockML: number;
  totalCurrentStock: number;
  totalAReceber: number;
  totalPedir: number;
  skusWithStockoutRisk: number;
  skusNeedingAirFreight: number;
}

export interface DemandPlanningResult {
  isLoading: boolean;
  subcategorySummary: DemandSubcatSummary[];
  skuRows: DemandSkuRow[];
  totals: DemandTotals;
  /** Ticket medio per subcategoria derived from the lookback window. */
  ticketMedioMap: Map<string, number>;
  /** Number of days in the lookback window actually used. */
  lookbackDays: number;
  /** Total revenue across all subcategorias in the lookback window. */
  historicalTotalRevenue: number;
  /** Per-subcategoria revenue in the lookback window. Subcats with zero sales are absent. */
  historicalRevenueBySubcategoria: Map<string, number>;
  /** Per-categoria revenue in the lookback window (summed from subcategorias). */
  historicalRevenueByCategoria: Map<string, number>;
  /**
   * Per-parent-SKU monthly historical sales aggregated across the lookback
   * window. Children are rolled up into their parent. Months with zero sales
   * are absent (read with a default of {qty:0, revenue:0}).
   */
  historicalMonthlyByParent: Map<string, Record<string, MonthlyHistoricalBucket>>;
  /**
   * Ordered list of "YYYY-MM" month keys that the lookback window touches.
   * The first/last entry may be a partial month — they still count for the
   * per-month tooltip breakdown.
   */
  lookbackMonthKeys: string[];
}

// ── Helpers ───────────────────────────────────────────────────

/** Generate array of "YYYY-MM" strings from start to end inclusive */
function generateMonthKeys(start: string, end: string): string[] {
  const months: string[] = [];
  const [sy, sm] = start.split("-").map(Number);
  const [ey, em] = end.split("-").map(Number);
  let y = sy, m = sm;
  while (y < ey || (y === ey && m <= em)) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return months;
}

function daysInMonth(monthKey: string): number {
  const [y, m] = monthKey.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}

// ── Main Hook ─────────────────────────────────────────────────

export function useDemandPlanning(params: {
  revenueTargets: Map<string, number>;
  periodStart: string;
  periodEnd: string;
  overrides: Map<string, Map<string, number>>; // sku → month → volume
  /**
   * Explicit comparative window — when provided, the historical baseline
   * (avg daily, CMV%, monthly buckets) uses this exact date range instead of
   * a trailing N-day window. The lookback in days is derived from the range.
   */
  comparativeRange?: { startDate: string; endDate: string };
  /**
   * Backwards-compatible: trailing-window length in days. Used only when
   * comparativeRange is omitted. Defaults to 90.
   */
  lookbackDays?: number;
  /**
   * When true, include parent SKUs that are manually flagged inactive
   * (sg_sku_status.is_active = false). Default: false, so "saiu de linha"
   * SKUs drop out of the plan entirely.
   */
  includeInactive?: boolean;
}) {
  const { revenueTargets, periodStart, periodEnd, overrides } = params;
  const fallbackDays = Math.max(1, params.lookbackDays ?? DEFAULT_LOOKBACK_DAYS);
  const includeInactive = params.includeInactive ?? false;

  const rangeLookback = useMemo(() => {
    if (params.comparativeRange) return params.comparativeRange;
    return {
      startDate: format(subDays(new Date(), fallbackDays - 1), "yyyy-MM-dd"),
      endDate: format(new Date(), "yyyy-MM-dd"),
    };
  }, [params.comparativeRange, fallbackDays]);

  // Inclusive day count between start and end of the comparative range.
  const lookbackDays = useMemo(() => {
    const start = new Date(rangeLookback.startDate);
    const end = new Date(rangeLookback.endDate);
    return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
  }, [rangeLookback.startDate, rangeLookback.endDate]);

  const sales = useUnifiedSales(rangeLookback);
  const monthlySales = useSkuMonthlySales(rangeLookback);
  const demand = useHistoricalDemand();
  const categories = useSkuCategories();
  const hierarchy = useSkuHierarchy();
  const purchaseOrders = usePurchaseOrders();
  const skuStatus = useSkuStatus();

  // Derive avgDailySalesBySku for useStock
  const avgDailySalesBySku = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sales.skuSummary) {
      map.set(s.sku, s.totalQty / lookbackDays);
    }
    return map;
  }, [sales.skuSummary]);

  const stock = useStock({
    avgDailySalesBySku,
    demandProfileBySku: demand.data ?? undefined,
  });

  const isLoading =
    sales.isLoading ||
    demand.isLoading ||
    (categories.isLoading) ||
    hierarchy.isLoading ||
    stock.isLoading ||
    purchaseOrders.isLoading ||
    skuStatus.isLoading;

  return useMemo((): DemandPlanningResult => {
    if (isLoading) {
      return {
        isLoading: true,
        subcategorySummary: [],
        skuRows: [],
        totals: {
          totalVolumeNeeded: 0,
          totalStockBling: 0,
          totalStockML: 0,
          totalCurrentStock: 0,
          totalAReceber: 0,
          totalPedir: 0,
          skusWithStockoutRisk: 0,
          skusNeedingAirFreight: 0,
        },
        ticketMedioMap: new Map(),
        lookbackDays,
        historicalTotalRevenue: 0,
        historicalRevenueBySubcategoria: new Map(),
        historicalRevenueByCategoria: new Map(),
        historicalMonthlyByParent: new Map(),
        lookbackMonthKeys: [],
      };
    }

    const categoryMap = categories.data?.map ?? new Map();
    const childToParentMap = hierarchy.data?.childToParentMap ?? new Map();
    const demandProfiles = demand.data ?? new Map();
    const months = generateMonthKeys(periodStart, periodEnd);

    // ── Build "a receber" map: sku → total pending qty ──────────
    const aReceberMap = new Map<string, number>();
    const activeOrders = (purchaseOrders.data ?? []).filter((o) =>
      REPLENISHMENT_PURCHASE_ORDER_STATUSES.includes(o.status),
    );
    for (const order of activeOrders) {
      for (const item of order.items) {
        aReceberMap.set(item.sku, (aReceberMap.get(item.sku) ?? 0) + item.quantity);
      }
    }

    // ── Aggregate sales by subcategoria (parent-level) ──────────
    // For each parent SKU: aggregate its own + children sales
    const parentSkus = hierarchy.data?.hierarchyMap ?? new Map();
    const parentSalesMap = new Map<string, { totalQty: number; totalRevenue: number; productName: string }>();

    // First pass: collect raw per-sku sales
    const rawSales = new Map<string, { totalQty: number; totalRevenue: number; productName: string }>();
    for (const s of sales.skuSummary) {
      rawSales.set(s.sku, { totalQty: s.totalQty, totalRevenue: s.totalRevenue, productName: s.productName });
    }

    // Build parent-level aggregated sales
    for (const [parentSku, parent] of parentSkus) {
      const own = rawSales.get(parentSku) ?? { totalQty: 0, totalRevenue: 0, productName: parent.parentName };
      let aggQty = own.totalQty;
      let aggRev = own.totalRevenue;
      for (const childSku of parent.children) {
        const child = rawSales.get(childSku);
        if (child) {
          aggQty += child.totalQty;
          aggRev += child.totalRevenue;
        }
      }
      parentSalesMap.set(parentSku, { totalQty: aggQty, totalRevenue: aggRev, productName: own.productName || parent.parentName });
    }

    // ── Per-parent monthly historical sales (qty + revenue) ─────
    // Backed by the get_sku_monthly_sales RPC (real per-SKU per-month data
    // across ML/NS/Shopee/TikTok). Children are rolled up into their parent
    // so the parent row's tooltip reflects total demand. Standalone SKUs that
    // aren't in any hierarchy are dropped — they don't appear in the table.
    const historicalMonthlyByParent = new Map<string, Record<string, MonthlyHistoricalBucket>>();
    const parentBySku = new Map<string, string>();
    for (const [parentSku, parent] of parentSkus) {
      parentBySku.set(parentSku, parentSku);
      for (const childSku of parent.children) parentBySku.set(childSku, parentSku);
    }
    const monthlySalesMap = monthlySales.data ?? new Map();
    for (const [sku, buckets] of monthlySalesMap) {
      const parentSku = parentBySku.get(sku);
      if (!parentSku) continue;
      let agg = historicalMonthlyByParent.get(parentSku);
      if (!agg) {
        agg = {};
        historicalMonthlyByParent.set(parentSku, agg);
      }
      for (const [monthKey, bucket] of Object.entries(buckets)) {
        const current = agg[monthKey] ?? { qty: 0, revenue: 0 };
        current.qty += bucket.qty;
        current.revenue += bucket.revenue;
        agg[monthKey] = current;
      }
    }

    // ── Ordered month keys spanning the lookback window ─────────
    const lookbackMonthKeys: string[] = [];
    {
      const start = new Date(rangeLookback.startDate);
      const end = new Date(rangeLookback.endDate);
      let y = start.getFullYear();
      let m = start.getMonth() + 1;
      const endY = end.getFullYear();
      const endM = end.getMonth() + 1;
      while (y < endY || (y === endY && m <= endM)) {
        lookbackMonthKeys.push(`${y}-${String(m).padStart(2, "0")}`);
        m++;
        if (m > 12) { m = 1; y++; }
      }
    }

    // ── Group parent SKUs by subcategoria ───────────────────────
    type SubcatData = {
      skus: string[];
      totalQty: number;
      totalRevenue: number;
    };
    const subcatGroups = new Map<string, SubcatData>();

    const minSalesThreshold = Math.ceil((MIN_SALES_PER_90D * lookbackDays) / 90);
    const statusMap = skuStatus.data ?? new Map();
    for (const [parentSku] of parentSkus) {
      const cat = resolveSkuCategory(categoryMap, parentSku, childToParentMap);
      if (!cat) continue;
      const subcat = cat.subcategoria;
      const salesData = parentSalesMap.get(parentSku);
      if (!salesData || salesData.totalQty < minSalesThreshold) continue;
      // Drop SKUs that the user manually flagged as discontinued ("saiu de linha"),
      // unless the caller explicitly asks to include them for review.
      if (!includeInactive) {
        const status = statusMap.get(parentSku);
        if (status && status.is_active === false) continue;
      }

      const existing = subcatGroups.get(subcat) ?? { skus: [], totalQty: 0, totalRevenue: 0 };
      existing.skus.push(parentSku);
      existing.totalQty += salesData.totalQty;
      existing.totalRevenue += salesData.totalRevenue;
      subcatGroups.set(subcat, existing);
    }

    // ── Ticket medio per subcategoria ───────────────────────────
    const ticketMedioMap = new Map<string, number>();
    for (const [subcat, data] of subcatGroups) {
      ticketMedioMap.set(subcat, data.totalQty > 0 ? data.totalRevenue / data.totalQty : 0);
    }

    // ── Historical revenue baseline (per subcat and rolled up per categoria) ─
    const historicalRevenueBySubcategoria = new Map<string, number>();
    const historicalRevenueByCategoria = new Map<string, number>();
    let historicalTotalRevenue = 0;
    for (const [subcat, data] of subcatGroups) {
      historicalRevenueBySubcategoria.set(subcat, data.totalRevenue);
      historicalTotalRevenue += data.totalRevenue;
      const cat = SUBCATEGORIA_TO_CATEGORIA[subcat] ?? subcat;
      historicalRevenueByCategoria.set(
        cat,
        (historicalRevenueByCategoria.get(cat) ?? 0) + data.totalRevenue,
      );
    }

    // ── Build monthly weights per subcategoria ──────────────────
    const subcatMonthlyWeights = new Map<string, Record<string, number>>();
    for (const [subcat, data] of subcatGroups) {
      const rawWeights: Record<string, number> = {};
      let totalWeight = 0;

      for (const monthKey of months) {
        let monthTotal = 0;
        for (const sku of data.skus) {
          const profile = demandProfiles.get(sku) ?? {};
          const daily = profile[monthKey] ?? 0;
          monthTotal += daily * daysInMonth(monthKey);
        }
        rawWeights[monthKey] = monthTotal;
        totalWeight += monthTotal;
      }

      // Normalize or fallback to flat
      const weights: Record<string, number> = {};
      if (totalWeight > 0) {
        for (const mk of months) weights[mk] = rawWeights[mk] / totalWeight;
      } else {
        const flat = 1 / months.length;
        for (const mk of months) weights[mk] = flat;
      }
      subcatMonthlyWeights.set(subcat, weights);
    }

    // ── Build subcategory summaries + SKU rows ──────────────────
    const subcategorySummary: DemandSubcatSummary[] = [];
    const skuRows: DemandSkuRow[] = [];

    for (const [subcat, data] of subcatGroups) {
      const target = revenueTargets.get(subcat) ?? 0;
      const tm = ticketMedioMap.get(subcat) ?? 0;
      const volumeNeeded = tm > 0 ? Math.ceil(target / tm) : 0;
      const monthWeights = subcatMonthlyWeights.get(subcat) ?? {};
      const categoria = SUBCATEGORIA_TO_CATEGORIA[subcat] ?? subcat;

      let subcatStock = 0;
      let subcatStockBling = 0;
      let subcatStockML = 0;
      let subcatAReceber = 0;
      let subcatPedir = 0;

      // Monthly distribution at subcat level
      const subcatMonthly: Record<string, number> = {};
      for (const mk of months) {
        subcatMonthly[mk] = Math.round(volumeNeeded * (monthWeights[mk] ?? 0));
      }

      // Per-SKU breakdown
      for (const sku of data.skus) {
        const salesData = parentSalesMap.get(sku);
        if (!salesData) continue;
        const skuWeight = data.totalQty > 0 ? salesData.totalQty / data.totalQty : 0;

        // Monthly volumes (use override if exists, else computed)
        const skuOverrides = overrides.get(sku);
        const monthlyVolumes: Record<string, number> = {};
        let hasOverride = false;

        for (const mk of months) {
          if (skuOverrides?.has(mk)) {
            monthlyVolumes[mk] = skuOverrides.get(mk)!;
            hasOverride = true;
          } else {
            monthlyVolumes[mk] = Math.round(volumeNeeded * skuWeight * (monthWeights[mk] ?? 0));
          }
        }

        const totalNeeded = Object.values(monthlyVolumes).reduce((s, v) => s + v, 0);
        const stockRow = stock.rows.find((r) => r.sku === sku);
        const estoqueBling = stockRow?.blingStock ?? 0;
        const estoqueML = stockRow?.mlStock ?? 0;
        const estoqueAtual = estoqueBling + estoqueML;
        const aReceber = aReceberMap.get(sku) ?? 0;
        const rawPedir = totalNeeded - estoqueAtual - aReceber;
        const pedir = rawPedir <= 0 ? 0 : Math.ceil(rawPedir / 100) * 100;
        const coverageDays = stockRow?.coverageDays ?? 999;

        subcatStockBling += estoqueBling;
        subcatStockML += estoqueML;
        subcatStock += estoqueAtual;
        subcatAReceber += aReceber;
        subcatPedir += pedir;

        const avgDaily = salesData.totalQty / lookbackDays;

        skuRows.push({
          sku,
          productName: salesData.productName,
          subcategoria: subcat,
          categoria,
          skuWeight,
          avgDaily,
          monthlyVolumes,
          totalNeeded,
          estoqueBling,
          estoqueML,
          estoqueAtual,
          aReceber,
          pedir,
          isOverridden: hasOverride,
          stockoutRisk: coverageDays < 30 && pedir > 0,
          airFreightRisk: coverageDays < LEAD_TIME_DAYS && pedir > 0 && aReceber === 0,
        });
      }

      const historicalRevenue = historicalRevenueBySubcategoria.get(subcat) ?? 0;
      const historicalShare = historicalTotalRevenue > 0
        ? historicalRevenue / historicalTotalRevenue
        : 0;

      subcategorySummary.push({
        subcategoria: subcat,
        categoria,
        revenueTarget: target,
        ticketMedio: tm,
        volumeNeeded,
        monthlyDistribution: subcatMonthly,
        currentStockBling: subcatStockBling,
        currentStockML: subcatStockML,
        currentStock: subcatStock,
        aReceber: subcatAReceber,
        totalPedir: subcatPedir,
        historicalRevenue,
        historicalShare,
      });
    }

    // Sort SKU rows by pedir descending (most urgent first)
    skuRows.sort((a, b) => b.pedir - a.pedir);

    const totals: DemandTotals = {
      totalVolumeNeeded: skuRows.reduce((s, r) => s + r.totalNeeded, 0),
      totalStockBling: skuRows.reduce((s, r) => s + r.estoqueBling, 0),
      totalStockML: skuRows.reduce((s, r) => s + r.estoqueML, 0),
      totalCurrentStock: skuRows.reduce((s, r) => s + r.estoqueAtual, 0),
      totalAReceber: skuRows.reduce((s, r) => s + r.aReceber, 0),
      totalPedir: skuRows.reduce((s, r) => s + r.pedir, 0),
      skusWithStockoutRisk: skuRows.filter((r) => r.stockoutRisk).length,
      skusNeedingAirFreight: skuRows.filter((r) => r.airFreightRisk).length,
    };

    return {
      isLoading: false,
      subcategorySummary,
      skuRows,
      totals,
      ticketMedioMap,
      lookbackDays,
      historicalTotalRevenue,
      historicalRevenueBySubcategoria,
      historicalRevenueByCategoria,
      historicalMonthlyByParent,
      lookbackMonthKeys,
    };
  }, [
    isLoading,
    lookbackDays,
    rangeLookback.startDate,
    rangeLookback.endDate,
    includeInactive,
    sales.skuSummary,
    monthlySales.data,
    demand.data,
    categories.data,
    hierarchy.data,
    stock.rows,
    purchaseOrders.data,
    skuStatus.data,
    revenueTargets,
    periodStart,
    periodEnd,
    overrides,
  ]);
}
