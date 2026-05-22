import { useState, useMemo, useEffect } from "react";
import { format } from "date-fns";
import { AnimatePresence, motion } from "framer-motion";
import { useDashboardOverview } from "@/hooks/useDashboardOverview";
import { useStock } from "@/hooks/useStock";
import { usePurchaseOrders } from "@/hooks/usePurchaseOrders";
import { useSkuCostWithKits } from "@/hooks/useSkuCost";
import { useSkuKits } from "@/hooks/useSkuKits";
import { useSkuHierarchy } from "@/hooks/useSkuHierarchy";
import PeriodFilter from "@/components/PeriodFilter";
import KPICard from "@/components/KPICard";
import RevenueChart from "@/components/RevenueChart";
import ChannelDonut from "@/components/ChannelDonut";
import BrazilMap from "@/components/BrazilMap";
import SKUTable, { SKUTableSkeleton } from "@/components/SKUTable";
import { Skeleton } from "@/components/ui/skeleton";

const defaultRange = {
  startDate: format(new Date(), "yyyy-MM-dd"),
  endDate: format(new Date(), "yyyy-MM-dd"),
};

const kpiContainerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.04,
      delayChildren: 0.02,
    },
  },
};

const kpiItemVariants = {
  hidden: { opacity: 0, y: 6 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.15, ease: [0.25, 0.1, 0.25, 1] },
  },
};

