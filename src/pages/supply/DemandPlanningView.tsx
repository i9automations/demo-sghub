import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { ChevronRight, ChevronDown } from "lucide-react";
import { useDemandPlanning, type DemandSkuRow, type MonthlyHistoricalBucket } from "@/hooks/useDemandPlanning";
import {
  useDemandTargets,
  useUpsertDemandTargetsBatch,
  useDemandOverrides,
  useUpsertDemandOverride,
  useDemandSnapshots,
  useSaveDemandSnapshot,
  useDeleteDemandSnapshot,
  type DemandSnapshotRow,
  type DemandSnapshotSkuRow,
} from "@/hooks/useDemandTargets";
import { SUBCATEGORIA_TO_CATEGORIA, ALL_SUBCATEGORIAS } from "@/hooks/useSkuCategories";
import { useSkuStatus, useUpsertSkuStatus } from "@/hooks/useSkuStatus";
import { usePurchaseOrders } from "@/hooks/usePurchaseOrders";
import { useSkuKits } from "@/hooks/useSkuKits";
import { useSkuCostWithKits } from "@/hooks/useSkuCost";
import { formatCurrency, formatNumber } from "@/lib/sg-utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";

// ── Helpers ───────────────────────────────────────────────────

function generateMonthOptions(): { value: string; label: string }[] {
  const opts: { value: string; label: string }[] = [];
  const now = new Date();
  for (let i = 0; i < 24; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const value = format(d, "yyyy-MM");
    const label = format(d, "MMM yyyy", { locale: ptBR });
    opts.push({ value, label: label.charAt(0).toUpperCase() + label.slice(1) });
  }
  return opts;
}

function generatePastMonthOptions(): { value: string; label: string }[] {
  const opts: { value: string; label: string }[] = [];
  const now = new Date();
  // Past 36 months (current month included) — covers comparativo windows
  // longer than a year. Ordered newest first so the most-used items are at top.
  for (let i = 0; i < 36; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = format(d, "yyyy-MM");
    const label = format(d, "MMM yyyy", { locale: ptBR });
    opts.push({ value, label: label.charAt(0).toUpperCase() + label.slice(1) });
  }
  return opts;
}

function shortMonth(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(y, m - 1, 1);
  return format(d, "MMM", { locale: ptBR }).slice(0, 3);
}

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

function parseCurrencyInput(value: string): number {
  return Number(value.replace(/[^\d]/g, "")) || 0;
}

