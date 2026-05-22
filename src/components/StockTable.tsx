import React, { useState, useMemo, memo } from "react";
import { Search, Unlink, ArrowUp, ArrowDown } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { format, addDays, parseISO } from "date-fns";
import { LineChart, Line, AreaChart, Area, XAxis, YAxis, ReferenceLine } from "recharts";
import { ptBR } from "date-fns/locale";
import { calculateStockAtDate } from "@/lib/sg-utils";
import { SG_COLORS, coverageStatusConfig, formatCurrency, type CoverageStatus } from "@/lib/sg-utils";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import type { GroupedStockItem, ParentStockRow, RepositionInfo, SkuCostData, SkuDeliveryEntry, UnifiedStockRow } from "@/lib/sg-types";
import type { HierarchyParent } from "@/hooks/useSkuHierarchy";
import type { SkuStatusMap } from "@/hooks/useSkuStatus";
import { InactivateSkuModal } from "./InactivateSkuModal";
import { cn } from "@/lib/utils";
import GlassCard from "@/components/GlassCard";
import { SGStatusBadge } from "@/components/sg/SGTableHeader";
import { PURCHASE_ORDER_STATUS_CONFIG } from "@/lib/purchase-order-status";

type SortColumn = "stock" | "fulfillment" | "sales90d" | "ruptura" | "repos";
type SortDirection = "asc" | "desc";
type SortState = { column: SortColumn; direction: SortDirection } | null;

function SortHeader({
  label,
  column,
  sort,
  onSort,
  align = "right",
}: {
  label: string;
  column: SortColumn;
  sort: SortState;
  onSort: (col: SortColumn) => void;
  align?: "right" | "center" | "left";
}) {
  const isActive = sort?.column === column;
  return (
    <th
      className={`text-${align} px-3.5 py-2.5 text-[8px] font-semibold uppercase tracking-[0.10em] whitespace-nowrap cursor-pointer select-none transition-colors hover:text-black/60 ${isActive ? "text-black/70" : "text-black/45"}`}
      onClick={() => onSort(column)}
    >
      <span className={`inline-flex items-center gap-0.5 ${align === "right" ? "justify-end" : align === "center" ? "justify-center" : ""}`}>
        {label}
        {isActive && (
          sort.direction === "asc"
            ? <ArrowUp className="h-2.5 w-2.5" />
            : <ArrowDown className="h-2.5 w-2.5" />
        )}
      </span>
    </th>
  );
}

/** Tailwind class mapping for coverage status badges */
const statusBadgeClasses: Record<CoverageStatus, string> = {
  RUPTURA:  "text-sg-danger bg-sg-danger-bg border border-sg-danger/20",
  CRITICO:  "text-sg-danger bg-sg-danger-bg border border-sg-danger/20",
  BAIXO:    "text-sg-warning bg-sg-warning-bg border border-sg-warning/20",
  OK:       "text-sg-info bg-sg-info-bg border border-sg-info/20",
  SAUDAVEL: "text-sg-success bg-sg-success-bg border border-sg-success/20",
};

interface StockTableProps {
  groupedData: GroupedStockItem[];
  skuStatusMap?: SkuStatusMap;
  onInactivate: (skus: { sku: string; productName: string }[], reason: string | null) => void;
  onReactivate: (skus: string[]) => void;
  isMutating?: boolean;
  hierarchyParents: HierarchyParent[];
  childToParentMap: Map<string, string>;
  onRemoveChild: (childSku: string) => void;
  onRemoveGroup: (parentSku: string) => void;
  isHierarchyMutating?: boolean;
  repositionMap?: Map<string, RepositionInfo>;
  costMap?: Map<string, SkuCostData>;
  deliveriesBySku?: Map<string, SkuDeliveryEntry[]>;
  demandProfile?: Map<string, Record<string, number>>;
}

// ── Stock Delivery Popover ─────────────────────────────────────