export default function SGDashboard() {
  const [range, setRange] = useState(defaultRange);
  const [tableDataEnabled, setTableDataEnabled] = useState(false);
  const { kpis, sales, isLoading, isFetching } = useDashboardOverview(range, {
    adInvestmentEnabled: tableDataEnabled,
  });
  const stock = useStock({ enabled: tableDataEnabled });
  const { data: purchaseOrders = [] } = usePurchaseOrders(tableDataEnabled);
  const kitsQuery = useSkuKits(tableDataEnabled);
  const costMap = useSkuCostWithKits(purchaseOrders, kitsQuery.data);
  const hierarchy = useSkuHierarchy();

  useEffect(() => {
    const timer = window.setTimeout(() => setTableDataEnabled(true), 250);
    return () => window.clearTimeout(timer);
  }, []);

  // Aggregate child SKU sales into their parent rows so children don't appear
  // as separate rows in the dashboard (avoids duplicated stock/CMV).
  const aggregatedSkuSummary = useMemo(() => {
    const childToParentMap = hierarchy.data?.childToParentMap ?? new Map<string, string>();
    const hierarchyMap = hierarchy.data?.hierarchyMap;
    if (!childToParentMap.size) return sales.skuSummary;

    const CHANNELS = ["ml", "site", "atacado", "shopee", "tiktok"] as const;
    type SkuRow = typeof sales.skuSummary[number];
    const resultMap = new Map<string, SkuRow>();

    for (const row of sales.skuSummary) {
      const parentSku = childToParentMap.get(row.sku);

      if (parentSku) {
        // Child SKU — merge sales into parent row
        const existing = resultMap.get(parentSku);
        if (existing) {
          existing.totalQty += row.totalQty;
          existing.totalRevenue += row.totalRevenue;
          for (const ch of CHANNELS) {
            existing.byChannel[ch].qty += row.byChannel[ch].qty;
            existing.byChannel[ch].revenue += row.byChannel[ch].revenue;
          }
        } else {
          // Parent not yet seen — create phantom row from hierarchy metadata
          const parentInfo = hierarchyMap?.get(parentSku);
          resultMap.set(parentSku, {
            sku: parentSku,
            productName: parentInfo?.parentName ?? parentSku,
            totalQty: row.totalQty,
            totalRevenue: row.totalRevenue,
            byChannel: {
              ml: { ...row.byChannel.ml },
              site: { ...row.byChannel.site },
              atacado: { ...row.byChannel.atacado },
              shopee: { ...row.byChannel.shopee },
              tiktok: { ...row.byChannel.tiktok },
            },
            abc: row.abc,
          });
        }
      } else {
        // Standalone or parent SKU — add as-is, but merge if phantom was created earlier
        const existing = resultMap.get(row.sku);
        if (existing) {
          // Phantom parent was created from a child seen earlier — add parent's own sales
          existing.totalQty += row.totalQty;
          existing.totalRevenue += row.totalRevenue;
          for (const ch of CHANNELS) {
            existing.byChannel[ch].qty += row.byChannel[ch].qty;
            existing.byChannel[ch].revenue += row.byChannel[ch].revenue;
          }
          // Prefer parent's own ABC classification
          existing.abc = row.abc;
        } else {
          resultMap.set(row.sku, { ...row });
        }
      }
    }

    return Array.from(resultMap.values()).sort((a, b) => b.totalRevenue - a.totalRevenue);
  }, [sales.skuSummary, hierarchy.data]);

  // Collapse stock rows by hierarchy: Bling mirrors the parent's quantity to
  // every child SKU, so we must use ONLY the parent row's blingStock (not sum).
  // For ML stock, each child listing has its own fulfillment bin, so we take MAX
  // (same shared pool logic as catalog items) across the group.
  const aggregatedStockRows = useMemo(() => {
    const childToParentMap = hierarchy.data?.childToParentMap ?? new Map<string, string>();
    const hierarchyMap = hierarchy.data?.hierarchyMap;
    if (!childToParentMap.size) return stock.rows;

    // Build a set of all known parent SKUs
    const parentSkus = new Set(hierarchyMap?.keys() ?? []);

    // For each parent: keep parent's own blingStock (mirrored), take max mlStock across group
    const parentMlMax = new Map<string, number>();
    for (const row of stock.rows) {
      const parentSku = childToParentMap.get(row.sku) ?? (parentSkus.has(row.sku) ? row.sku : null);
      if (!parentSku) continue;
      const cur = parentMlMax.get(parentSku) ?? 0;
      if (row.mlStock > cur) parentMlMax.set(parentSku, row.mlStock);
    }

    return stock.rows.map((r) => {
      // Drop child rows — they're mirrors of the parent
      if (childToParentMap.has(r.sku)) return null;

      if (parentSkus.has(r.sku)) {
        const mlStock = parentMlMax.get(r.sku) ?? r.mlStock;
        return { ...r, mlStock, totalStock: r.blingStock + mlStock };
      }
      return r; // standalone SKU — pass through
    }).filter(Boolean) as typeof stock.rows;
  }, [stock.rows, hierarchy.data]);

  return (
    <div className="w-full min-w-0 p-4 lg:p-8 max-w-[1400px] mx-auto overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 lg:mb-8">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-sg-text-primary">
            Dashboard
          </h1>
          <p className="text-sm mt-1 text-sg-text-tertiary">
            Visão geral de todos os canais
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5 text-xs text-sg-text-tertiary">
            <span className="relative flex h-2 w-2">
              <span className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${isFetching ? "animate-ping bg-amber-400" : "animate-ping bg-green-400"}`} />
              <span className={`relative inline-flex rounded-full h-2 w-2 ${isFetching ? "bg-amber-500" : "bg-green-500"}`} />
            </span>
            {isFetching ? "Carregando" : "Tempo real"}
          </div>
          <PeriodFilter value={range} onChange={setRange} />
        </div>
      </div>

      <AnimatePresence mode="wait">
      {isLoading ? (
        <motion.div key="skeleton" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
          {/* KPI Skeletons — row 1: 4 cols */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-[72px] rounded-xl bg-black/[0.06]" />
            ))}
          </div>
          {/* KPI Skeletons — row 2: 4 cols */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-[72px] rounded-xl bg-black/[0.06]" />
            ))}
          </div>
          {/* Charts Skeleton */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-2 mb-2">
            <Skeleton className="col-span-1 lg:col-span-3 h-[320px] lg:h-[380px] rounded-xl bg-black/[0.06]" />
            <div className="col-span-1 lg:col-span-2">
              <Skeleton className="h-[320px] lg:h-[380px] rounded-xl bg-black/[0.06]" />
            </div>
          </div>
          {/* Table Skeleton */}
          <SKUTableSkeleton />
        </motion.div>
      ) : (
        <motion.div key="content" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
          {/* KPI Row 1: 4 columns */}
          <motion.div
            className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2"
            variants={kpiContainerVariants}
            initial="hidden"
            animate="visible"
          >
            {kpis.slice(0, 4).map((kpi, index) => (
              <motion.div key={kpi.label} variants={kpiItemVariants}>
                <KPICard kpi={kpi} useBlur={index < 2} />
              </motion.div>
            ))}
          </motion.div>

          {/* KPI Row 2: 4 columns */}
          <motion.div
            className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2"
            variants={kpiContainerVariants}
            initial="hidden"
            animate="visible"
          >
            {kpis.slice(4).map((kpi) => (
              <motion.div key={kpi.label} variants={kpiItemVariants}>
                <KPICard kpi={kpi} />
              </motion.div>
            ))}
          </motion.div>

          {/* Charts: Revenue + Donut + Brazil Map */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-2 mb-4">
            <div className="col-span-1 lg:col-span-3 min-h-[320px] lg:min-h-[380px]">
              <RevenueChart data={sales.revenueByDate} topSKUs={aggregatedSkuSummary.slice(0, 15)} />
            </div>

            <div className="col-span-1 lg:col-span-2 flex flex-col gap-2 min-h-[320px]">
              <div className="min-h-[300px]">
                <ChannelDonut
                  revenueByChannel={sales.revenueByChannel}
                  ordersByChannel={sales.ordersByChannel}
                />
              </div>
              <div className="min-h-[340px]">
                <BrazilMap range={range} compact />
              </div>
            </div>
          </div>

          {/* SKU Table */}
          {tableDataEnabled ? (
            <SKUTable
              data={aggregatedSkuSummary}
              totalRevenue={sales.totalRevenue}
              stockRows={aggregatedStockRows}
              costMap={costMap}
            />
          ) : (
            <SKUTableSkeleton />
          )}
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}
