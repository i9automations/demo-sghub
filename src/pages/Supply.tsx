import { useMemo, useCallback, lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { format, subDays } from "date-fns";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { formatCurrency, calculateSeasonalCoverage, calculateStockAtDate } from "@/lib/sg-utils";import { SGBadge } from "@/components/sg/SGBadge";
import { useUnifiedSales } from "@/hooks/useUnifiedSales";
import { useStock, type SalesBreakdown90d } from "@/hooks/useStock";
import { useHistoricalDemand } from "@/hooks/useHistoricalDemand";
import { useSkuStatus, useUpsertSkuStatus } from "@/hooks/useSkuStatus";
import {
  useSkuHierarchy,
  useSetAsParent,
  useAssignToParent,
  useRemoveChild,
  useDeleteParent,
} from "@/hooks/useSkuHierarchy";
import { usePurchaseOrders } from "@/hooks/usePurchaseOrders";
import { useSkuCostWithKits } from "@/hooks/useSkuCost";
import { useSkuKits } from "@/hooks/useSkuKits";
import { REPLENISHMENT_PURCHASE_ORDER_STATUSES } from "@/lib/purchase-order-status";
import StockTable, { StockTableSkeleton } from "@/components/StockTable";
import SupplyTopTabs, { type SupplyView } from "@/components/SupplyTopTabs";
// Lazy-loaded: InvoiceView pulls Anthropic SDK + XLSX (~800KB), only needed on demand
const InvoiceView = lazy(() => import("./supply/InvoiceView"));
const SkuLinkingView = lazy(() => import("./supply/SkuLinkingView"));
const QuoteFlowView = lazy(() => import("./supply/QuoteFlowView"));
const DemandPlanningView = lazy(() => import("./supply/DemandPlanningView"));
const OrderRecommendationView = lazy(() => import("./supply/OrderRecommendationView"));
import { Skeleton } from "@/components/ui/skeleton";
import type { GroupedStockItem, ParentStockRow, RepositionInfo, UnifiedStockRow, SkuDeliveryEntry } from "@/lib/sg-types";
import type { PurchaseOrder } from "@/lib/sg-types";
import React from "react";

const cardContainerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.04,
      delayChildren: 0.02,
    },
  },
};

const cardItemVariants = {
  hidden: { opacity: 0, y: 6 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.15, ease: [0.25, 0.1, 0.25, 1] },
  },
};

// Three rolling 30-day windows covering the last 90 days.
// Window 0 (0–30d) reuses the same range-key as the previous "range30d",
// so existing caches continue to hit.
const today = new Date();
const range0_30 = {
  startDate: format(subDays(today, 29), "yyyy-MM-dd"),
  endDate:   format(today, "yyyy-MM-dd"),
};
const range30_60 = {
  startDate: format(subDays(today, 59), "yyyy-MM-dd"),
  endDate:   format(subDays(today, 30), "yyyy-MM-dd"),
};
const range60_90 = {
  startDate: format(subDays(today, 89), "yyyy-MM-dd"),
  endDate:   format(subDays(today, 60), "yyyy-MM-dd"),
};