const StockDeliveryPopover = memo(function StockDeliveryPopover({
  blingStock,
  mlStock,
  totalStock,
  avgDailySales,
  coverageStatus,
  coverageDays,
  deliveries,
  demandProfileForSku,
}: {
  blingStock: number;
  mlStock: number;
  totalStock: number;
  avgDailySales: number;
  coverageStatus: CoverageStatus;
  coverageDays: number;
  deliveries: SkuDeliveryEntry[];
  demandProfileForSku?: Record<string, number>;
}) {
  const activeDeliveries = deliveries.filter(
    (d) => d.status === "em_producao" || d.status === "em_transito"
  );

  const chartData = useMemo(() => {
    if (activeDeliveries.length === 0 || avgDailySales <= 0) return null;

    const today = new Date();
    const lastDeliveryDays = activeDeliveries.reduce((max, d) => {
      const diff = Math.ceil(
        (parseISO(d.expectedAt).getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
      );
      return Math.max(max, diff);
    }, 0);
    const horizon = Math.max(90, lastDeliveryDays + 30);
    const step = 7;
    const poEntries = activeDeliveries.map((d) => ({
      expectedAt: d.expectedAt,
      qty: d.quantity,
    }));

    const points: { day: number; stock: number; label: string }[] = [];
    for (let d = 0; d <= horizon; d += step) {
      const targetDate = addDays(today, d);
      const projected = calculateStockAtDate(
        totalStock,
        demandProfileForSku ?? {},
        targetDate,
        poEntries,
        avgDailySales,
        today
      );
      points.push({
        day: d,
        stock: Math.round(projected),
        label: format(targetDate, "dd/MM"),
      });
    }
    return points;
  }, [totalStock, demandProfileForSku, activeDeliveries, avgDailySales]);

  const statusCfg = coverageStatusConfig[coverageStatus];

  return (
    <PopoverContent
      side="top"
      align="start"
      className="w-72 p-0 border bg-sg-surface border-sg-border"
    >
      {/* Stock summary */}
      <div className="px-3 py-2.5 border-b border-sg-border space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-black/45">
            Estoque Atual
          </span>
          <span
            className={`text-[10px] font-semibold rounded px-1.5 py-0.5 ${statusBadgeClasses[coverageStatus]}`}
          >
            {coverageStatus}
          </span>
        </div>
        <div className="flex gap-3 text-xs">
          <div>
            <span className="text-black/50">Bling: </span>
            <span className="font-semibold text-sg-text-primary">{blingStock}</span>
          </div>
          <div>
            <span className="text-black/50">ML Full.: </span>
            <span className="font-semibold text-sg-text-primary">{mlStock}</span>
          </div>
          <div>
            <span className="text-black/50">Total: </span>
            <span className="font-semibold text-sg-text-primary">{totalStock}</span>
          </div>
        </div>
        <p className="text-[10px] text-black/50">
          Cobertura: {coverageDays > 999 ? "999+" : coverageDays} dias
          {avgDailySales > 0 && (
            <span> · Venda média: {avgDailySales.toFixed(1)}/dia</span>
          )}
        </p>
      </div>

      {/* Deliveries list */}
      <div className="px-3 py-2.5 border-b border-sg-border">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-black/45 mb-2">
          Entregas Programadas
        </p>
        {deliveries.length === 0 ? (
          <p className="text-[11px] text-black/45 italic">Nenhuma entrega programada</p>
        ) : (
          <div className="space-y-1.5 max-h-32 overflow-y-auto">
            {deliveries.map((d, i) => (
              (() => {
                const statusCfg = PURCHASE_ORDER_STATUS_CONFIG[d.status];
                return (
                  <div
                    key={`${d.orderId}-${i}`}
                    className="flex items-center gap-2 text-[11px]"
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full flex-shrink-0"
                      style={{ backgroundColor: statusCfg.color }}
                    />
                    <span className="font-medium text-sg-text-primary truncate flex-1">
                      {d.orderName}
                    </span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap"
                      style={{ color: statusCfg.color, backgroundColor: statusCfg.bg }}
                    >
                      {statusCfg.label}
                    </span>
                    <span className="text-black/50 whitespace-nowrap">
                      {format(parseISO(d.expectedAt), "dd/MM")}
                    </span>
                    <span className="font-semibold text-sg-text-primary tabular-nums whitespace-nowrap">
                      {d.quantity} un.
                    </span>
                  </div>
                );
              })()
            ))}
          </div>
        )}
      </div>

      {/* Mini projection chart */}
      {chartData && (
        <div className="px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-black/45 mb-1.5">
            Projeção de Estoque
          </p>
          <AreaChart width={240} height={80} data={chartData} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="stockGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={statusCfg?.color ?? "#4ADE80"} stopOpacity={0.3} />
                <stop offset="100%" stopColor={statusCfg?.color ?? "#4ADE80"} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <XAxis
              dataKey="label"
              tick={{ fontSize: 8, fill: "rgba(255,255,255,0.25)" }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
            />
            <YAxis hide domain={["auto", "auto"]} />
            <ReferenceLine y={0} stroke="rgba(248,113,113,0.4)" strokeDasharray="3 3" />
            <Area
              type="monotone"
              dataKey="stock"
              stroke={statusCfg?.color ?? "#4ADE80"}
              strokeWidth={1.5}
              fill="url(#stockGrad)"
              dot={false}
            />
          </AreaChart>
        </div>
      )}
    </PopoverContent>
  );
});

// ── Monthly Sales Popover (Vendas 90d breakdown) ────────────────

function MonthlySalesPopover({
  total,
  breakdown,
}: {
  total: number;
  breakdown: { m0_30: number; m30_60: number; m60_90: number };
}) {
  const avgDaily = total / 90;
  const rows: { label: string; qty: number }[] = [
    { label: "Ultimos 30d",   qty: breakdown.m0_30 },
    { label: "30 a 60 dias",  qty: breakdown.m30_60 },
    { label: "60 a 90 dias",  qty: breakdown.m60_90 },
  ];
  return (
    <PopoverContent
      side="top"
      className="w-60 p-0 border bg-sg-surface border-sg-border"
    >
      <div className="px-3 py-2 border-b border-sg-border flex items-center justify-between">
        <p className="text-sg-xs font-semibold text-sg-text-primary">Vendas (ultimos 90d)</p>
        <p className="text-sg-xs font-semibold text-sg-text-primary tabular-nums">{total} un.</p>
      </div>
      <div className="px-3 py-2 space-y-1.5">
        {rows.map((r) => {
          const daily = r.qty / 30;
          return (
            <div key={r.label} className="flex items-center justify-between text-sg-xs">
              <span className="text-sg-text-secondary">{r.label}</span>
              <div className="flex items-center gap-3">
                <span className="font-medium text-sg-text-primary tabular-nums">{r.qty} un.</span>
                <span className="text-sg-text-tertiary tabular-nums">{daily.toFixed(1)}/dia</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="px-3 py-2 border-t border-sg-border flex items-center justify-between text-sg-xs">
        <span className="text-sg-text-tertiary">Media diaria</span>
        <span className="font-semibold text-sg-text-primary tabular-nums">{avgDaily.toFixed(1)}/dia</span>
      </div>
    </PopoverContent>
  );
}

// ── Deliveries List Popover (full list of pending POs for the SKU) ──

function DeliveriesListPopover({
  deliveries,
  headline,
  isAtRisk,
  extraLine,
}: {
  deliveries: SkuDeliveryEntry[];
  headline: string;
  isAtRisk: boolean;
  extraLine?: string;
}) {
  const sorted = useMemo(
    () => [...deliveries].sort((a, b) => a.expectedAt.localeCompare(b.expectedAt)),
    [deliveries],
  );
  return (
    <PopoverContent
      side="top"
      align="center"
      className="w-72 p-0 border bg-sg-surface border-sg-border"
    >
      <div className="px-3 py-2 border-b border-sg-border space-y-0.5">
        <p
          className={cn(
            "text-sg-xs font-semibold",
            isAtRisk ? "text-sg-danger" : "text-sg-success",
          )}
        >
          {headline}
        </p>
        {extraLine && <p className="text-[10px] text-black/50">{extraLine}</p>}
      </div>
      <div className="px-2 py-2 max-h-64 overflow-y-auto">
        {sorted.length === 0 ? (
          <p className="text-[11px] text-black/45 italic px-2 py-1">
            Nenhum pedido em andamento
          </p>
        ) : (
          <div className="space-y-1">
            {sorted.map((d, i) => {
              const statusCfg = PURCHASE_ORDER_STATUS_CONFIG[d.status];
              return (
                <div
                  key={`${d.orderId}-${i}`}
                  className="flex items-center gap-2 text-[11px] px-1.5 py-1 rounded hover:bg-white/5"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full flex-shrink-0"
                    style={{ backgroundColor: statusCfg.color }}
                  />
                  <span className="font-medium text-sg-text-primary truncate flex-1">
                    {d.orderName}
                  </span>
                  <span
                    className="rounded px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap"
                    style={{ color: statusCfg.color, backgroundColor: statusCfg.bg }}
                  >
                    {statusCfg.label}
                  </span>
                  <span className="text-black/50 whitespace-nowrap tabular-nums">
                    {format(parseISO(d.expectedAt), "dd/MM/yy")}
                  </span>
                  <span className="font-semibold text-sg-text-primary tabular-nums whitespace-nowrap">
                    {d.quantity} un.
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </PopoverContent>
  );
}

/**
 * Build the contextual subtitle shown on top of the deliveries popover.
 * - At risk: "Estoque acaba em DD/MM · Proximo pedido DD/MM"
 * - Safe:    "N pedidos · X un. no total" (summary of deliveries)
 */
function buildRepositionExtraLine(
  reposition: RepositionInfo,
  isAtRisk: boolean,
  deliveryCount: number,
): string | undefined {
  if (isAtRisk) {
    const parts: string[] = [];
    if (reposition.stockoutDate) {
      parts.push(`Estoque acaba em ${format(reposition.stockoutDate, "dd/MM/yy")}`);
    }
    if (reposition.nearestOrderDate) {
      parts.push(`Reposicao em ${format(parseISO(reposition.nearestOrderDate), "dd/MM/yy")}`);
    }
    return parts.length > 0 ? parts.join(" · ") : undefined;
  }
  if (deliveryCount === 0) return undefined;
  return `${deliveryCount} pedido${deliveryCount === 1 ? "" : "s"} · ${reposition.totalPendingQty} un. no total`;
}

function StockTable({
  groupedData,
  skuStatusMap,
  onInactivate,
  onReactivate,
  isMutating = false,
  hierarchyParents,
  childToParentMap,
  onRemoveChild,
  onRemoveGroup,
  isHierarchyMutating = false,
  repositionMap,
  costMap,
  deliveriesBySku,
  demandProfile,
}: StockTableProps) {
  const [search, setSearch] = useState("");
  const [selectedSkus, setSelectedSkus] = useState<Set<string>>(new Set());
  // When false (default): hide rows that are inactive OR have zero sales in last 90d.
  // When true: show everything (useful for reactivating SKUs or checking dormant ones).
  const [showHidden, setShowHidden] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalSkus, setModalSkus] = useState<{ sku: string; productName: string }[]>([]);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(new Set());
  // Default sort: highest sales first so the top of the list is where attention should go.
  const [sort, setSort] = useState<SortState>({ column: "sales90d", direction: "desc" });

  // An SKU is treated as "inativo" (hidden by default) when:
  //   1. Manually deactivated (is_active = false), OR
  //   2. Zero sales in the last 90 days, OR
  //   3. Low seller (<10 sales in 90d) with no stock -- effectively discontinued.
  const isDormant = (sales90d: number, totalStock: number): boolean =>
    sales90d === 0 || (sales90d < 10 && totalStock === 0);

  const shouldShow = (item: GroupedStockItem): boolean => {
    if (item.type === "parent") {
      if (!item.isActive) return false;
      if (isDormant(item.totalSales90d, item.totalStock)) return false;
      return true;
    }
    const row = item.row;
    if (!(skuStatusMap?.get(row.sku)?.is_active ?? false)) return false;
    if (isDormant(row.sales90d, row.totalStock)) return false;
    return true;
  };

  function handleSort(col: SortColumn) {
    setSort((prev) => {
      if (prev?.column === col) {
        return { column: col, direction: prev.direction === "asc" ? "desc" : "asc" };
      }
      // Default direction per column:
      //  - Repos: ascending so the biggest losses ("Perdemos X un.") surface first.
      //  - Others: descending so highest values are first.
      const defaultDir: SortDirection = col === "repos" ? "asc" : "desc";
      return { column: col, direction: defaultDir };
    });
  }

  function toggleExpand(parentSku: string) {
    setExpandedParents((prev) => {
      const next = new Set(prev);
      if (next.has(parentSku)) next.delete(parentSku);
      else next.add(parentSku);
      return next;
    });
  }

  const { displayRows, autoExpandedParents } = useMemo(() => {
    let items = groupedData;

    // Search filter
    if (search.trim()) {
      const q = search.toLowerCase();
      const autoExpand = new Set<string>();

      items = items.filter((item) => {
        if (item.type === "parent") {
          const parentMatches =
            item.parentSku.toLowerCase().includes(q) ||
            item.parentName.toLowerCase().includes(q);
          const childMatches = item.children.some(
            (c) => c.sku.toLowerCase().includes(q) || c.productName.toLowerCase().includes(q)
          );
          if (childMatches) autoExpand.add(item.parentSku);
          return parentMatches || childMatches;
        } else {
          return (
            item.row.sku.toLowerCase().includes(q) ||
            item.row.productName.toLowerCase().includes(q)
          );
        }
      });

      // Hide inactive + no-sales-90d rows unless toggle is on
      if (!showHidden) {
        items = items.filter(shouldShow);
      }

      return { displayRows: items, autoExpandedParents: autoExpand };
    }

    // No search -- just apply the hidden filter
    if (!showHidden) {
      items = items.filter(shouldShow);
    }

    return { displayRows: items, autoExpandedParents: new Set<string>() };
  // shouldShow is a local fn that reads skuStatusMap; safe to exclude as it's stable per render
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupedData, search, showHidden, skuStatusMap]);

  // Most urgent (smallest) coverageDelta across parent + children, or +Infinity
  // when no PO is linked. Drives the Repos column sort.
  const getReposDelta = (item: GroupedStockItem): number => {
    if (item.type === "parent") {
      let most = repositionMap?.get(item.parentSku)?.coverageDelta ?? Infinity;
      for (const child of item.children) {
        const d = repositionMap?.get(child.sku)?.coverageDelta;
        if (d !== undefined && d < most) most = d;
      }
      return most;
    }
    return repositionMap?.get(item.row.sku)?.coverageDelta ?? Infinity;
  };

  // Sort displayRows by selected column
  const sortedRows = useMemo(() => {
    if (!sort) return displayRows;

    function getSortValue(item: GroupedStockItem): number {
      if (item.type === "parent") {
        switch (sort!.column) {
          case "stock": return item.totalNsStock;
          case "fulfillment": return item.totalMlStock;
          case "sales90d": return item.totalSales90d;
          case "ruptura": return item.coverageDays;
          case "repos": return getReposDelta(item);
        }
      } else {
        switch (sort!.column) {
          case "stock": return item.row.blingStock;
          case "fulfillment": return item.row.mlStock;
          case "sales90d": return item.row.sales90d;
          case "ruptura": return item.row.coverageDays;
          case "repos": return getReposDelta(item);
        }
      }
    }

    return [...displayRows].sort((a, b) => {
      const va = getSortValue(a);
      const vb = getSortValue(b);
      // Keep rows without a reposition at the bottom regardless of direction,
      // so clicking "losing most" doesn't push those empty rows to the top.
      if (sort!.column === "repos") {
        const aHas = isFinite(va);
        const bHas = isFinite(vb);
        if (aHas !== bHas) return aHas ? -1 : 1;
      }
      return sort.direction === "asc" ? va - vb : vb - va;
    });
  // getReposDelta closes over repositionMap; including it covers all dynamic deps
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayRows, sort, repositionMap]);

  // Merge manual expanded with auto-expanded (from search)
  const effectiveExpanded = useMemo(
    () => new Set([...expandedParents, ...autoExpandedParents]),
    [expandedParents, autoExpandedParents]
  );

  function toggleSku(sku: string) {
    setSelectedSkus((prev) => {
      const next = new Set(prev);
      if (next.has(sku)) {
        next.delete(sku);
      } else {
        next.add(sku);
      }
      return next;
    });
  }

  function toggleParent(item: ParentStockRow) {
    setSelectedSkus((prev) => {
      const next = new Set(prev);
      const childSkus = item.children.map((c) => c.sku);
      const allSelected = childSkus.every((sku) => prev.has(sku));
      if (allSelected) {
        childSkus.forEach((sku) => next.delete(sku));
      } else {
        childSkus.forEach((sku) => next.add(sku));
      }
      return next;
    });
  }

  function clearSelection() {
    setSelectedSkus(new Set());
  }

  function handleBulkInactivate() {
    const allRows: UnifiedStockRow[] = [];
    for (const item of groupedData) {
      if (item.type === "parent") {
        allRows.push(...item.children);
      } else {
        allRows.push(item.row);
      }
    }
    const skuList = Array.from(selectedSkus).map((sku) => {
      const row = allRows.find((r) => r.sku === sku);
      return { sku, productName: row?.productName ?? sku };
    });
    setModalSkus(skuList);
    setModalOpen(true);
  }

  function handleBulkReactivate() {
    onReactivate(Array.from(selectedSkus));
    clearSelection();
  }

  function handleRowToggle(row: UnifiedStockRow, currentlyActive: boolean) {
    if (currentlyActive) {
      // Active -> Inactive: open modal for single SKU
      setModalSkus([{ sku: row.sku, productName: row.productName }]);
      setModalOpen(true);
    } else {
      // Inactive -> Active: direct reactivation, no modal
      onReactivate([row.sku]);
    }
  }

  function handleModalConfirm(reason: string | null) {
    onInactivate(modalSkus, reason);
    setModalOpen(false);
    clearSelection();
  }

  // -- Hierarchy selection analysis --
  const canDissolveGroup = useMemo(() => {
    for (const parent of hierarchyParents) {
      if (parent.children.length > 0 && parent.children.every((c) => selectedSkus.has(c))) {
        return parent.parentSku;
      }
    }
    return null;
  }, [selectedSkus, hierarchyParents]);

  function handleDissolveGroup() {
    if (canDissolveGroup) {
      onRemoveGroup(canDissolveGroup);
      clearSelection();
    }
  }

  return (
    <>
      <GlassCard variant="solid" className="overflow-hidden">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 sm:px-5 py-4 border-b border-sg-border">
          <h3 className="text-sg-sm font-semibold shrink-0 text-sg-text-primary">
            Estoque Unificado
          </h3>

          <div className="hidden sm:block flex-1" />

          <div className="flex items-center gap-3">
            {/* Search */}
            <div className="flex items-center gap-2 rounded-lg px-3 py-1.5 min-h-[44px] border border-sg-border bg-white/5 flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-sg-text-tertiary shrink-0" />
              <input
                type="text"
                placeholder="Buscar SKU..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="bg-transparent outline-none text-sg-xs w-full sm:w-40 text-sg-text-secondary placeholder:text-sg-text-tertiary"
              />
            </div>

            {/* Inativos toggle -- reveals manually inactivated SKUs, zero-sales SKUs,
                and low sellers (<10 vendas 90d) with no stock. */}
            <label className="flex items-center gap-2 shrink-0 min-h-[44px] cursor-pointer">
              <Switch
                checked={showHidden}
                onCheckedChange={setShowHidden}
                className="data-[state=checked]:bg-[#C8A960]"
              />
              <span className="text-sg-xs text-sg-text-secondary whitespace-nowrap">
                Inativos
              </span>
            </label>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-sg-xs">
            <thead>
              <tr style={{ background: 'rgba(20,20,20,0.04)', borderBottom: '1px solid rgba(20,20,20,0.10)' }}>
                <th className="w-12 min-w-[48px] px-1 py-2.5 sticky left-0 z-[2]" style={{ background: 'rgba(248,247,244,0.96)' }} />
                <th className="text-left px-3.5 py-2.5 text-[8px] font-semibold text-black/55 uppercase tracking-[0.10em] sticky left-[48px] z-[2] min-w-[140px] border-r border-black/10 whitespace-nowrap" style={{ background: 'rgba(248,247,244,0.96)' }}>
                  SKU
                </th>
                <th className="text-left px-3.5 py-2.5 text-[8px] font-semibold text-black/55 uppercase tracking-[0.10em] whitespace-nowrap">Produto</th>
                <SortHeader label="Estoque" column="stock" sort={sort} onSort={handleSort} />
                <SortHeader label="Fulfillm." column="fulfillment" sort={sort} onSort={handleSort} />
                <SortHeader label="Vendas 90d" column="sales90d" sort={sort} onSort={handleSort} />
                <SortHeader label="Ruptura" column="ruptura" sort={sort} onSort={handleSort} />
                <th className="text-center px-3.5 py-2.5 text-[8px] font-semibold text-black/55 uppercase tracking-[0.10em] whitespace-nowrap">Cobertura</th>
                <SortHeader label="Repos." column="repos" sort={sort} onSort={handleSort} align="center" />
                <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-black/55 uppercase tracking-[0.10em] whitespace-nowrap">Custo Med.</th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((item, i) => {
                if (item.type === "parent") {
                  const isExpanded = effectiveExpanded.has(item.parentSku);
                  const childSkus = item.children.map((c) => c.sku);
                  const selectedCount = childSkus.filter((sku) => selectedSkus.has(sku)).length;
                  const allSelected = selectedCount === childSkus.length && childSkus.length > 0;
                  const someSelected = selectedCount > 0 && selectedCount < childSkus.length;

                  return (
                    // Parent row
                    <tr
                      key={item.parentSku}
                      className="bg-sg-surface-header border-b border-sg-border-subtle"
                    >
                      {/* Checkbox -- with indeterminate state */}
                      <td className="w-12 min-w-[48px] px-1 py-1 text-center sticky left-0 z-[1] bg-sg-surface-header">
                        <div className="min-h-[44px] min-w-[44px] flex items-center justify-center">
                          <Checkbox
                            checked={allSelected ? true : someSelected ? "indeterminate" : false}
                            onCheckedChange={() => toggleParent(item)}
                            className="border-black/30 data-[state=checked]:bg-[#C8A960] data-[state=checked]:border-[#C8A960]"
                          />
                        </div>
                      </td>

                      {/* SKU cell */}
                      <td className="px-5 py-3 font-medium text-sg-text-primary sticky left-[48px] z-[1] bg-sg-surface-header min-w-[140px] border-r border-black/10">
                        {item.parentSku}
                      </td>

                      {/* Produto */}
                      <td className="px-3 py-3 truncate max-w-[160px] text-sg-text-secondary">
                        {item.parentName}
                      </td>

                      {/* Estoque */}
                      <td className="text-right px-3 py-3 text-sg-text-primary tabular-nums">
                        {(() => {
                          // Aggregate deliveries for parent + all children
                          const allDeliveries: SkuDeliveryEntry[] = [
                            ...(deliveriesBySku?.get(item.parentSku) ?? []),
                            ...item.children.flatMap((c) => deliveriesBySku?.get(c.sku) ?? []),
                          ].sort((a, b) => a.expectedAt.localeCompare(b.expectedAt));
                          const hasPopover = allDeliveries.length > 0 || item.totalNsStock > 0 || item.totalMlStock > 0;
                          if (!hasPopover) return item.totalNsStock;
                          return (
                            <Popover>
                              <PopoverTrigger asChild>
                                <span className="cursor-default underline decoration-dotted underline-offset-2 decoration-white/20">
                                  {item.totalNsStock}
                                </span>
                              </PopoverTrigger>
                              <StockDeliveryPopover
                                blingStock={item.totalNsStock}
                                mlStock={item.totalMlStock}
                                totalStock={item.totalStock}
                                avgDailySales={item.avgDailySales}
                                coverageStatus={item.coverageStatus}
                                coverageDays={item.coverageDays}
                                deliveries={allDeliveries}
                                demandProfileForSku={demandProfile?.get(item.parentSku)}
                              />
                            </Popover>
                          );
                        })()}
                      </td>

                      {/* Fulfillment */}
                      <td className="text-right px-3 py-3 text-sg-text-primary tabular-nums">
                        {item.totalMlStock}
                      </td>

                      {/* Vendas 90d with monthly breakdown popover */}
                      <td className="text-right px-3 py-3 text-sg-text-primary tabular-nums">
                        {item.totalSales90d > 0 ? (
                          <Popover>
                            <PopoverTrigger asChild>
                              <span className="cursor-default underline decoration-dotted underline-offset-2 decoration-white/20">
                                {item.totalSales90d}
                              </span>
                            </PopoverTrigger>
                            <MonthlySalesPopover total={item.totalSales90d} breakdown={item.monthlySales90d} />
                          </Popover>
                        ) : item.totalSales90d}
                      </td>

                      {/* Ruptura em (M2 -- calendar date coverage) */}
                      <td className="text-right px-3 py-3 text-sg-text-secondary tabular-nums">
                        {item.coverageDays > 900
                          ? "\u221E"
                          : item.coverageUntilDate
                            ? format(item.coverageUntilDate, "MMM/yy", { locale: ptBR })
                            : `${item.coverageDays}d`}
                      </td>

                      {/* Cobertura Status badge */}
                      <td className="text-center px-3 py-3">
                        <SGStatusBadge status={item.coverageStatus} />
                      </td>

                      {/* Reposicao -- aggregate parent + children deliveries */}
                      <td className="text-center px-3 py-3">
                        {(() => {
                          // Pick the "most urgent" reposition info (smallest coverageDelta)
                          // across parent + children to decide the badge text.
                          let mostUrgent: RepositionInfo | null = repositionMap?.get(item.parentSku) ?? null;
                          for (const child of item.children) {
                            const reposition = repositionMap?.get(child.sku);
                            if (!reposition) continue;
                            if (mostUrgent === null || reposition.coverageDelta < mostUrgent.coverageDelta) {
                              mostUrgent = reposition;
                            }
                          }
                          if (!mostUrgent) return <span className="text-sg-text-tertiary">&mdash;</span>;

                          const isAtRisk = mostUrgent.coverageDelta < 0;
                          const unitsLost = Math.abs(mostUrgent.coverageDelta);
                          const badgeText = isAtRisk
                            ? `Perdemos ${unitsLost} un.`
                            : `Sobram ${mostUrgent.coverageDelta} un.`;

                          // Aggregate every delivery attached to parent + children.
                          const allDeliveries: SkuDeliveryEntry[] = [
                            ...(deliveriesBySku?.get(item.parentSku) ?? []),
                            ...item.children.flatMap((c) => deliveriesBySku?.get(c.sku) ?? []),
                          ];

                          const extra = buildRepositionExtraLine(mostUrgent, isAtRisk, allDeliveries.length);

                          return (
                            <Popover>
                              <PopoverTrigger asChild>
                                <span
                                  className={cn(
                                    "text-sg-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap cursor-pointer",
                                    isAtRisk
                                      ? "bg-sg-danger-bg text-sg-danger"
                                      : "bg-sg-success-bg text-sg-success"
                                  )}
                                >
                                  {badgeText}
                                </span>
                              </PopoverTrigger>
                              <DeliveriesListPopover
                                deliveries={allDeliveries}
                                headline={badgeText}
                                isAtRisk={isAtRisk}
                                extraLine={extra}
                              />
                            </Popover>
                          );
                        })()}
                      </td>

                      {/* Custo Medio -- parent own cost takes priority; fallback to child aggregation */}
                      <td className="text-right px-3 py-3">
                        {(() => {
                          // First try the parent's own SKU (purchase orders are usually on the parent)
                          const parentCost = costMap?.get(item.parentSku);
                          if (parentCost) {
                            return (
                              <Popover>
                                <PopoverTrigger asChild>
                                  <span className="text-sg-text-primary tabular-nums">
                                    {formatCurrency(parentCost.weightedAvgCost)}
                                  </span>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-2 text-sm">
                                  Baseado em {parentCost.orderCount} pedido{parentCost.orderCount !== 1 ? "s" : ""} confirmado{parentCost.orderCount !== 1 ? "s" : ""}
                                </PopoverContent>
                              </Popover>
                            );
                          }

                          // Fallback: aggregate from children's own costs
                          const childCosts = item.children
                            .map((c) => costMap?.get(c.sku))
                            .filter((c): c is SkuCostData => c !== undefined);
                          if (childCosts.length === 0)
                            return <span className="text-sg-text-tertiary">&mdash;</span>;

                          const aggQty = childCosts.reduce((s, c) => s + c.totalQty, 0);
                          const aggCost = childCosts.reduce((s, c) => s + c.totalCost, 0);
                          const aggAvg = aggQty > 0 ? aggCost / aggQty : 0;

                          return (
                            <Popover>
                              <PopoverTrigger asChild>
                                <span className="text-sg-text-primary tabular-nums">
                                  {formatCurrency(aggAvg)}
                                </span>
                              </PopoverTrigger>
                              <PopoverContent className="w-auto p-2 text-sm">
                                Agregado de {childCosts.length} SKU{childCosts.length !== 1 ? "s" : ""} filho{childCosts.length !== 1 ? "s" : ""}
                              </PopoverContent>
                            </Popover>
                          );
                        })()}
                      </td>

                    </tr>
                  );
                }

                // Individual row -- render exactly as before
                const row = item.row;
                const isActive = skuStatusMap?.get(row.sku)?.is_active ?? false;
                const isSelected = selectedSkus.has(row.sku);

                return (
                  <tr
                    key={row.sku}
                    className={cn(
                      "transition-colors hover:bg-sg-hover-bg border-b border-sg-border-subtle",
                      i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"
                    )}
                  >
                    {/* Checkbox */}
                    <td className={cn(
                      "w-12 min-w-[48px] px-1 py-1 text-center sticky left-0 z-[1]",
                      i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"
                    )}>
                      <div className="min-h-[44px] min-w-[44px] flex items-center justify-center">
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => toggleSku(row.sku)}
                          className="border-black/30 data-[state=checked]:bg-[#C8A960] data-[state=checked]:border-[#C8A960]"
                        />
                      </div>
                    </td>

                    <td className={cn(
                      "px-5 py-3 font-medium text-sg-text-primary sticky left-[48px] z-[1] min-w-[140px] border-r border-black/10",
                      i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"
                    )}>
                      {row.sku}
                    </td>
                    <td className="px-3 py-3 truncate max-w-[160px] text-sg-text-secondary">
                      {row.productName}
                    </td>

                    <td className="text-right px-3 py-3 text-sg-text-primary tabular-nums">
                      {(() => {
                        const skuDeliveries = deliveriesBySku?.get(row.sku) ?? [];
                        const hasPopover = skuDeliveries.length > 0 || row.blingStock > 0 || row.mlStock > 0;
                        if (!hasPopover) return row.blingStock;
                        return (
                          <Popover>
                            <PopoverTrigger asChild>
                              <span className="cursor-default underline decoration-dotted underline-offset-2 decoration-white/20">
                                {row.blingStock}
                              </span>
                            </PopoverTrigger>
                            <StockDeliveryPopover
                              blingStock={row.blingStock}
                              mlStock={row.mlStock}
                              totalStock={row.totalStock}
                              avgDailySales={row.avgDailySales}
                              coverageStatus={row.coverageStatus}
                              coverageDays={row.coverageDays}
                              deliveries={skuDeliveries}
                              demandProfileForSku={demandProfile?.get(row.sku)}
                            />
                          </Popover>
                        );
                      })()}
                    </td>
                    <td className="text-right px-3 py-3 text-sg-text-primary tabular-nums">
                      {row.mlStock}
                    </td>
                    <td className="text-right px-3 py-3 text-sg-text-primary tabular-nums">
                      {row.sales90d > 0 ? (
                        <Popover>
                          <PopoverTrigger asChild>
                            <span className="cursor-default underline decoration-dotted underline-offset-2 decoration-white/20">
                              {row.sales90d}
                            </span>
                          </PopoverTrigger>
                          <MonthlySalesPopover total={row.sales90d} breakdown={row.monthlySales90d} />
                        </Popover>
                      ) : row.sales90d}
                    </td>
                    {/* Ruptura em (M2 -- calendar date coverage) */}
                    <td className="text-right px-3 py-3 text-sg-text-secondary tabular-nums">
                      {row.coverageDays > 900
                        ? "\u221E"
                        : row.coverageUntilDate
                          ? format(row.coverageUntilDate, "MMM/yy", { locale: ptBR })
                          : `${row.coverageDays}d`}
                    </td>

                    {/* Coverage Status badge */}
                    <td className="text-center px-3 py-3">
                      <SGStatusBadge status={row.coverageStatus} />
                    </td>

                    {/* Reposicao column */}
                    <td className="text-center px-3 py-3">
                      {(() => {
                        const reposition = repositionMap?.get(row.sku);
                        if (!reposition) return <span className="text-sg-text-tertiary">&mdash;</span>;

                        const isAtRisk = reposition.coverageDelta < 0;
                        const unitsLost = Math.abs(reposition.coverageDelta);
                        const badgeText = isAtRisk
                          ? `Perdemos ${unitsLost} un.`
                          : `Sobram ${reposition.coverageDelta} un.`;

                        const allDeliveries = deliveriesBySku?.get(row.sku) ?? [];
                        const extra = buildRepositionExtraLine(reposition, isAtRisk, allDeliveries.length);

                        return (
                          <Popover>
                            <PopoverTrigger asChild>
                              <span
                                className={cn(
                                  "text-sg-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap cursor-pointer",
                                  isAtRisk
                                    ? "bg-sg-danger-bg text-sg-danger"
                                    : "bg-sg-success-bg text-sg-success"
                                )}
                              >
                                {badgeText}
                              </span>
                            </PopoverTrigger>
                            <DeliveriesListPopover
                              deliveries={allDeliveries}
                              headline={badgeText}
                              isAtRisk={isAtRisk}
                              extraLine={extra}
                            />
                          </Popover>
                        );
                      })()}
                    </td>

                    {/* Custo Medio column */}
                    <td className="text-right px-3 py-3">
                      {(() => {
                        const cost = costMap?.get(row.sku);
                        if (!cost) return <span className="text-sg-text-tertiary">&mdash;</span>;

                        return (
                          <Popover>
                            <PopoverTrigger asChild>
                              <div className="flex items-center gap-2 justify-end">
                                <span className="text-sg-text-primary tabular-nums">
                                  {formatCurrency(cost.weightedAvgCost)}
                                </span>
                                {cost.sparklinePoints.length > 1 &&
                                  cost.sparklinePoints.some(
                                    (p) => p.value !== cost.sparklinePoints[0].value,
                                  ) && (
                                  <LineChart width={48} height={20} data={cost.sparklinePoints}>
                                    <Line
                                      type="monotone"
                                      dataKey="value"
                                      stroke={SG_COLORS.warning}
                                      strokeWidth={1.5}
                                      dot={false}
                                      isAnimationActive={false}
                                    />
                                  </LineChart>
                                )}
                              </div>
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-2 text-sm">
                              Baseado em {cost.orderCount} pedido{cost.orderCount !== 1 ? "s" : ""} confirmado{cost.orderCount !== 1 ? "s" : ""}
                            </PopoverContent>
                          </Popover>
                        );
                      })()}
                    </td>

                  </tr>
                );
              })}

              {sortedRows.length === 0 && (
                <tr>
                  <td
                    colSpan={10}
                    className="text-center py-8 text-sg-text-tertiary"
                  >
                    Nenhum item encontrado
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </GlassCard>

      {/* Floating action bar */}
      <AnimatePresence>
        {selectedSkus.size > 0 && (
          <motion.div
            key="floating-action-bar"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.12, ease: [0.25, 0.1, 0.25, 1] }}
            className="fixed bottom-20 lg:bottom-6 left-1/2 z-40 -translate-x-1/2"
          >
            <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 rounded-2xl border border-sg-border shadow-2xl px-4 sm:px-5 py-3 bg-sg-surface-header max-w-[calc(100vw-2rem)]">
              <span className="text-sg-xs text-sg-text-secondary">
                {selectedSkus.size} selecionado{selectedSkus.size !== 1 ? "s" : ""}
              </span>
              <span className="text-sg-border-subtle">&mdash;</span>

              {canDissolveGroup && (
                <button
                  onClick={handleDissolveGroup}
                  disabled={isHierarchyMutating}
                  className="flex items-center gap-1.5 rounded-lg px-4 py-2.5 min-h-[44px] text-sg-xs font-medium transition-colors hover:brightness-125 disabled:opacity-50 bg-orange-400/20 text-orange-400"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  Desfazer Agrupamento
                </button>
              )}

              {/* Status buttons */}
              <button
                onClick={handleBulkInactivate}
                disabled={isMutating}
                className="rounded-lg px-4 py-2.5 min-h-[44px] text-sg-xs font-medium transition-colors hover:bg-red-500/30 disabled:opacity-50 bg-red-500/20 text-red-400"
              >
                Inativar
              </button>
              <button
                onClick={handleBulkReactivate}
                disabled={isMutating}
                className="rounded-lg px-4 py-2.5 min-h-[44px] text-sg-xs font-medium transition-colors hover:bg-emerald-500/30 disabled:opacity-50 bg-emerald-500/20 text-emerald-400"
              >
                Reativar
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Inactivation modal */}
      <InactivateSkuModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        skus={modalSkus}
        onConfirm={handleModalConfirm}
        isLoading={isMutating}
      />
    </>
  );
}

// -- Error Boundary --

interface ErrorBoundaryState { hasError: boolean }

class StockTableErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <GlassCard variant="solid" className="p-8 flex flex-col items-center gap-3 text-center">
          <p className="text-sg-sm text-sg-text-secondary">
            Erro ao renderizar a tabela de estoque.
          </p>
          <button
            onClick={() => this.setState({ hasError: false })}
            className="px-4 py-1.5 rounded-lg text-sg-xs font-medium bg-sg-active-bg text-sg-text-primary"
          >
            Tentar novamente
          </button>
        </GlassCard>
      );
    }
    return this.props.children;
  }
}

const MemoStockTable = memo(StockTable);

export default function StockTableWithBoundary(props: Parameters<typeof StockTable>[0]) {
  return (
    <StockTableErrorBoundary>
      <MemoStockTable {...props} />
    </StockTableErrorBoundary>
  );
}

export function StockTableSkeleton() {
  return (
    <GlassCard variant="solid" className="overflow-hidden">
      <div className="flex items-center justify-between px-5 py-4 border-b border-sg-border gap-3">
        <Skeleton className="h-4 w-32 rounded bg-white/[0.08]" />
        <div className="flex-1" />
        <Skeleton className="h-7 w-44 rounded-lg bg-white/[0.08]" />
        <Skeleton className="h-7 w-32 rounded-lg bg-white/[0.08]" />
      </div>
      <div className="p-2 space-y-1">
        {[...Array(8)].map((_, i) => (
          <Skeleton key={i} className="h-10 w-full rounded bg-white/[0.08]" />
        ))}
      </div>
    </GlassCard>
  );
}