function parsePercentInput(value: string): number {
  const n = Number(value.replace(/[^\d.,]/g, "").replace(",", "."));
  if (isNaN(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

function formatComparativeLabel(startMonthKey: string, endMonthKey: string): string {
  const [sy, sm] = startMonthKey.split("-").map(Number);
  const [ey, em] = endMonthKey.split("-").map(Number);
  const s = format(new Date(sy, sm - 1, 1), "MMM/yy", { locale: ptBR });
  const e = format(new Date(ey, em - 1, 1), "MMM/yy", { locale: ptBR });
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  return `${cap(s)} a ${cap(e)}`;
}

// Build category → subcategory structure once. Excludes "OFERTA OCULTA" by
// design? No -- keep everything consistent with SUBCATEGORIA_TO_CATEGORIA.
const CATEGORIAS = (() => {
  const grouped = new Map<string, string[]>();
  for (const sub of ALL_SUBCATEGORIAS) {
    const cat = SUBCATEGORIA_TO_CATEGORIA[sub];
    const arr = grouped.get(cat) ?? [];
    arr.push(sub);
    grouped.set(cat, arr);
  }
  return Array.from(grouped.entries()).map(([cat, subs]) => ({ cat, subs }));
})();

const ALL_CATEGORIES = CATEGORIAS.map((c) => c.cat);

// Tolerance for "shares sum to 100%" validation.
const SHARE_EPSILON = 0.5;

// ── Distribution computation ──────────────────────────────────

interface DistributionInput {
  globalMeta: number;
  categoryShareOverrides: Map<string, number>;       // categoria → %
  subcatShareOverrides: Map<string, number>;         // subcategoria → % within categoria
  historicalRevenueByCategoria: Map<string, number>;
  historicalRevenueBySubcategoria: Map<string, number>;
}

interface DistributionRowCat {
  categoria: string;
  historicalRevenue: number;
  sharePct: number;          // % of global meta (editable)
  target: number;            // R$
  isOverridden: boolean;
}

interface DistributionRowSubcat {
  subcategoria: string;
  categoria: string;
  historicalRevenue: number;
  shareWithinCatPct: number; // % within its categoria (editable)
  target: number;            // R$
  volume: number;
  isOverridden: boolean;
}

interface Distribution {
  categories: DistributionRowCat[];
  subcats: DistributionRowSubcat[];
  targetsBySubcat: Map<string, number>;
  isValid: boolean;
  validationErrors: string[];
}

function computeDistribution(
  input: DistributionInput,
  ticketMedioMap: Map<string, number>,
): Distribution {
  const {
    globalMeta,
    categoryShareOverrides,
    subcatShareOverrides,
    historicalRevenueByCategoria,
    historicalRevenueBySubcategoria,
  } = input;

  const histTotal = Array.from(historicalRevenueByCategoria.values()).reduce((s, v) => s + v, 0);

  // Per-categoria share %
  const categories: DistributionRowCat[] = ALL_CATEGORIES.map((cat) => {
    const histRev = historicalRevenueByCategoria.get(cat) ?? 0;
    const override = categoryShareOverrides.get(cat);
    const historicalSharePct = histTotal > 0 ? (histRev / histTotal) * 100 : 0;
    const sharePct = override ?? historicalSharePct;
    const target = (globalMeta * sharePct) / 100;
    return {
      categoria: cat,
      historicalRevenue: histRev,
      sharePct,
      target,
      isOverridden: override !== undefined,
    };
  });

  // Per-subcategoria share (% within categoria)
  const subcats: DistributionRowSubcat[] = [];
  const targetsBySubcat = new Map<string, number>();

  for (const { cat, subs } of CATEGORIAS) {
    const catRow = categories.find((c) => c.categoria === cat)!;
    const catHist = catRow.historicalRevenue;

    for (const subcat of subs) {
      const histRev = historicalRevenueBySubcategoria.get(subcat) ?? 0;
      const override = subcatShareOverrides.get(subcat);
      const historicalWithinPct = catHist > 0 ? (histRev / catHist) * 100 : 0;
      const shareWithinCatPct = override ?? historicalWithinPct;
      const target = (catRow.target * shareWithinCatPct) / 100;
      const tm = ticketMedioMap.get(subcat) ?? 0;
      const volume = tm > 0 ? Math.ceil(target / tm) : 0;
      subcats.push({
        subcategoria: subcat,
        categoria: cat,
        historicalRevenue: histRev,
        shareWithinCatPct,
        target,
        volume,
        isOverridden: override !== undefined,
      });
      targetsBySubcat.set(subcat, target);
    }
  }

  // Validation
  const validationErrors: string[] = [];
  const sumCat = categories.reduce((s, c) => s + c.sharePct, 0);
  if (Math.abs(sumCat - 100) > SHARE_EPSILON && globalMeta > 0) {
    validationErrors.push(
      `Soma dos % por categoria: ${sumCat.toFixed(1)}% (deve ser 100%)`,
    );
  }
  // Per-categoria: sum of subcat shares must be 100% when any subcat is overridden or any historical-within-cat is nonzero.
  for (const { cat, subs } of CATEGORIAS) {
    const sum = subs.reduce((s, sub) => {
      const row = subcats.find((r) => r.subcategoria === sub)!;
      return s + row.shareWithinCatPct;
    }, 0);
    const anyHistorical = subs.some((sub) => (historicalRevenueBySubcategoria.get(sub) ?? 0) > 0);
    if (anyHistorical && Math.abs(sum - 100) > SHARE_EPSILON && globalMeta > 0) {
      validationErrors.push(
        `${cat}: soma interna ${sum.toFixed(1)}% (deve ser 100%)`,
      );
    }
  }
  if (globalMeta <= 0) {
    validationErrors.push("Informe uma meta de faturamento maior que zero");
  }

  return {
    categories,
    subcats,
    targetsBySubcat,
    isValid: validationErrors.length === 0,
    validationErrors,
  };
}

// ── Inline editable cell (used in SKU table) ──────────────────

function EditableCell({
  value,
  onCommit,
  isOverridden,
}: {
  value: number;
  onCommit: (v: number) => void;
  isOverridden: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  if (!editing) {
    return (
      <button
        className="w-full text-right tabular-nums px-1 py-0.5 rounded hover:bg-black/[0.04] transition-colors"
        style={{ color: isOverridden ? "#fbbf24" : "rgba(20,20,20,0.85)" }}
        onClick={() => {
          setDraft(String(value));
          setEditing(true);
        }}
      >
        {formatNumber(value)}
      </button>
    );
  }

  return (
    <input
      ref={inputRef}
      type="text"
      className="w-full text-right bg-black/[0.08] border border-black/20 rounded px-1 py-0.5 text-black text-xs tabular-nums outline-none focus:border-[#C8A960]"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const n = parseInt(draft, 10);
        if (!isNaN(n) && n >= 0 && n !== value) onCommit(n);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setEditing(false);
      }}
    />
  );
}

// ── Currency input (for the global meta card) ─────────────────

function RevenueInput({
  value,
  onChange,
  large,
}: {
  value: number;
  onChange: (v: number) => void;
  large?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");

  return (
    <input
      type="text"
      className={`bg-black/[0.04] border border-black/10 rounded-md tabular-nums outline-none focus:border-[#C8A960] transition-colors text-black ${
        large ? "px-4 py-2.5 text-xl font-bold w-full max-w-[320px]" : "px-2 py-1.5 text-sm w-full"
      }`}
      value={focused ? draft : (value > 0 ? formatCurrency(value) : "")}
      placeholder="R$ 0"
      onFocus={() => {
        setDraft(value > 0 ? String(value) : "");
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        const n = parseCurrencyInput(draft);
        if (n !== value) onChange(n);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

// ── Percent input (for distribution table) ────────────────────

function PercentInput({
  value,
  onCommit,
  disabled,
  isOverridden,
}: {
  value: number;
  onCommit: (v: number) => void;
  disabled?: boolean;
  isOverridden?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");

  return (
    <input
      type="text"
      disabled={disabled}
      className={`w-[72px] text-right bg-black/[0.04] border rounded px-2 py-1 text-sg-xs tabular-nums outline-none focus:border-[#C8A960] transition-colors disabled:opacity-40 ${
        isOverridden ? "border-[#C8A960]/50 text-[#C8A960]" : "border-black/10 text-black/85"
      }`}
      value={focused ? draft : `${value.toFixed(1)}%`}
      onFocus={() => {
        setDraft(value.toFixed(1));
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        const n = parsePercentInput(draft);
        if (Math.abs(n - value) > 0.05) onCommit(n);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

// ── CMV cell + tooltip ────────────────────────────────────────

function CmvCell({
  sku: _sku,
  summary,
  avgDaily,
  unitCost,
  monthlyBuckets,
  lookbackMonthKeys,
  lookbackDays,
}: {
  sku: string;
  summary: { cmv: number; revenue: number; pct: number };
  avgDaily: number;
  unitCost: number;
  monthlyBuckets?: Record<string, MonthlyHistoricalBucket>;
  lookbackMonthKeys: string[];
  lookbackDays: number;
}) {
  if (summary.pct <= 0) return <span className="text-black/30">&mdash;</span>;

  // Today's date — current month is partial, so we divide by elapsed days
  // (not total days in month) so the daily avg isn't artificially deflated.
  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  // One row per month in the lookback window.
  const monthRows = lookbackMonthKeys.map((mk) => {
    const bucket = monthlyBuckets?.[mk] ?? { qty: 0, revenue: 0 };
    const monthlyCmv = unitCost * bucket.qty;
    const cmvPct = bucket.revenue > 0 ? (monthlyCmv / bucket.revenue) * 100 : 0;
    const [y, m] = mk.split("-").map(Number);
    const totalDaysInMonth = new Date(y, m, 0).getDate();
    const elapsed = mk === currentMonthKey ? now.getDate() : totalDaysInMonth;
    const daily = bucket.qty / elapsed;
    const label = format(new Date(y, m - 1, 1), "MMM/yy", { locale: ptBR });
    return { mk, label, qty: bucket.qty, revenue: bucket.revenue, monthlyCmv, cmvPct, daily };
  });

  const pctColor = (p: number) => (p <= 0 ? "rgba(20,20,20,0.30)" : "rgba(200,169,96,0.85)");

  return (
    <Popover>
      <PopoverTrigger asChild>
        <span className="cursor-default text-black/78 underline decoration-dotted underline-offset-2 decoration-black/30">
          {summary.pct.toFixed(1).replace(".", ",")}%
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="left"
        align="start"
        className="w-[300px] p-0 border bg-sg-surface border-sg-border text-[11px]"
      >
        <div className="px-3 py-2 border-b border-white/5">
          <p className="text-[10px] uppercase tracking-[0.12em] text-black/50">
            CMV% ultimos {lookbackDays} dias
          </p>
          <div className="flex items-baseline justify-between gap-3 mt-1">
            <span className="text-sm font-semibold tabular-nums" style={{ color: pctColor(summary.pct) }}>
              {summary.pct.toFixed(1).replace(".", ",")}%
            </span>
            <span className="text-[10px] text-black/55 tabular-nums">
              {formatCurrency(summary.cmv)} de CMV / {formatCurrency(summary.revenue)}
            </span>
          </div>
          <p className="text-[10px] text-black/50 mt-0.5">
            Med/d {avgDaily.toFixed(1)} un &times; custo {formatCurrency(unitCost)}
          </p>
        </div>
        <table className="w-full">
          <thead>
            <tr className="text-[9px] uppercase tracking-wider text-black/45">
              <th className="text-left px-3 py-1.5 font-semibold">Mes</th>
              <th className="text-right px-2 py-1.5 font-semibold">Med/d</th>
              <th className="text-right px-3 py-1.5 font-semibold">CMV%</th>
            </tr>
          </thead>
          <tbody>
            {monthRows.map((r) => (
              <tr
                key={r.mk}
                className="border-t border-white/5"
                title={r.revenue > 0 ? `${formatCurrency(r.monthlyCmv)} CMV / ${formatCurrency(r.revenue)} receita` : undefined}
              >
                <td className="px-3 py-1 text-black/72 capitalize">{r.label}</td>
                <td className="text-right px-2 py-1 text-black/60 tabular-nums">
                  {r.qty > 0 ? r.daily.toFixed(1) : <span className="text-black/30">&mdash;</span>}
                </td>
                <td className="text-right px-3 py-1 tabular-nums" style={{ color: pctColor(r.cmvPct) }}>
                  {r.revenue > 0 ? `${r.cmvPct.toFixed(1).replace(".", ",")}%` : <>&mdash;</>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </PopoverContent>
    </Popover>
  );
}

// ── Sort indicator ────────────────────────────────────────────

function SortArrow({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <span className="ml-0.5 opacity-0 group-hover:opacity-30 text-[8px]">&#9650;</span>;
  return (
    <span className="ml-0.5 text-[8px]" style={{ color: "#C8A960" }}>
      {dir === "asc" ? "▲" : "▼"}
    </span>
  );
}

// ── Main Component ────────────────────────────────────────────

export default function DemandPlanningView() {
  const now = new Date();
  const defaultStart = format(now, "yyyy-MM");
  const defaultEnd = format(new Date(now.getFullYear(), 11, 1), "yyyy-MM");
  const monthOptions = useMemo(generateMonthOptions, []);
  const pastMonthOptions = useMemo(generatePastMonthOptions, []);

  const [periodStart, setPeriodStart] = useState(defaultStart);
  const [periodEnd, setPeriodEnd] = useState(defaultEnd);
  const [sortKey, setSortKey] = useState<string>("pedir");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [showInactive, setShowInactive] = useState(false);

  // Comparative window (drives Med/d, CMV%, monthly historical buckets).
  // Defaults to "same length, ending the month before projection starts" —
  // a 1:1 match with the projection cadence. User can override via the
  // selectors in the header.
  const [compStart, compEnd] = useMemo(() => {
    const [psy, psm] = defaultStart.split("-").map(Number);
    const [pey, pem] = defaultEnd.split("-").map(Number);
    const projMonths = (pey - psy) * 12 + (pem - psm) + 1;
    const endDate = new Date(psy, psm - 2, 1); // month before projection start
    const startDate = new Date(endDate.getFullYear(), endDate.getMonth() - (projMonths - 1), 1);
    return [format(startDate, "yyyy-MM"), format(endDate, "yyyy-MM")];
  }, [defaultStart, defaultEnd]);
  const [comparativeStart, setComparativeStart] = useState(compStart);
  const [comparativeEnd, setComparativeEnd] = useState(compEnd);

  // SKU status (for ACTIVE / INACTIVE badge + reactivation toggle per row)
  const skuStatus = useSkuStatus();
  const upsertSkuStatus = useUpsertSkuStatus();

  // Weighted-avg cost per (parent) SKU — drives the new CMV column.
  const purchaseOrders = usePurchaseOrders();
  const kitsQuery = useSkuKits();
  const costMap = useSkuCostWithKits(purchaseOrders.data ?? [], kitsQuery.data);

  // Date range backing the comparative window — explicit YYYY-MM-DD bounds
  // so it survives a 245+ day span without timezone drift. Passed straight to
  // useDemandPlanning, which derives Med/d and CMV% over this exact window.
  const comparativeRange = useMemo(() => {
    const [sy, sm] = comparativeStart.split("-").map(Number);
    const [ey, em] = comparativeEnd.split("-").map(Number);
    const startDate = format(new Date(sy, sm - 1, 1), "yyyy-MM-dd");
    const endDate = format(new Date(ey, em, 0), "yyyy-MM-dd"); // last day of end month
    return { startDate, endDate };
  }, [comparativeStart, comparativeEnd]);

  const lookbackDays = useMemo(() => {
    const start = new Date(comparativeRange.startDate);
    const end = new Date(comparativeRange.endDate);
    return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
  }, [comparativeRange.startDate, comparativeRange.endDate]);

  // Persisted targets from DB
  const savedTargets = useDemandTargets(periodStart, periodEnd);
  const upsertBatch = useUpsertDemandTargetsBatch();

  // Persisted overrides (per-SKU per-month volume tweaks)
  const savedOverrides = useDemandOverrides(periodStart, periodEnd);
  const upsertOverride = useUpsertDemandOverride();

  // Snapshots
  const snapshots = useDemandSnapshots(periodStart, periodEnd);
  const saveSnapshot = useSaveDemandSnapshot();
  const deleteSnapshot = useDeleteDemandSnapshot();
  const [showSnapshots, setShowSnapshots] = useState(false);

  // Distribution state (local, applied via the batch button)
  const [globalMeta, setGlobalMeta] = useState<number>(0);
  const [categoryShareOverrides, setCategoryShareOverrides] = useState<Map<string, number>>(new Map());
  const [subcatShareOverrides, setSubcatShareOverrides] = useState<Map<string, number>>(new Map());
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());
  // Track which (periodStart,periodEnd) we last bootstrapped from so we only do it once per period change.
  const bootstrapRef = useRef<string>("");

  // Effective targets sent to useDemandPlanning = local distribution if meta>0, else saved DB values.
  // We compute distribution lazily from whatever state we have. Before first render we don't have
  // ticketMedioMap/historical baseline yet, so initial call uses empty maps.
  const tempPlanning = useDemandPlanning({
    revenueTargets: new Map(savedTargets.data ?? new Map()),
    periodStart,
    periodEnd,
    overrides: savedOverrides.data ?? new Map(),
    comparativeRange,
    includeInactive: showInactive,
  });

  const overrides = savedOverrides.data ?? new Map<string, Map<string, number>>();

  // Bootstrap local meta from DB when switching periods (but don't auto-sync after).
  // Falls back to the historical baseline when the period has no saved targets
  // (or all saved targets sum to zero), so the user always lands with a usable
  // starting meta instead of "R$ 0" everywhere.
  useEffect(() => {
    const key = `${periodStart}|${periodEnd}`;
    if (bootstrapRef.current === key) return;
    if (savedTargets.isLoading) return;
    if (tempPlanning.isLoading) return;
    const saved = savedTargets.data ?? new Map<string, number>();
    const sumSaved = Array.from(saved.values()).reduce((s, v) => s + v, 0);
    const initialMeta = sumSaved > 0 ? sumSaved : tempPlanning.historicalTotalRevenue;
    setGlobalMeta(initialMeta);
    setCategoryShareOverrides(new Map());
    setSubcatShareOverrides(new Map());
    setExpandedCategories(new Set());
    bootstrapRef.current = key;
  }, [
    periodStart,
    periodEnd,
    savedTargets.isLoading,
    savedTargets.data,
    tempPlanning.isLoading,
    tempPlanning.historicalTotalRevenue,
  ]);

  const distribution = useMemo(
    () =>
      computeDistribution(
        {
          globalMeta,
          categoryShareOverrides,
          subcatShareOverrides,
          historicalRevenueByCategoria: tempPlanning.historicalRevenueByCategoria,
          historicalRevenueBySubcategoria: tempPlanning.historicalRevenueBySubcategoria,
        },
        tempPlanning.ticketMedioMap,
      ),
    [
      globalMeta,
      categoryShareOverrides,
      subcatShareOverrides,
      tempPlanning.historicalRevenueByCategoria,
      tempPlanning.historicalRevenueBySubcategoria,
      tempPlanning.ticketMedioMap,
    ],
  );

  // Planning re-run when meta is nonzero, using distribution-derived targets
  // so KPIs/SKU table reflect the *pending* distribution before Apply.
  const effectiveTargets = useMemo(() => {
    if (globalMeta > 0) return distribution.targetsBySubcat;
    return new Map(savedTargets.data ?? new Map<string, number>());
  }, [globalMeta, distribution.targetsBySubcat, savedTargets.data]);

  const planning = useDemandPlanning({
    revenueTargets: effectiveTargets,
    periodStart,
    periodEnd,
    overrides,
    comparativeRange,
    includeInactive: showInactive,
  });

  const months = useMemo(() => generateMonthKeys(periodStart, periodEnd), [periodStart, periodEnd]);

  // ── CMV% (lookback window) per parent SKU ─────────────────────
  // CMV em R$ = unit cost × total qty during the lookback period.
  // Revenue is summed from the per-month buckets (RPC-backed, so it reflects
  // actual sales after discounts — exactly what the user wants to inspect).
  // CMV% = CMV / revenue × 100. SKUs missing cost OR revenue render `—`.
  const cmvBySku = useMemo(() => {
    const map = new Map<string, { cmv: number; revenue: number; pct: number }>();
    for (const row of planning.skuRows) {
      const cost = costMap.get(row.sku)?.weightedAvgCost ?? 0;
      const totalQty = row.avgDaily * lookbackDays;
      const cmv = cost * totalQty;
      const buckets = planning.historicalMonthlyByParent.get(row.sku);
      let revenue = 0;
      if (buckets) for (const k in buckets) revenue += buckets[k].revenue;
      const pct = revenue > 0 && cmv > 0 ? (cmv / revenue) * 100 : 0;
      map.set(row.sku, { cmv, revenue, pct });
    }
    return map;
  }, [planning.skuRows, planning.historicalMonthlyByParent, costMap, lookbackDays]);

  // Subcategory CMV% (group header). Aggregate over the rows: pct = sum(cmv) /
  // sum(revenue). Avoids the wrong-mean trap of averaging per-SKU percentages.
  const cmvBySubcat = useMemo(() => {
    const map = new Map<string, { cmv: number; revenue: number; pct: number }>();
    for (const row of planning.skuRows) {
      const v = cmvBySku.get(row.sku);
      if (!v) continue;
      const acc = map.get(row.subcategoria) ?? { cmv: 0, revenue: 0, pct: 0 };
      acc.cmv += v.cmv;
      acc.revenue += v.revenue;
      map.set(row.subcategoria, acc);
    }
    for (const acc of map.values()) {
      acc.pct = acc.revenue > 0 ? (acc.cmv / acc.revenue) * 100 : 0;
    }
    return map;
  }, [planning.skuRows, cmvBySku]);

  // Handlers -----------------------------------------------------

  const handleOverride = useCallback(
    (sku: string, monthKey: string, volume: number) => {
      upsertOverride.mutate(
        { sku, month_key: monthKey, volume_override: volume },
        { onError: () => toast.error("Erro ao salvar override") },
      );
    },
    [upsertOverride],
  );

  const handleToggleSkuActive = useCallback(
    (sku: string, currentlyActive: boolean) => {
      const now = new Date().toISOString();
      upsertSkuStatus.mutate(
        [
          {
            sku,
            is_active: !currentlyActive,
            deactivated_at: currentlyActive ? now : null,
            reason: currentlyActive ? "Saiu de linha" : null,
            updated_at: now,
          },
        ],
        {
          onSuccess: () =>
            toast.success(currentlyActive ? `${sku} marcado inativo` : `${sku} reativado`),
          onError: () => toast.error("Erro ao atualizar status do SKU"),
        },
      );
    },
    [upsertSkuStatus],
  );

  const handleCategorySharePctChange = useCallback((cat: string, pct: number) => {
    setCategoryShareOverrides((prev) => {
      const next = new Map(prev);
      next.set(cat, pct);
      return next;
    });
  }, []);

  const handleSubcatSharePctChange = useCallback((subcat: string, pct: number) => {
    setSubcatShareOverrides((prev) => {
      const next = new Map(prev);
      next.set(subcat, pct);
      return next;
    });
  }, []);

  const handleResetToHistorical = useCallback(() => {
    setCategoryShareOverrides(new Map());
    setSubcatShareOverrides(new Map());
  }, []);

  const handleApplyDistribution = useCallback(() => {
    if (!distribution.isValid) {
      toast.error(distribution.validationErrors[0] ?? "Distribuicao invalida");
      return;
    }
    const targets = Array.from(distribution.targetsBySubcat).map(([subcategoria, revenue_target]) => ({
      subcategoria,
      revenue_target: Math.round(revenue_target),
    }));
    upsertBatch.mutate(
      { period_start: periodStart, period_end: periodEnd, targets },
      {
        onSuccess: () => toast.success(`${targets.length} targets salvos`),
        onError: () => toast.error("Erro ao salvar targets"),
      },
    );
  }, [distribution, upsertBatch, periodStart, periodEnd]);

  const handleSaveSnapshot = useCallback(() => {
    if (planning.skuRows.length === 0) {
      toast.error("Nenhum dado para salvar");
      return;
    }
    const targets: Record<string, number> = {};
    for (const [k, v] of effectiveTargets) if (v > 0) targets[k] = v;

    const skuRowsData: DemandSnapshotSkuRow[] = planning.skuRows.map((r) => ({
      sku: r.sku,
      productName: r.productName,
      subcategoria: r.subcategoria,
      monthlyVolumes: r.monthlyVolumes,
      totalNeeded: r.totalNeeded,
      estoqueAtual: r.estoqueAtual,
      aReceber: r.aReceber,
      pedir: r.pedir,
    }));

    const name = `Demanda ${periodStart} a ${periodEnd}`;

    saveSnapshot.mutate(
      { name, period_start: periodStart, period_end: periodEnd, targets, sku_rows: skuRowsData },
      {
        onSuccess: () => toast.success("Cenario salvo com sucesso"),
        onError: () => toast.error("Erro ao salvar cenario"),
      },
    );
  }, [planning.skuRows, effectiveTargets, periodStart, periodEnd, saveSnapshot]);

  const toggleSort = useCallback((key: string) => {
    setSortDir((prev) => (sortKey === key ? (prev === "asc" ? "desc" : "asc") : "desc"));
    setSortKey(key);
  }, [sortKey]);

  // Sort + filter SKU rows (no subcategoria filter anymore — show all)
  const visibleRows = useMemo(() => {
    const getValue = (row: DemandSkuRow): number => {
      switch (sortKey) {
        case "sku": return 0;
        case "avgDaily": return row.avgDaily;
        case "cmv": return cmvBySku.get(row.sku)?.pct ?? 0;
        case "totalNeeded": return row.totalNeeded;
        case "estoqueBling": return row.estoqueBling;
        case "estoqueML": return row.estoqueML;
        case "aReceber": return row.aReceber;
        case "pedir": return row.pedir;
        default:
          if (sortKey.match(/^\d{4}-\d{2}$/)) return row.monthlyVolumes[sortKey] ?? 0;
          return 0;
      }
    };
    const mult = sortDir === "asc" ? 1 : -1;
    return [...planning.skuRows].sort((a, b) => {
      if (sortKey === "sku") return mult * a.sku.localeCompare(b.sku);
      return mult * (getValue(a) - getValue(b));
    });
  }, [planning.skuRows, sortKey, sortDir, cmvBySku]);

  const groupedRows = useMemo(() => {
    const groups = new Map<string, DemandSkuRow[]>();
    for (const row of visibleRows) {
      const arr = groups.get(row.subcategoria) ?? [];
      arr.push(row);
      groups.set(row.subcategoria, arr);
    }
    return groups;
  }, [visibleRows]);

  const handleCopy = useCallback(() => {
    const header = [
      "SKU", "Produto", `Med.Dia(${lookbackDays}d)`, `CMV%(${lookbackDays}d)`,
      ...months.map(shortMonth),
      "TOTAL", "Estoque", "Fulfillment", "A Receber", "PEDIR",
    ].join("\t");

    const lines = visibleRows.map((r) =>
      [
        r.sku, r.productName, r.avgDaily.toFixed(1),
        (cmvBySku.get(r.sku)?.pct ?? 0).toFixed(1),
        ...months.map((mk) => String(r.monthlyVolumes[mk] ?? 0)),
        String(r.totalNeeded), String(r.estoqueBling), String(r.estoqueML), String(r.aReceber), String(r.pedir),
      ].join("\t"),
    );

    navigator.clipboard.writeText([header, ...lines].join("\n")).then(
      () => toast.success("Copiado para clipboard"),
      () => toast.error("Erro ao copiar"),
    );
  }, [visibleRows, months, lookbackDays, cmvBySku]);

  if (planning.isLoading) {
    return (
      <div className="flex-1 overflow-auto p-4 lg:p-8">
        <Skeleton className="h-8 w-64 rounded bg-black/[0.06] mb-2" />
        <Skeleton className="h-4 w-48 rounded bg-black/[0.06] mb-6" />
        <Skeleton className="h-10 w-full rounded bg-black/[0.06] mb-4" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mb-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-xl bg-black/[0.06]" />
          ))}
        </div>
        <Skeleton className="h-[400px] rounded-xl bg-black/[0.06]" />
      </div>
    );
  }

  const histTotal = planning.historicalTotalRevenue;
  const upsidePct = histTotal > 0 ? ((globalMeta / histTotal - 1) * 100) : null;

  return (
    <div className="flex-1 overflow-auto p-4 lg:p-8">
      {/* ── Header ──────────────────────────────────────────── */}
      <div className="mb-5">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <h1 className="text-xl sm:text-2xl font-bold text-sg-text-primary">
            Planejamento de Demanda
          </h1>
          <div className="flex items-center gap-2">
            <button
              className="relative px-3 py-1.5 rounded-md text-sg-xs font-medium border border-black/10 bg-black/[0.04] text-black/72 hover:bg-black/[0.08] transition-colors"
              onClick={() => setShowSnapshots((p) => !p)}
            >
              Salvos
              {(snapshots.data?.length ?? 0) > 0 && (
                <span className="ml-1.5 text-[9px] tabular-nums px-1.5 py-0.5 rounded-full bg-black/[0.08] text-black/55">
                  {snapshots.data!.length}
                </span>
              )}
            </button>
            <button
              className="px-4 py-1.5 rounded-md text-sg-xs font-semibold transition-all"
              style={{
                background: saveSnapshot.isPending ? "rgba(200,169,96,0.10)" : "rgba(200,169,96,0.15)",
                border: "1px solid rgba(200,169,96,0.30)",
                color: "#C8A960",
                opacity: saveSnapshot.isPending ? 0.6 : 1,
              }}
              onClick={handleSaveSnapshot}
              disabled={saveSnapshot.isPending}
            >
              {saveSnapshot.isPending ? "Salvando..." : "Salvar Cenario"}
            </button>
          </div>
        </div>

        {showSnapshots && (
          <SnapshotsPanel
            snapshots={snapshots.data ?? []}
            onDelete={(id) => deleteSnapshot.mutate(id, { onSuccess: () => toast.success("Cenario removido") })}
            isDeleting={deleteSnapshot.isPending}
          />
        )}

        <div className="flex items-center gap-x-5 gap-y-2 mt-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-semibold uppercase tracking-[0.12em] text-black/50">
              Projecao
            </span>
            <select
              className="bg-black/[0.04] border border-black/10 rounded-md px-2 py-1 text-sg-sm text-black outline-none focus:border-[#C8A960]"
              value={periodStart}
              onChange={(e) => setPeriodStart(e.target.value)}
            >
              {monthOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <span className="text-sg-text-tertiary text-[10px]">ate</span>
            <select
              className="bg-black/[0.04] border border-black/10 rounded-md px-2 py-1 text-sg-sm text-black outline-none focus:border-[#C8A960]"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
            >
              {monthOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          <span className="w-px h-5 bg-black/[0.08]" aria-hidden />

          <div className="flex items-center gap-2">
            <span
              className="text-[9px] font-semibold uppercase tracking-[0.12em] text-black/50"
              title="Janela de vendas usada como baseline (Med/d, CMV%, ticket medio). Independente do periodo de projecao."
            >
              Comparativo
            </span>
            <select
              className="bg-black/[0.04] border border-black/10 rounded-md px-2 py-1 text-sg-sm text-black outline-none focus:border-[#C8A960]"
              value={comparativeStart}
              onChange={(e) => setComparativeStart(e.target.value)}
            >
              {pastMonthOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <span className="text-sg-text-tertiary text-[10px]">ate</span>
            <select
              className="bg-black/[0.04] border border-black/10 rounded-md px-2 py-1 text-sg-sm text-black outline-none focus:border-[#C8A960]"
              value={comparativeEnd}
              onChange={(e) => setComparativeEnd(e.target.value)}
            >
              {pastMonthOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <span className="text-[10px] text-black/50 tabular-nums">{lookbackDays}d</span>
            <button
              onClick={() => { setComparativeStart(compStart); setComparativeEnd(compEnd); }}
              className="text-[10px] text-black/50 hover:text-black/72 underline decoration-dotted underline-offset-2"
              title={`Resetar para ${compStart} a ${compEnd} (mesma duracao da projecao, terminando antes dela)`}
            >
              Resetar
            </button>
          </div>
        </div>
      </div>

      {/* ── Baseline + Meta cards ───────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mb-4">
        {/* Baseline card */}
        <div className="sg-card p-4">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-black/55 mb-1">
            Baseline Historico &middot; periodo comparativo ({lookbackDays} dias)
          </p>
          <p className="text-[10px] text-black/50 mb-2">{formatComparativeLabel(comparativeStart, comparativeEnd)}</p>
          <p className="text-2xl font-extrabold text-black/90 tabular-nums" style={{ letterSpacing: "-0.02em" }}>
            {formatCurrency(histTotal)}
          </p>
          <p className="text-[11px] text-black/55 mt-1">
            Faturado no periodo equivalente &middot; base pra distribuicao
          </p>
        </div>

        {/* Meta card */}
        <div className="sg-card p-4" style={{ borderColor: "rgba(200,169,96,0.30)" }}>
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#C8A960] mb-1">
            Meta de Faturamento &middot; {periodStart} a {periodEnd}
          </p>
          <RevenueInput
            value={globalMeta}
            onChange={setGlobalMeta}
            large
          />
          {upsidePct !== null && globalMeta > 0 && (
            <p
              className="text-[11px] mt-2 font-semibold tabular-nums"
              style={{ color: upsidePct >= 0 ? "#6ee7b7" : "#fca5a5" }}
            >
              {upsidePct >= 0 ? "▲" : "▼"} {Math.abs(upsidePct).toFixed(1).replace(".", ",")}% vs historico
            </p>
          )}
          {globalMeta === 0 && (
            <p className="text-[11px] text-black/50 mt-2">
              Informe a meta total &rarr; a tabela distribui automaticamente pelos % historicos
            </p>
          )}
        </div>
      </div>

      {/* ── Distribution table ──────────────────────────────── */}
      <DistributionTable
        distribution={distribution}
        expandedCategories={expandedCategories}
        onToggleCategory={(cat) =>
          setExpandedCategories((prev) => {
            const next = new Set(prev);
            if (next.has(cat)) next.delete(cat);
            else next.add(cat);
            return next;
          })
        }
        onCategoryShareChange={handleCategorySharePctChange}
        onSubcatShareChange={handleSubcatSharePctChange}
        onResetToHistorical={handleResetToHistorical}
        onApply={handleApplyDistribution}
        isApplying={upsertBatch.isPending}
        globalMeta={globalMeta}
      />

      {/* ── Summary KPIs ────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 mb-3">
        {([
          { label: "Volume Necessario", value: formatNumber(planning.totals.totalVolumeNeeded), color: "#141414" },
          { label: "Estoque", value: formatNumber(planning.totals.totalStockBling), color: "#1d1d1b" },
          { label: "Fulfillment", value: formatNumber(planning.totals.totalStockML), color: "#a17722" },
          { label: "A Receber (POs)", value: formatNumber(planning.totals.totalAReceber), color: "#15965d" },
          { label: "Total a Pedir", value: formatNumber(planning.totals.totalPedir), color: planning.totals.totalPedir > 0 ? "#a17722" : "#15965d" },
        ] as const).map((kpi) => (
          <div key={kpi.label} className="sg-card p-3">
            <p className="text-[8px] font-semibold uppercase tracking-[0.12em] text-black/55 mb-1.5 whitespace-nowrap overflow-hidden text-ellipsis">
              {kpi.label}
            </p>
            <p
              className="text-xl font-extrabold leading-none tabular-nums"
              style={{ color: kpi.color, letterSpacing: "-0.02em" }}
            >
              {kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* ── Risk Banner ─────────────────────────────────────── */}
      {(planning.totals.skusWithStockoutRisk > 0 || planning.totals.skusNeedingAirFreight > 0) && (
        <div
          className="rounded-lg px-4 py-2.5 mb-3 flex items-center gap-4 text-sg-xs"
          style={{ background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.18)" }}
        >
          {planning.totals.skusWithStockoutRisk > 0 && (
            <span style={{ color: "#c92626" }}>
              {planning.totals.skusWithStockoutRisk} SKU{planning.totals.skusWithStockoutRisk > 1 ? "s" : ""} em risco de ruptura
            </span>
          )}
          {planning.totals.skusNeedingAirFreight > 0 && (
            <span style={{ color: "#a17722" }}>
              {planning.totals.skusNeedingAirFreight} SKU{planning.totals.skusNeedingAirFreight > 1 ? "s" : ""} precisa{planning.totals.skusNeedingAirFreight > 1 ? "m" : ""} frete aereo
            </span>
          )}
        </div>
      )}

      {/* ── Actions Bar ─────────────────────────────────────── */}
      <div className="flex items-center justify-between mb-2 gap-3 flex-wrap">
        <p className="text-sg-xs text-sg-text-tertiary">
          {visibleRows.length} SKU{visibleRows.length !== 1 ? "s" : ""} no planejamento
        </p>
        <div className="flex items-center gap-3 flex-wrap">
          <label className="flex items-center gap-2 cursor-pointer">
            <Switch
              checked={showInactive}
              onCheckedChange={setShowInactive}
              className="data-[state=checked]:bg-[#C8A960]"
            />
            <span className="text-sg-xs text-sg-text-secondary whitespace-nowrap">
              Mostrar inativos
            </span>
          </label>
          <button
            className="px-3 py-1.5 rounded-md text-sg-xs font-medium border border-black/10 bg-black/[0.04] text-black/72 hover:bg-black/[0.08] transition-colors"
            onClick={handleCopy}
          >
            Copiar TSV
          </button>
        </div>
      </div>

      {/* ── Demand Table ────────────────────────────────────── */}
      <div className="rounded-lg overflow-hidden" style={{ border: "1px solid rgba(20,20,20,0.08)" }}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs" style={{ minWidth: 800 }}>
            <thead>
              <tr style={{ background: "rgba(20,20,20,0.05)" }}>
                <th
                  className="text-left px-2 py-2 font-semibold text-black/50 text-[10px] uppercase tracking-wider sticky left-0 z-10 cursor-pointer select-none group"
                  style={{ background: "rgba(20,20,20,0.05)", minWidth: 70 }}
                  onClick={() => toggleSort("sku")}
                >
                  SKU<SortArrow active={sortKey === "sku"} dir={sortDir} />
                </th>
                <th className="text-left px-2 py-2 font-semibold text-black/50 text-[10px] uppercase tracking-wider" style={{ minWidth: 130 }}>
                  Produto
                </th>
                <th
                  className="text-right px-2 py-2 font-semibold text-black/50 text-[10px] uppercase tracking-wider cursor-pointer select-none group"
                  style={{ minWidth: 50 }}
                  onClick={() => toggleSort("avgDaily")}
                >
                  Med/d<span className="opacity-50 font-normal">({lookbackDays}d)</span><SortArrow active={sortKey === "avgDaily"} dir={sortDir} />
                </th>
                <th
                  className="text-right px-2 py-2 font-semibold text-black/50 text-[10px] uppercase tracking-wider cursor-pointer select-none group"
                  style={{ minWidth: 56 }}
                  onClick={() => toggleSort("cmv")}
                  title={`CMV% nos ultimos ${lookbackDays} dias (custo / receita). Passe o mouse para ver por mes.`}
                >
                  CMV%<SortArrow active={sortKey === "cmv"} dir={sortDir} />
                </th>
                {months.map((mk) => (
                  <th
                    key={mk}
                    className="text-right px-1.5 py-2 font-semibold text-black/50 text-[10px] uppercase tracking-wider cursor-pointer select-none group"
                    style={{ minWidth: 52 }}
                    onClick={() => toggleSort(mk)}
                  >
                    {shortMonth(mk)}<SortArrow active={sortKey === mk} dir={sortDir} />
                  </th>
                ))}
                <th
                  className="text-right px-2 py-2 font-semibold text-black/55 text-[10px] uppercase tracking-wider cursor-pointer select-none group"
                  style={{ minWidth: 55 }}
                  onClick={() => toggleSort("totalNeeded")}
                >
                  TOTAL<SortArrow active={sortKey === "totalNeeded"} dir={sortDir} />
                </th>
                <th
                  className="text-right px-2 py-2 font-semibold text-black/50 text-[10px] uppercase tracking-wider cursor-pointer select-none group"
                  style={{ minWidth: 55 }}
                  onClick={() => toggleSort("estoqueBling")}
                >
                  Estoque<SortArrow active={sortKey === "estoqueBling"} dir={sortDir} />
                </th>
                <th
                  className="text-right px-2 py-2 font-semibold text-black/50 text-[10px] uppercase tracking-wider cursor-pointer select-none group"
                  style={{ minWidth: 55 }}
                  onClick={() => toggleSort("estoqueML")}
                >
                  Full<SortArrow active={sortKey === "estoqueML"} dir={sortDir} />
                </th>
                <th
                  className="text-right px-2 py-2 font-semibold text-black/50 text-[10px] uppercase tracking-wider cursor-pointer select-none group"
                  style={{ minWidth: 55 }}
                  onClick={() => toggleSort("aReceber")}
                >
                  A Rec<SortArrow active={sortKey === "aReceber"} dir={sortDir} />
                </th>
                <th
                  className="text-right px-2 py-2 font-semibold text-[#fbbf24]/70 text-[10px] uppercase tracking-wider cursor-pointer select-none group"
                  style={{ minWidth: 55 }}
                  onClick={() => toggleSort("pedir")}
                >
                  PEDIR<SortArrow active={sortKey === "pedir"} dir={sortDir} />
                </th>
              </tr>
            </thead>
            <tbody>
              {Array.from(groupedRows).map(([subcat, rows]) => {
                const summary = planning.subcategorySummary.find((s) => s.subcategoria === subcat);
                return (
                  <GroupRows
                    key={subcat}
                    subcat={subcat}
                    summary={summary}
                    rows={rows}
                    months={months}
                    onOverride={handleOverride}
                    showGroupHeader
                    skuStatusMap={skuStatus.data}
                    onToggleSkuActive={handleToggleSkuActive}
                    cmvBySku={cmvBySku}
                    subcatCmv={cmvBySubcat.get(subcat) ?? { cmv: 0, revenue: 0, pct: 0 }}
                    costMap={costMap}
                    historicalMonthlyByParent={planning.historicalMonthlyByParent}
                    lookbackMonthKeys={planning.lookbackMonthKeys}
                    lookbackDays={lookbackDays}
                  />
                );
              })}
              {visibleRows.length === 0 && (
                <tr>
                  <td
                    colSpan={months.length + 9}
                    className="text-center py-12 text-sg-text-tertiary"
                  >
                    {globalMeta === 0
                      ? "Informe uma meta de faturamento acima para gerar o planejamento"
                      : "Nenhum SKU com vendas encontrado no periodo"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ── Distribution Table ────────────────────────────────────────

function DistributionTable({
  distribution,
  expandedCategories,
  onToggleCategory,
  onCategoryShareChange,
  onSubcatShareChange,
  onResetToHistorical,
  onApply,
  isApplying,
  globalMeta,
}: {
  distribution: Distribution;
  expandedCategories: Set<string>;
  onToggleCategory: (cat: string) => void;
  onCategoryShareChange: (cat: string, pct: number) => void;
  onSubcatShareChange: (subcat: string, pct: number) => void;
  onResetToHistorical: () => void;
  onApply: () => void;
  isApplying: boolean;
  globalMeta: number;
}) {
  const sumPct = distribution.categories.reduce((s, c) => s + c.sharePct, 0);
  const sumR$ = distribution.categories.reduce((s, c) => s + c.target, 0);
  const totalTargetsCount = distribution.subcats.length;

  return (
    <div
      className="rounded-lg mb-4 overflow-hidden"
      className="sg-card"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/50">
          Distribuicao por categoria
        </p>
        <div className="flex items-center gap-2">
          <button
            onClick={onResetToHistorical}
            className="text-[10px] text-black/50 hover:text-black/65 transition-colors px-2 py-1 rounded hover:bg-black/[0.04]"
            title="Descarta ajustes e volta aos % historicos"
          >
            Resetar ao historico
          </button>
        </div>
      </div>

      {/* Validation banner */}
      {!distribution.isValid && globalMeta > 0 && distribution.validationErrors.length > 0 && (
        <div
          className="px-4 py-2 text-[11px] flex flex-wrap gap-x-4 gap-y-1"
          style={{ background: "rgba(251,191,36,0.06)", color: "#a17722" }}
        >
          {distribution.validationErrors.map((err, i) => (
            <span key={i}>&bull; {err}</span>
          ))}
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr style={{ background: "rgba(20,20,20,0.05)" }}>
              <th className="w-6 px-1 py-2" />
              <th className="text-left px-3 py-2 text-[9px] uppercase tracking-wider font-semibold text-black/50">Categoria</th>
              <th className="text-right px-3 py-2 text-[9px] uppercase tracking-wider font-semibold text-black/50">Hist R$</th>
              <th className="text-right px-3 py-2 text-[9px] uppercase tracking-wider font-semibold text-black/50">% share</th>
              <th className="text-right px-3 py-2 text-[9px] uppercase tracking-wider font-semibold text-black/50">Meta R$</th>
              <th className="text-right px-3 py-2 text-[9px] uppercase tracking-wider font-semibold text-black/50">Volume</th>
            </tr>
          </thead>
          <tbody>
            {distribution.categories.map((catRow) => {
              const isExpanded = expandedCategories.has(catRow.categoria);
              const subs = distribution.subcats.filter((s) => s.categoria === catRow.categoria);
              const catVolume = subs.reduce((s, r) => s + r.volume, 0);
              const sumWithinCat = subs.reduce((s, r) => s + r.shareWithinCatPct, 0);
              const invalidSub = Math.abs(sumWithinCat - 100) > SHARE_EPSILON && subs.some((s) => s.historicalRevenue > 0);

              return (
                <>
                  <tr
                    key={catRow.categoria}
                    className="border-b border-black/[0.05] hover:bg-black/[0.04] transition-colors"
                    style={{ background: isExpanded ? "rgba(200,169,96,0.04)" : undefined }}
                  >
                    <td className="px-1 py-2 text-center">
                      <button
                        onClick={() => onToggleCategory(catRow.categoria)}
                        className="text-black/50 hover:text-black/72 transition-colors"
                      >
                        {isExpanded
                          ? <ChevronDown className="w-3.5 h-3.5" />
                          : <ChevronRight className="w-3.5 h-3.5" />}
                      </button>
                    </td>
                    <td className="px-3 py-2 font-semibold text-black/90 text-[12px]">
                      {catRow.categoria}
                    </td>
                    <td className="text-right px-3 py-2 text-black/65 tabular-nums text-[11px]">
                      {formatCurrency(catRow.historicalRevenue)}
                    </td>
                    <td className="text-right px-3 py-2">
                      <PercentInput
                        value={catRow.sharePct}
                        onCommit={(v) => onCategoryShareChange(catRow.categoria, v)}
                        isOverridden={catRow.isOverridden}
                      />
                    </td>
                    <td className="text-right px-3 py-2 font-bold text-black/85 tabular-nums text-[11px]">
                      {formatCurrency(catRow.target)}
                    </td>
                    <td className="text-right px-3 py-2 text-black/72 tabular-nums text-[11px]">
                      {formatNumber(catVolume)}
                    </td>
                  </tr>

                  {/* Subcats (only when expanded) */}
                  {isExpanded && subs.map((row) => (
                    <tr
                      key={row.subcategoria}
                      className="border-b border-black/[0.05] hover:bg-black/[0.04] transition-colors"
                    >
                      <td className="px-1 py-1.5" />
                      <td className="px-3 py-1.5 text-black/65 text-[11px] pl-8">
                        {row.subcategoria}
                      </td>
                      <td className="text-right px-3 py-1.5 text-black/55 tabular-nums text-[11px]">
                        {formatCurrency(row.historicalRevenue)}
                      </td>
                      <td className="text-right px-3 py-1.5">
                        <PercentInput
                          value={row.shareWithinCatPct}
                          onCommit={(v) => onSubcatShareChange(row.subcategoria, v)}
                          isOverridden={row.isOverridden}
                        />
                      </td>
                      <td className="text-right px-3 py-1.5 text-black/78 tabular-nums text-[11px]">
                        {formatCurrency(row.target)}
                      </td>
                      <td className="text-right px-3 py-1.5 text-black/65 tabular-nums text-[11px]">
                        {formatNumber(row.volume)}
                      </td>
                    </tr>
                  ))}
                  {isExpanded && invalidSub && (
                    <tr>
                      <td colSpan={6} className="px-3 py-1.5 text-[10px]" style={{ color: "#a17722", background: "rgba(251,191,36,0.04)" }}>
                        Soma interna de {catRow.categoria}: {sumWithinCat.toFixed(1)}% (deve ser 100%)
                      </td>
                    </tr>
                  )}
                </>
              );
            })}
            {/* Total row */}
            <tr style={{ background: "rgba(20,20,20,0.05)" }} className="border-t border-black/10">
              <td className="px-1 py-2" />
              <td className="px-3 py-2 font-bold text-black/85 text-[11px] uppercase tracking-wider">TOTAL</td>
              <td />
              <td
                className="text-right px-3 py-2 font-bold tabular-nums text-[11px]"
                style={{ color: Math.abs(sumPct - 100) > SHARE_EPSILON ? "#fbbf24" : "#6ee7b7" }}
              >
                {sumPct.toFixed(1)}%
              </td>
              <td className="text-right px-3 py-2 font-bold text-[#C8A960] tabular-nums text-[11px]">
                {formatCurrency(sumR$)}
              </td>
              <td className="text-right px-3 py-2 font-bold text-black/72 tabular-nums text-[11px]">
                {formatNumber(distribution.subcats.reduce((s, r) => s + r.volume, 0))}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Apply bar */}
      <div className="flex items-center justify-between px-4 py-2.5 border-t border-white/5">
        <p className="text-[10px] text-black/50">
          Os % sao pre-preenchidos com a distribuicao historica. Edite por categoria ou expanda pra ajustar subcategoria.
        </p>
        <button
          onClick={onApply}
          disabled={isApplying || !distribution.isValid}
          className="px-4 py-1.5 rounded-md text-sg-xs font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          style={{
            background: distribution.isValid ? "rgba(200,169,96,0.15)" : "rgba(20,20,20,0.06)",
            border: `1px solid ${distribution.isValid ? "rgba(200,169,96,0.40)" : "rgba(20,20,20,0.12)"}`,
            color: distribution.isValid ? "#C8A960" : "rgba(255,255,255,0.40)",
          }}
        >
          {isApplying ? "Salvando..." : `Aplicar Distribuicao (${totalTargetsCount} targets)`}
        </button>
      </div>
    </div>
  );
}

// ── Group Rows ────────────────────────────────────────────────

function GroupRows({
  subcat,
  summary,
  rows,
  months,
  onOverride,
  showGroupHeader,
  skuStatusMap,
  onToggleSkuActive,
  cmvBySku,
  subcatCmv,
  costMap,
  historicalMonthlyByParent,
  lookbackMonthKeys,
  lookbackDays,
}: {
  subcat: string;
  summary?: { volumeNeeded: number; currentStockBling: number; currentStockML: number; currentStock: number; aReceber: number; totalPedir: number; monthlyDistribution: Record<string, number> };
  rows: DemandSkuRow[];
  months: string[];
  onOverride: (sku: string, monthKey: string, volume: number) => void;
  showGroupHeader: boolean;
  skuStatusMap?: Map<string, { is_active: boolean }>;
  onToggleSkuActive?: (sku: string, currentlyActive: boolean) => void;
  cmvBySku: Map<string, { cmv: number; revenue: number; pct: number }>;
  subcatCmv: { cmv: number; revenue: number; pct: number };
  costMap: Map<string, { weightedAvgCost: number }>;
  historicalMonthlyByParent: Map<string, Record<string, MonthlyHistoricalBucket>>;
  lookbackMonthKeys: string[];
  lookbackDays: number;
}) {
  return (
    <>
      {showGroupHeader && summary && (
        <tr style={{ background: "rgba(20,20,20,0.04)" }}>
          <td colSpan={3} className="px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider" style={{ color: "#141414" }}>
            {subcat}
          </td>
          <td
            className="text-right px-2 py-1.5 text-[10px] tabular-nums font-semibold"
            style={{ color: "rgba(20,20,20,0.78)" }}
            title={subcatCmv.cmv > 0 ? `${formatCurrency(subcatCmv.cmv)} de CMV sobre ${formatCurrency(subcatCmv.revenue)} de receita` : undefined}
          >
            {subcatCmv.pct > 0
              ? `${subcatCmv.pct.toFixed(1).replace(".", ",")}%`
              : <span className="text-black/30">&mdash;</span>}
          </td>
          {months.map((mk) => (
            <td key={mk} className="text-right px-1.5 py-1.5 text-[10px] tabular-nums font-semibold" style={{ color: "rgba(20,20,20,0.78)" }}>
              {formatNumber(summary.monthlyDistribution[mk] ?? 0)}
            </td>
          ))}
          <td className="text-right px-2 py-1.5 text-[10px] tabular-nums font-bold" style={{ color: "#141414" }}>
            {formatNumber(summary.volumeNeeded)}
          </td>
          <td className="text-right px-2 py-1.5 text-[10px] tabular-nums" style={{ color: "rgba(20,20,20,0.70)" }}>
            {formatNumber(summary.currentStockBling)}
          </td>
          <td className="text-right px-2 py-1.5 text-[10px] tabular-nums" style={{ color: "rgba(161,119,34,0.85)" }}>
            {formatNumber(summary.currentStockML)}
          </td>
          <td className="text-right px-2 py-1.5 text-[10px] tabular-nums" style={{ color: "rgba(21,150,93,0.85)" }}>
            {formatNumber(summary.aReceber)}
          </td>
          <td className="text-right px-2 py-1.5 text-[10px] tabular-nums font-bold" style={{ color: "#a17722" }}>
            {formatNumber(summary.totalPedir)}
          </td>
        </tr>
      )}
      {rows.map((row) => {
        const isActive = skuStatusMap?.get(row.sku)?.is_active ?? true;
        return (
        <tr
          key={row.sku}
          className="hover:bg-black/[0.04] transition-colors"
          style={{ borderBottom: "1px solid rgba(20,20,20,0.05)", opacity: isActive ? 1 : 0.55 }}
        >
          <td className="px-2 py-1.5 text-black/85 font-mono text-[11px] sticky left-0 z-10" style={{ background: "rgba(248,247,244,0.96)" }}>
            <div className="flex items-center gap-1.5">
              <span>{row.sku}</span>
              <button
                type="button"
                onClick={() => onToggleSkuActive?.(row.sku, isActive)}
                className="px-1 py-0 rounded text-[8px] font-bold uppercase tracking-wider transition-opacity hover:opacity-100"
                style={{
                  background: isActive ? "rgba(74,222,128,0.15)" : "rgba(248,113,113,0.15)",
                  color: isActive ? "#4ade80" : "#f87171",
                  opacity: 0.75,
                }}
                title={isActive ? "Clique para marcar INATIVO (saiu de linha)" : "Clique para reativar"}
              >
                {isActive ? "ATIVO" : "INATIVO"}
              </button>
              {row.stockoutRisk && (
                <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" title="Risco de ruptura" />
              )}
              {row.airFreightRisk && (
                <span className="w-1.5 h-1.5 rounded-full bg-yellow-400 shrink-0" title="Frete aereo" />
              )}
            </div>
          </td>
          <td className="px-2 py-1.5 text-black/55 text-[11px] truncate max-w-[160px]" title={row.productName}>
            {row.productName}
          </td>
          <td className="text-right px-2 py-1.5 text-black/55 tabular-nums text-[11px]">
            {row.avgDaily.toFixed(1)}
          </td>
          <td className="text-right px-2 py-1.5 tabular-nums text-[11px]">
            <CmvCell
              sku={row.sku}
              summary={cmvBySku.get(row.sku) ?? { cmv: 0, revenue: 0, pct: 0 }}
              avgDaily={row.avgDaily}
              unitCost={costMap.get(row.sku)?.weightedAvgCost ?? 0}
              monthlyBuckets={historicalMonthlyByParent.get(row.sku)}
              lookbackMonthKeys={lookbackMonthKeys}
              lookbackDays={lookbackDays}
            />
          </td>
          {months.map((mk) => (
            <td key={mk} className="px-0.5 py-0.5 text-[11px]">
              <EditableCell
                value={row.monthlyVolumes[mk] ?? 0}
                isOverridden={row.isOverridden}
                onCommit={(v) => onOverride(row.sku, mk, v)}
              />
            </td>
          ))}
          <td className="text-right px-2 py-1.5 text-black/85 tabular-nums font-semibold text-[11px]">
            {formatNumber(row.totalNeeded)}
          </td>
          <td className="text-right px-2 py-1.5 tabular-nums text-[11px]" style={{ color: "rgba(20,20,20,0.78)" }}>
            {formatNumber(row.estoqueBling)}
          </td>
          <td className="text-right px-2 py-1.5 tabular-nums text-[11px]" style={{ color: "rgba(161,119,34,0.85)" }}>
            {formatNumber(row.estoqueML)}
          </td>
          <td className="text-right px-2 py-1.5 tabular-nums text-[11px]" style={{ color: "rgba(21,150,93,0.90)" }}>
            {formatNumber(row.aReceber)}
          </td>
          <td
            className="text-right px-2 py-1.5 tabular-nums font-bold text-[11px]"
            style={{ color: row.pedir > 0 ? "#a17722" : "#15965d" }}
          >
            {formatNumber(row.pedir)}
          </td>
        </tr>
        );
      })}
    </>
  );
}

// ── Snapshots Panel ───────────────────────────────────────────

function SnapshotsPanel({
  snapshots,
  onDelete,
  isDeleting,
}: {
  snapshots: DemandSnapshotRow[];
  onDelete: (id: string) => void;
  isDeleting: boolean;
}) {
  if (snapshots.length === 0) {
    return (
      <div
        className="mt-3 rounded-lg px-4 py-3 text-sg-xs text-black/50"
        className="sg-card"
      >
        Nenhum cenario salvo para este periodo.
      </div>
    );
  }

  return (
    <div
      className="mt-3 rounded-lg overflow-hidden"
      className="sg-card"
    >
      {snapshots.map((snap, i) => {
        const targetCount = Object.keys(snap.targets).length;
        const skuCount = snap.sku_rows.length;
        const totalPedir = snap.sku_rows.reduce((s, r) => s + (r.pedir ?? 0), 0);
        const createdAt = new Date(snap.created_at);
        const dateStr = format(createdAt, "dd/MM/yyyy HH:mm");

        return (
          <div
            key={snap.id}
            className="flex items-center justify-between px-4 py-2.5 gap-4"
            style={{ borderBottom: i < snapshots.length - 1 ? "1px solid rgba(20,20,20,0.05)" : undefined }}
          >
            <div className="flex-1 min-w-0">
              <p className="text-sg-xs font-medium text-black/85 truncate">{snap.name}</p>
              <p className="text-[10px] text-black/50 mt-0.5">
                {dateStr} &middot; {targetCount} categoria{targetCount !== 1 ? "s" : ""} &middot; {skuCount} SKUs &middot; Pedir: {formatNumber(totalPedir)}
              </p>
            </div>
            <button
              className="text-[10px] text-red-400/60 hover:text-red-400 transition-colors px-2 py-1 rounded hover:bg-red-400/10 shrink-0"
              onClick={() => onDelete(snap.id)}
              disabled={isDeleting}
            >
              Excluir
            </button>
          </div>
        );
      })}
    </div>
  );
}