export default function SGSupply() {
  const sales0_30  = useUnifiedSales(range0_30);
  const sales30_60 = useUnifiedSales(range30_60);
  const sales60_90 = useUnifiedSales(range60_90);
  const skuStatus = useSkuStatus();
  const upsertSkuStatus = useUpsertSkuStatus();
  const hierarchy = useSkuHierarchy();
  const setAsParent = useSetAsParent();
  const assignToParent = useAssignToParent();
  const removeChild = useRemoveChild();
  const deleteParent = useDeleteParent();
  const purchaseOrders = usePurchaseOrders();
  // M1: seasonal demand profile (30-min cache, fails gracefully if table not yet populated)
  const demand = useHistoricalDemand();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeView = (searchParams.get("view") as SupplyView) || "stock";
  const setActiveView = useCallback(
    (v: SupplyView) => setSearchParams({ view: v }, { replace: true }),
    [setSearchParams],
  );

  // Per-SKU last-90d sales split into three 30-day windows.
  const salesBreakdownBySku = useMemo(() => {
    const map = new Map<string, SalesBreakdown90d>();
    const ensure = (sku: string) => {
      const existing = map.get(sku);
      if (existing) return existing;
      const fresh: SalesBreakdown90d = { m0_30: 0, m30_60: 0, m60_90: 0 };
      map.set(sku, fresh);
      return fresh;
    };
    for (const s of sales0_30.skuSummary)  ensure(s.sku).m0_30  += s.totalQty;
    for (const s of sales30_60.skuSummary) ensure(s.sku).m30_60 += s.totalQty;
    for (const s of sales60_90.skuSummary) ensure(s.sku).m60_90 += s.totalQty;
    return map;
  }, [sales0_30.skuSummary, sales30_60.skuSummary, sales60_90.skuSummary]);

  // Rolling 90-day daily average, used as fallback for seasonal coverage.
  const avgDailySalesBySku = useMemo(() => {
    const map = new Map<string, number>();
    for (const [sku, b] of salesBreakdownBySku) {
      map.set(sku, (b.m0_30 + b.m30_60 + b.m60_90) / 90);
    }
    return map;
  }, [salesBreakdownBySku]);

  // M1: pass demand profile to useStock for seasonal coverage calculation
  const stock = useStock({
    avgDailySalesBySku,
    salesBreakdownBySku,
    skuStatusMap: skuStatus.data,
    demandProfileBySku: demand.data ?? undefined,
  });

  const salesLoading = sales0_30.isLoading || sales30_60.isLoading || sales60_90.isLoading;
  const isLoading = salesLoading || stock.isLoading || skuStatus.isLoading || hierarchy.isLoading || purchaseOrders.isLoading;

  const kitsQuery = useSkuKits();
  const costMap = useSkuCostWithKits(purchaseOrders.data ?? [], kitsQuery.data);

  const repositionMap = useMemo((): Map<string, RepositionInfo> => {
    const result = new Map<string, RepositionInfo>();
    const activeOrders = (purchaseOrders.data ?? []).filter((o) =>
      REPLENISHMENT_PURCHASE_ORDER_STATUSES.includes(o.status)
    );
    if (activeOrders.length === 0) return result;

    const today = new Date();

    // Build SKU -> replenishment order entries lookup
    const skuOrders = new Map<string, { order: PurchaseOrder; qty: number }[]>();
    for (const order of activeOrders) {
      for (const item of order.items) {
        const existing = skuOrders.get(item.sku) || [];
        existing.push({ order, qty: item.quantity });
        skuOrders.set(item.sku, existing);
      }
    }

    for (const [sku, orderEntries] of skuOrders.entries()) {
      // Find stock row for this SKU
      const stockRow = stock.rows.find((r) => r.sku === sku);
      if (!stockRow) continue;

      // Sort by delivery date to find nearest
      orderEntries.sort((a, b) => a.order.expected_at.localeCompare(b.order.expected_at));
      const nearest = orderEntries[0];

      const deliveryDate = new Date(nearest.order.expected_at + "T00:00:00");
      const daysUntilDelivery = Math.max(
        0,
        Math.round((deliveryDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
      );

      // M3 -- Seasonal PO projection: project stock at delivery using seasonal demand.
      // Includes ALL pending POs for this SKU (stock injections on delivery dates).
      const allSkuPOs = orderEntries.map((e) => ({
        expectedAt: e.order.expected_at,
        qty: e.qty,
      }));
      const demandProfile = demand.data?.get(sku) ?? {};
      const projectedStockAtDelivery = calculateStockAtDate(
        stockRow.totalStock,
        demandProfile,
        deliveryDate,
        allSkuPOs,
        stockRow.avgDailySales,
        today,
      );

      const totalPendingQty = orderEntries.reduce((s, e) => s + e.qty, 0);

      // coverageDelta: positive = stock survives to delivery, negative = ruptura before delivery
      const coverageDelta = Math.round(projectedStockAtDelivery);

      result.set(sku, {
        nearestOrderName: nearest.order.name,
        nearestOrderDate: nearest.order.expected_at,
        nearestOrderQty: nearest.qty,
        allPendingOrderCount: orderEntries.length,
        totalPendingQty,
        daysUntilDelivery,
        projectedStockAtDelivery,
        coverageDelta,
        stockoutDate: stockRow.coverageUntilDate ?? null,
      });
    }

    return result;
  }, [purchaseOrders.data, stock.rows, demand.data]);

  // Build per-SKU delivery entries for stock popover
  const deliveriesBySku = useMemo((): Map<string, SkuDeliveryEntry[]> => {
    const result = new Map<string, SkuDeliveryEntry[]>();
    const activeOrders = (purchaseOrders.data ?? []).filter((o) =>
      REPLENISHMENT_PURCHASE_ORDER_STATUSES.includes(o.status)
    );
    for (const order of activeOrders) {
      for (const item of order.items) {
        const existing = result.get(item.sku) ?? [];
        existing.push({
          orderName: order.name,
          orderId: order.id,
          expectedAt: order.expected_at,
          quantity: item.quantity,
          status: order.status,
        });
        result.set(item.sku, existing);
      }
    }
    for (const [, entries] of result) {
      entries.sort((a, b) => a.expectedAt.localeCompare(b.expectedAt));
    }
    return result;
  }, [purchaseOrders.data]);

  const skusAtRisk = useMemo(() => {
    let count = 0;
    let nearestDate: string | null = null;
    for (const [, info] of repositionMap) {
      if (info.coverageDelta < 0) {
        count++;
        if (!nearestDate || info.nearestOrderDate < nearestDate) {
          nearestDate = info.nearestOrderDate;
        }
      }
    }
    return { count, nearestDate };
  }, [repositionMap]);

  const totalEmEstoque = useMemo(() => {
    const childToParentMap = hierarchy.data?.childToParentMap ?? new Map<string, string>();
    const statusMap = skuStatus.data;
    return stock.rows
      .filter((r) => {
        if (!r.isActive) return false;
        if (childToParentMap.has(r.sku)) return false; // filhos nao tem estoque proprio
        // Only count physical stock in the total value
        const st = statusMap?.get(r.sku)?.stock_type ?? "physical";
        return st === "physical";
      })
      .reduce((sum, r) => {
        const avgCost = costMap.get(r.sku)?.weightedAvgCost ?? 0;
        return sum + r.totalStock * avgCost;
      }, 0);
  }, [stock.rows, costMap, hierarchy.data, skuStatus.data]);

  const groupedData = useMemo((): GroupedStockItem[] => {
    if (!hierarchy.data) {
      // No hierarchy data: all rows are individual
      return stock.rows.map((row) => ({ type: "individual" as const, row }));
    }

    const { hierarchyMap, childToParentMap } = hierarchy.data;
    const result: GroupedStockItem[] = [];
    const handledChildren = new Set<string>();

    // Build parent rows
    for (const parent of hierarchyMap.values()) {
      const childRows = parent.children
        .map((childSku) => stock.rows.find((r) => r.sku === childSku))
        .filter((r): r is UnifiedStockRow => r !== undefined);

      for (const child of childRows) handledChildren.add(child.sku);

      // Children share the parent's physical stock -- they have no independent
      // inventory. Stock always comes from the parent's own row only.
      // Sales aggregate parent + children (children track channel attribution).
      const parentOwnRow = stock.rows.find((r) => r.sku === parent.parentSku);

      const totalNsStock = parentOwnRow?.blingStock ?? 0;
      const totalMlStock = parentOwnRow?.mlStock ?? 0;
      const totalStock = totalNsStock + totalMlStock;

      const salesRows = parentOwnRow ? [parentOwnRow, ...childRows] : childRows;
      const totalSales90d = salesRows.reduce((s, r) => s + r.sales90d, 0);
      const totalAvgDaily = salesRows.reduce((s, r) => s + r.avgDailySales, 0);
      const aggMonthly = salesRows.reduce(
        (acc, r) => {
          acc.m0_30  += r.monthlySales90d.m0_30;
          acc.m30_60 += r.monthlySales90d.m30_60;
          acc.m60_90 += r.monthlySales90d.m60_90;
          return acc;
        },
        { m0_30: 0, m30_60: 0, m60_90: 0 },
      );
      const parentHasSalesLast90d = totalSales90d > 0;

      // M1 -- Seasonal coverage for parent row.
      // Use parent SKU's demand profile (parent holds physical stock; children are promo variants).
      const parentProfile = demand.data?.get(parent.parentSku) ?? {};
      const { coverageDays, coverageUntilDate, coverageStatus: parentCoverageStatus } =
        calculateSeasonalCoverage(totalStock, parentProfile, totalAvgDaily);

      const isActive = parentOwnRow
        ? parentOwnRow.isActive
        : (skuStatus.data?.get(parent.parentSku)?.is_active ?? true);

      result.push({
        type: "parent",
        parentSku: parent.parentSku,
        parentName: parent.parentName,
        totalNsStock,
        totalMlStock,
        totalStock,
        totalSales90d,
        monthlySales90d: aggMonthly,
        avgDailySales: totalAvgDaily,
        hasSalesLast90d: parentHasSalesLast90d,
        coverageDays,
        coverageUntilDate,
        coverageStatus: parentCoverageStatus,
        isActive,
        children: childRows,
      });
    }

    // Only parent SKUs are shown in the stock view -- ungrouped individual SKUs are managed via Vinculo de SKUs

    // Sort by coverageDays ascending (urgency ordering)
    return result.sort((a, b) => {
      const aCov = a.type === "parent" ? a.coverageDays : a.row.coverageDays;
      const bCov = b.type === "parent" ? b.coverageDays : b.row.coverageDays;
      return aCov - bCov;
    });
  }, [stock.rows, hierarchy.data]);

  const groupedAlerts = useMemo(() => {
    // Only count active grouped items
    const activeItems = groupedData.filter((item) => {
      if (item.type === "parent") return item.isActive;
      return item.row.isActive;
    });

    const activeCount = activeItems.length;

    // Derive alert buckets from coverage status (seasonal model, lead-time calibrated)
    const getStatus = (item: GroupedStockItem) =>
      item.type === "parent" ? item.coverageStatus : item.row.coverageStatus;

    const zeroStock  = activeItems.filter((i) => getStatus(i) === "RUPTURA").length;
    const critical   = activeItems.filter((i) => getStatus(i) === "CRITICO").length;
    const low        = activeItems.filter((i) => getStatus(i) === "BAIXO").length;
    const healthy    = activeItems.filter((i) => getStatus(i) === "SAUDAVEL" || getStatus(i) === "OK").length;

    return { zeroStock, critical, low, healthy, activeCount };
  }, [groupedData]);

  const handleInactivate = useCallback((
    skus: { sku: string; productName: string }[],
    reason: string | null
  ) => {
    const now = new Date().toISOString();
    const rows = skus.map((s) => ({
      sku: s.sku,
      is_active: false,
      deactivated_at: now,
      reason: reason || null,
      updated_at: now,
    }));
    upsertSkuStatus.mutate(rows, {
      onSuccess: () => {
        toast.success(
          `${skus.length} SKU${skus.length > 1 ? "s" : ""} inativado${skus.length > 1 ? "s" : ""}`
        );
      },
      onError: () => {
        toast.error("Erro ao inativar SKUs. Tente novamente.");
      },
    });
  }, [upsertSkuStatus]);

  const handleReactivate = useCallback((skuIds: string[]) => {
    const now = new Date().toISOString();
    const rows = skuIds.map((sku) => ({
      sku,
      is_active: true,
      deactivated_at: null,
      reason: null,
      updated_at: now,
    }));
    upsertSkuStatus.mutate(rows, {
      onSuccess: () => {
        toast.success(
          `${skuIds.length} SKU${skuIds.length > 1 ? "s" : ""} reativado${skuIds.length > 1 ? "s" : ""}`
        );
      },
      onError: () => {
        toast.error("Erro ao reativar SKUs. Tente novamente.");
      },
    });
  }, [upsertSkuStatus]);

  const handleSetAsParent = useCallback(async (skus: { sku: string; productName: string }[]) => {
    const failed: string[] = [];
    for (const s of skus) {
      try {
        await setAsParent.mutateAsync(s);
      } catch {
        failed.push(s.sku);
      }
    }
    const succeeded = skus.length - failed.length;
    if (succeeded > 0) {
      toast.success(
        `${succeeded} SKU${succeeded > 1 ? "s" : ""} definido${succeeded > 1 ? "s" : ""} como pai`
      );
    }
    if (failed.length > 0) {
      toast.error(`Falha ao definir ${failed.length} SKU(s) como pai: ${failed.join(", ")}`);
    }
  }, [setAsParent]);

  const handleAssignToParent = useCallback((parentSku: string, parentName: string, childSkus: string[]) => {
    assignToParent.mutate(
      { parentSku, parentName, childSkus },
      {
        onSuccess: () => {
          toast.success(
            `${childSkus.length} SKU${childSkus.length > 1 ? "s" : ""} atribuido${childSkus.length > 1 ? "s" : ""} como filho`
          );
        },
      }
    );
  }, [assignToParent]);

  const handleRemoveChild = useCallback((childSku: string) => {
    removeChild.mutate(childSku);
  }, [removeChild]);

  const handleRemoveGroup = useCallback((parentSku: string) => {
    deleteParent.mutate(parentSku, {
      onSuccess: () => {
        toast.success("Agrupamento desfeito");
      },
    });
  }, [deleteParent]);

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Top tab strip removed — sub-views now live in the main sidebar (SGSidebar). */}

      {/* Invoice / Linking / QuoteFlow / Demanda / Recomendacao -- lazy-loaded on first access */}
      <Suspense fallback={<div className="flex-1 p-4 lg:p-8"><Skeleton className="h-[400px] rounded-xl" /></div>}>
        {activeView === "invoice" && (
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            <InvoiceView />
          </div>
        )}
        {activeView === "linking" && (
          <div className="flex-1 min-w-0 overflow-auto">
            <SkuLinkingView />
          </div>
        )}
        {activeView === "quoteflow" && (
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            <QuoteFlowView />
          </div>
        )}
        {activeView === "demanda" && (
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            <DemandPlanningView />
          </div>
        )}
        {activeView === "recomendacao" && (
          <div className="flex-1 min-w-0 overflow-auto">
            <OrderRecommendationView />
          </div>
        )}
      </Suspense>

      {/* Stock view */}
      {activeView === "stock" && (
      <div className="flex-1 min-w-0 overflow-auto p-4 lg:p-8">
      {/* Header */}
      <div className="mb-6 lg:mb-8">
        <h1 className="text-xl sm:text-2xl font-bold text-sg-text-primary">
          Supply Chain
        </h1>
        <p className="text-sg-sm mt-1 text-sg-text-tertiary">
          Estoque unificado &middot; cobertura sazonal &middot; lead time 6 meses
        </p>
      </div>

      {isLoading ? (
        <>
          {/* Alert Card Skeletons -- 4 main + 2 new */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl bg-black/[0.06]" />
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
            {[...Array(2)].map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl bg-black/[0.06]" />
            ))}
          </div>
          {/* Table Skeleton */}
          <StockTableSkeleton />
        </>
      ) : (
        <>
          {/* Status Cards -- semantic alpha */}
          <motion.div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 mb-3" variants={cardContainerVariants} initial="hidden" animate="visible">
            {([
              { key: 'ruptura', label: 'Ruptura', count: groupedAlerts.zeroStock, color: '#fca5a5', bg: 'rgba(252,165,165,0.08)', border: 'rgba(252,165,165,0.18)' },
              { key: 'critico', label: 'Critico', count: groupedAlerts.critical, color: '#fcd34d', bg: 'rgba(252,211,77,0.08)', border: 'rgba(252,211,77,0.18)' },
              { key: 'baixo', label: 'Baixo', count: groupedAlerts.low, color: '#93c5fd', bg: 'rgba(147,197,253,0.08)', border: 'rgba(147,197,253,0.18)' },
              { key: 'saudavel', label: 'Saudavel', count: groupedAlerts.healthy, color: '#6ee7b7', bg: 'rgba(110,231,183,0.08)', border: 'rgba(110,231,183,0.18)' },
            ] as const).map((s) => (
              <motion.div key={s.key} variants={cardItemVariants}>
                <div className="relative p-4 rounded-lg" style={{ background: s.bg, border: `1px solid ${s.border}` }}>
                  <p className="text-[8px] font-semibold uppercase tracking-[0.12em] mb-1.5 opacity-80" style={{ color: s.color }}>{s.label}</p>
                  <p className="text-3xl font-extrabold leading-none tabular-nums" style={{ color: s.color, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>{s.count}</p>
                  <p className="text-[8px] mt-1 opacity-40" style={{ color: s.color }}>SKUs</p>
                </div>
              </motion.div>
            ))}
          </motion.div>

          {/* Hero -- Total em Estoque */}
          <div className="sg-card relative p-4 mb-3">
            <div className="absolute top-0 left-0 right-0 h-[1px]" style={{ background: 'linear-gradient(90deg, rgba(20,20,20,0.14), transparent 50%)' }} />
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[8px] font-semibold uppercase tracking-widest mb-2" style={{ color: 'rgba(20,20,20,0.46)' }}>Total em Estoque</p>
                <p className="text-[30px] font-extrabold leading-none tabular-nums" style={{ color: '#141414', letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(totalEmEstoque)}</p>
              </div>
              <SGBadge label={`${skusAtRisk.count} SKUs em Risco`} variant={skusAtRisk.count > 0 ? "danger" : "success"} />
            </div>
          </div>

          {/* Stock Table */}
          <StockTable
            groupedData={groupedData}
            skuStatusMap={skuStatus.data}
            onInactivate={handleInactivate}
            onReactivate={handleReactivate}
            isMutating={upsertSkuStatus.isPending}
            hierarchyParents={hierarchy.data?.parents ?? []}
            childToParentMap={hierarchy.data?.childToParentMap ?? new Map()}
            onRemoveChild={handleRemoveChild}
            onRemoveGroup={handleRemoveGroup}
            isHierarchyMutating={
              setAsParent.isPending ||
              assignToParent.isPending ||
              removeChild.isPending ||
              deleteParent.isPending
            }
            repositionMap={repositionMap}
            costMap={costMap}
            deliveriesBySku={deliveriesBySku}
            demandProfile={demand.data ?? undefined}
          />
        </>
      )}

      </div>
      )}
    </div>
  );
}

