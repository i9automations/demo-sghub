import { useMemo, useState, type ReactNode } from "react";
import { BarChart3, CheckSquare, Filter, Search, Settings, Tag, X } from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import PeriodFilter from "@/components/PeriodFilter";
import { SGKPIHero } from "@/components/sg/SGKPIHero";
import { SGKPICard } from "@/components/sg/SGKPICard";
import { formatCurrency, formatNumber, formatPercent, parseDate, SG_COLORS } from "@/lib/sg-utils";
import {
  COUPON_ATTRIBUTION_TYPES,
  COUPON_UNLINKED,
  type CouponAttributionType,
} from "@/lib/coupon-attribution";
import { cn } from "@/lib/utils";
import { useAffiliateCoupons } from "@/hooks/useAffiliateCoupons";
import type { DateRange } from "@/lib/sg-types";

const AFFILIATE_COLOR = "#22C55E";

type ConfigFilter = "all" | "unlinked" | "used";
type CategoryFilter = CouponAttributionType | "all";
type ChartMode = "separado" | "unificado";
type OriginMetricRow = ReturnType<typeof useAffiliateCoupons>["byType"][number];

interface OriginChartRow {
  name: string;
  revenue: number;
}

const UNIFIED_ORIGIN_GROUPS: Array<{
  key: string;
  label: string;
  types: CouponAttributionType[];
}> = [
  {
    key: "crm_email_vip",
    label: "CRM + E-mail MKT + VIP",
    types: ["crm", "email_marketing", "grupo_vip"],
  },
  {
    key: "afiliados_total",
    label: "Afiliados + Prospectados",
    types: ["afiliado", "afiliado_prospectado"],
  },
];

interface AffiliatesViewProps {
  range: DateRange;
  onRangeChange: (range: DateRange) => void;
}

export default function AffiliatesView({ range, onRangeChange }: AffiliatesViewProps) {
  const [tab, setTab] = useState<"dashboard" | "config">("dashboard");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ConfigFilter>("unlinked");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [selectedCoupons, setSelectedCoupons] = useState<string[]>([]);
  const [bulkAttribution, setBulkAttribution] = useState<CouponAttributionType>("afiliado");
  const affiliates = useAffiliateCoupons(range, {
    configEnabled: tab === "config",
    configSearch: search,
    configFilter: filter,
    configAttributionType: categoryFilter,
  });

  function clearSelection() {
    setSelectedCoupons([]);
  }

  function handleTabChange(nextTab: "dashboard" | "config") {
    setTab(nextTab);
    if (nextTab !== "config") clearSelection();
  }

  function handleSearchChange(value: string) {
    setSearch(value);
    clearSelection();
  }

  function handleFilterChange(value: ConfigFilter) {
    setFilter(value);
    if (value === "unlinked" && categoryFilter !== "all" && categoryFilter !== COUPON_UNLINKED) {
      setCategoryFilter("all");
    }
    clearSelection();
  }

  function handleCategoryFilterChange(value: CategoryFilter) {
    setCategoryFilter(value);
    if (filter === "unlinked" && value !== "all" && value !== COUPON_UNLINKED) {
      setFilter("all");
    }
    clearSelection();
  }

  async function handleAttributionChange(coupon: string, value: string) {
    try {
      const result = await affiliates.saveCouponAttribution({
        coupon,
        attributionType: value as CouponAttributionType,
      });
      toast.success(result.localOnly ? "Vinculo salvo localmente" : "Vinculo salvo");
    } catch (error: any) {
      toast.error(`Erro ao salvar vinculo: ${error.message ?? "tente novamente"}`);
    }
  }

  async function handleBulkAttributionChange(coupons: string[], attributionType: CouponAttributionType) {
    if (coupons.length === 0) return;

    try {
      const result = await affiliates.saveCouponAttributions({ coupons, attributionType });
      clearSelection();
      toast.success(`${formatNumber(result.count)} cupom${result.count !== 1 ? "s" : ""} categorizado${result.count !== 1 ? "s" : ""}`);
    } catch (error: any) {
      toast.error(`Erro ao salvar em massa: ${error.message ?? "tente novamente"}`);
    }
  }

  if (affiliates.isLoading) {
    return (
      <AffiliateShell range={range} onRangeChange={onRangeChange} tab={tab} onTabChange={handleTabChange}>
        <div className="space-y-3">
          <Skeleton className="h-[92px] rounded-xl" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <Skeleton className="h-[72px] rounded-xl" />
            <Skeleton className="h-[72px] rounded-xl" />
            <Skeleton className="h-[72px] rounded-xl" />
          </div>
          <Skeleton className="h-[320px] rounded-xl" />
        </div>
      </AffiliateShell>
    );
  }

  return (
    <AffiliateShell range={range} onRangeChange={onRangeChange} tab={tab} onTabChange={handleTabChange}>
      {!affiliates.tableAvailable && (
        <div className="mb-4 rounded-lg border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-sg-xs text-amber-100">
          A tabela de vinculos no Supabase ainda nao existe neste ambiente. Alteracoes feitas aqui ficam salvas localmente neste navegador.
        </div>
      )}

      {tab === "dashboard" ? (
        <DashboardTab affiliates={affiliates} />
      ) : (
        <ConfigTab
          rows={affiliates.configCoupons}
          totalRows={affiliates.configTotalRows}
          search={search}
          onSearchChange={handleSearchChange}
          filter={filter}
          onFilterChange={handleFilterChange}
          categoryFilter={categoryFilter}
          onCategoryFilterChange={handleCategoryFilterChange}
          onAttributionChange={handleAttributionChange}
          selectedCoupons={selectedCoupons}
          onSelectedCouponsChange={setSelectedCoupons}
          bulkAttribution={bulkAttribution}
          onBulkAttributionChange={setBulkAttribution}
          onBulkApply={handleBulkAttributionChange}
          isSaving={affiliates.isSaving}
        />
      )}
    </AffiliateShell>
  );
}

function AffiliateShell({
  range,
  onRangeChange,
  tab,
  onTabChange,
  children,
}: {
  range: DateRange;
  onRangeChange: (range: DateRange) => void;
  tab: "dashboard" | "config";
  onTabChange: (tab: "dashboard" | "config") => void;
  children: ReactNode;
}) {
  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
      <div className="flex-1 min-w-0 overflow-auto sg-scroll p-4 lg:p-8 max-w-[1400px]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 lg:mb-8">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-sg-text-primary">Afiliados</h1>
            <p className="text-sg-sm mt-1 text-sg-text-tertiary">
              Faturamento atribuido por cupons do site
            </p>
          </div>
          <PeriodFilter value={range} onChange={onRangeChange} />
        </div>

        <div className="flex gap-1 mb-4 p-1 rounded-lg bg-sg-active-bg w-fit">
          <button
            onClick={() => onTabChange("dashboard")}
            className={cn(
              "inline-flex items-center gap-2 px-4 py-1.5 rounded-md text-sg-xs font-semibold transition-all",
              tab === "dashboard" ? "bg-sg-active-bg text-sg-text-primary" : "text-sg-text-tertiary hover:text-sg-text-secondary",
            )}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Dashboard
          </button>
          <button
            onClick={() => onTabChange("config")}
            className={cn(
              "inline-flex items-center gap-2 px-4 py-1.5 rounded-md text-sg-xs font-semibold transition-all",
              tab === "config" ? "bg-sg-active-bg text-sg-text-primary" : "text-sg-text-tertiary hover:text-sg-text-secondary",
            )}
          >
            <Settings className="h-3.5 w-3.5" />
            Configuracao
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}

function DashboardTab({ affiliates }: { affiliates: ReturnType<typeof useAffiliateCoupons> }) {
  const [chartMode, setChartMode] = useState<ChartMode>("separado");
  const summary = affiliates.summary;
  const topTypes = affiliates.byType.filter((row) => row.attributionType !== COUPON_UNLINKED);
  const chartRows = chartMode === "unificado"
    ? buildUnifiedOriginRows(topTypes)
    : buildSeparateOriginRows(topTypes);

  return (
    <>
      <div className="mb-2">
        <SGKPIHero
          label="Faturamento atribuido"
          value={formatCurrency(summary.attributedRevenue)}
          channelColor={AFFILIATE_COLOR}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-2">
        <SGKPICard
          label="Pedidos atribuidos"
          value={formatNumber(summary.attributedOrders)}
          subtitle={`${formatNumber(summary.couponsInPeriod)} cupons no periodo`}
        />
        <SGKPICard
          label="Cancelados"
          value={formatCurrency(summary.cancelledRevenue)}
          subtitle={`${formatNumber(summary.cancelledOrders)} pedido${summary.cancelledOrders !== 1 ? "s" : ""}`}
        />
        <SGKPICard
          label="Desconto"
          value={formatCurrency(summary.attributedDiscount)}
          subtitle="cupons vinculados"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-6">
        <SGKPICard
          label="Faturamento com cupom"
          value={formatCurrency(summary.totalCouponRevenue)}
          subtitle="inclui sem vinculo"
        />
        <SGKPICard
          label="Sem vinculo"
          value={formatCurrency(summary.unlinkedRevenue)}
          subtitle={`${formatNumber(summary.unlinkedCouponCount)} cupons`}
        />
        <SGKPICard
          label="Cupons vinculados"
          value={formatNumber(summary.linkedCouponCount)}
          subtitle="catalogo + configuracao"
        />
      </div>

      <div className="rounded-xl border bg-sg-surface border-sg-border p-4 lg:p-5 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <h3 className="text-sg-sm font-semibold text-sg-text-primary">Faturamento por origem</h3>
          <div className="flex gap-1 p-1 rounded-lg bg-sg-active-bg w-fit">
            <button
              type="button"
              onClick={() => setChartMode("separado")}
              className={cn(
                "px-3 py-1.5 rounded-md text-[11px] font-semibold transition-all",
                chartMode === "separado" ? "bg-sg-active-bg text-sg-text-primary" : "text-sg-text-tertiary hover:text-sg-text-secondary",
              )}
            >
              Separado
            </button>
            <button
              type="button"
              onClick={() => setChartMode("unificado")}
              className={cn(
                "px-3 py-1.5 rounded-md text-[11px] font-semibold transition-all",
                chartMode === "unificado" ? "bg-sg-active-bg text-sg-text-primary" : "text-sg-text-tertiary hover:text-sg-text-secondary",
              )}
            >
              Unificado
            </button>
          </div>
        </div>
        <div className="h-[280px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartRows} margin={{ top: 8, right: 8, left: 0, bottom: 32 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(20,20,20,0.08)" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: SG_COLORS.textTertiary, fontSize: 10 }}
                angle={-18}
                textAnchor="end"
                height={54}
              />
              <YAxis tick={{ fill: SG_COLORS.textTertiary, fontSize: 10 }} tickFormatter={(v) => `${Number(v) / 1000}k`} />
              <Tooltip
                cursor={{ fill: "var(--sg-hover-bg)" }}
                contentStyle={{ background: "rgb(var(--sg-surface))", border: "1px solid var(--sg-border)", borderRadius: 8 }}
                formatter={(value: number) => [formatCurrency(value), "Faturamento"]}
              />
              <Bar dataKey="revenue" fill={AFFILIATE_COLOR} radius={[4, 4, 0, 0]} maxBarSize={44} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <BreakdownTable rows={affiliates.byType} totalRevenue={summary.attributedRevenue} />
        <CouponTable rows={affiliates.byCoupon} />
      </div>
    </>
  );
}

function buildSeparateOriginRows(rows: OriginMetricRow[]): OriginChartRow[] {
  return rows.map((row) => ({
    name: row.label,
    revenue: row.paidRevenue,
  }));
}

function buildUnifiedOriginRows(rows: OriginMetricRow[]): OriginChartRow[] {
  const usedTypes = new Set<CouponAttributionType>();
  const groupedRows = UNIFIED_ORIGIN_GROUPS.map((group) => {
    group.types.forEach((type) => usedTypes.add(type));
    const revenue = rows
      .filter((row) => group.types.includes(row.attributionType))
      .reduce((total, row) => total + row.paidRevenue, 0);

    return {
      name: group.label,
      revenue,
    };
  });
  const remainingRows = rows
    .filter((row) => !usedTypes.has(row.attributionType))
    .map((row) => ({
      name: row.label,
      revenue: row.paidRevenue,
    }));

  return [...groupedRows, ...remainingRows]
    .filter((row) => row.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue);
}

function BreakdownTable({
  rows,
  totalRevenue,
}: {
  rows: ReturnType<typeof useAffiliateCoupons>["byType"];
  totalRevenue: number;
}) {
  return (
    <div className="h-[460px] rounded-xl border overflow-hidden bg-sg-surface border-sg-border flex flex-col">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-sg-border shrink-0">
        <h3 className="text-sg-sm font-semibold text-sg-text-primary">Resumo por origem</h3>
      </div>
      <div className="flex-1 overflow-auto sg-scroll">
        <table className="w-full text-sg-xs">
          <thead>
            <tr className="bg-sg-surface-header sticky top-0 z-[1]">
              <th className="text-left px-5 py-3 font-semibold text-sg-text-primary">Origem</th>
              <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Faturamento</th>
              <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">%</th>
              <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Pedidos</th>
              <th className="text-right px-5 py-3 font-semibold text-sg-text-primary">Cancelados</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-sg-text-tertiary">Nenhum cupom no periodo</td>
              </tr>
            ) : rows.map((row, index) => {
              const pct = totalRevenue > 0 && row.attributionType !== COUPON_UNLINKED
                ? (row.paidRevenue / totalRevenue) * 100
                : 0;
              return (
                <tr
                  key={row.attributionType}
                  className={cn("border-b border-sg-border-subtle", index % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt")}
                >
                  <td className="px-5 py-3 font-medium text-sg-text-primary">{row.label}</td>
                  <td className="px-3 py-3 text-right text-sg-text-primary tabular-nums">{formatCurrency(row.paidRevenue)}</td>
                  <td className="px-3 py-3 text-right text-sg-text-secondary tabular-nums">{formatPercent(pct)}</td>
                  <td className="px-3 py-3 text-right text-sg-text-secondary tabular-nums">{formatNumber(row.paidOrders)}</td>
                  <td className="px-5 py-3 text-right text-sg-text-secondary tabular-nums">{formatCurrency(row.cancelledRevenue)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CouponTable({ rows }: { rows: ReturnType<typeof useAffiliateCoupons>["byCoupon"] }) {
  return (
    <div className="h-[460px] rounded-xl border overflow-hidden bg-sg-surface border-sg-border flex flex-col">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-sg-border shrink-0">
        <h3 className="text-sg-sm font-semibold text-sg-text-primary">Cupons no periodo</h3>
      </div>
      <div className="flex-1 overflow-auto sg-scroll">
        <table className="w-full text-sg-xs">
          <thead>
            <tr className="bg-sg-surface-header sticky top-0 z-[1]">
              <th className="text-left px-5 py-3 font-semibold text-sg-text-primary">Cupom</th>
              <th className="text-left px-3 py-3 font-semibold text-sg-text-primary">Origem</th>
              <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Faturamento</th>
              <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Pedidos</th>
              <th className="text-right px-5 py-3 font-semibold text-sg-text-primary">Cancelados</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-sg-text-tertiary">Nenhum cupom no periodo</td>
              </tr>
            ) : rows.map((row, index) => (
              <tr
                key={row.coupon}
                className={cn("border-b border-sg-border-subtle", index % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt")}
              >
                <td className="px-5 py-3 font-medium text-sg-text-primary">{row.coupon}</td>
                <td className="px-3 py-3 text-sg-text-secondary">{row.label}</td>
                <td className="px-3 py-3 text-right text-sg-text-primary tabular-nums">{formatCurrency(row.paidRevenue)}</td>
                <td className="px-3 py-3 text-right text-sg-text-secondary tabular-nums">{formatNumber(row.paidOrders)}</td>
                <td className="px-5 py-3 text-right text-sg-text-secondary tabular-nums">{formatCurrency(row.cancelledRevenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ConfigTab({
  rows,
  totalRows,
  search,
  onSearchChange,
  filter,
  onFilterChange,
  categoryFilter,
  onCategoryFilterChange,
  onAttributionChange,
  selectedCoupons,
  onSelectedCouponsChange,
  bulkAttribution,
  onBulkAttributionChange,
  onBulkApply,
  isSaving,
}: {
  rows: ReturnType<typeof useAffiliateCoupons>["configCoupons"];
  totalRows: number;
  search: string;
  onSearchChange: (value: string) => void;
  filter: ConfigFilter;
  onFilterChange: (value: ConfigFilter) => void;
  categoryFilter: CategoryFilter;
  onCategoryFilterChange: (value: CategoryFilter) => void;
  onAttributionChange: (coupon: string, value: string) => void;
  selectedCoupons: string[];
  onSelectedCouponsChange: (coupons: string[]) => void;
  bulkAttribution: CouponAttributionType;
  onBulkAttributionChange: (value: CouponAttributionType) => void;
  onBulkApply: (coupons: string[], attributionType: CouponAttributionType) => void;
  isSaving: boolean;
}) {
  const selectedSet = useMemo(() => new Set(selectedCoupons), [selectedCoupons]);
  const visibleCoupons = useMemo(() => rows.map((row) => row.coupon), [rows]);
  const selectedVisibleCount = visibleCoupons.filter((coupon) => selectedSet.has(coupon)).length;
  const allVisibleSelected = visibleCoupons.length > 0 && selectedVisibleCount === visibleCoupons.length;

  function handleToggleVisible(checked: boolean) {
    if (checked) {
      onSelectedCouponsChange(Array.from(new Set([...selectedCoupons, ...visibleCoupons])));
      return;
    }

    const visibleSet = new Set(visibleCoupons);
    onSelectedCouponsChange(selectedCoupons.filter((coupon) => !visibleSet.has(coupon)));
  }

  function handleToggleCoupon(coupon: string, checked: boolean) {
    if (checked) {
      onSelectedCouponsChange(Array.from(new Set([...selectedCoupons, coupon])));
      return;
    }

    onSelectedCouponsChange(selectedCoupons.filter((selectedCoupon) => selectedCoupon !== coupon));
  }

  return (
    <div className="rounded-xl border overflow-hidden bg-sg-surface border-sg-border">
      <div className="flex flex-col lg:flex-row lg:items-center gap-3 px-5 py-4 border-b border-sg-border">
        <div className="flex items-center gap-2">
          <Tag className="h-4 w-4 text-sg-text-secondary" />
          <h3 className="text-sg-sm font-semibold text-sg-text-primary">Configuracao de cupons</h3>
          <span className="text-sg-xs text-sg-text-tertiary">{formatNumber(totalRows)} cupons</span>
        </div>
        <div className="lg:ml-auto flex flex-col sm:flex-row gap-2">
          <label className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-sg-text-tertiary" />
            <input
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Buscar cupom"
              className="h-9 w-full sm:w-72 rounded-md border border-sg-border bg-sg-hover-bg pl-9 pr-3 text-sg-xs text-sg-text-primary outline-none focus:border-sg-border"
            />
          </label>
          <select
            value={filter}
            onChange={(event) => onFilterChange(event.target.value as ConfigFilter)}
            className="h-9 rounded-md border border-sg-border bg-sg-surface px-3 text-sg-xs text-sg-text-primary outline-none focus:border-sg-border"
          >
            <option value="unlinked">Sem vinculo</option>
            <option value="used">Usados em pedidos</option>
            <option value="all">Todos</option>
          </select>
          <label className="relative">
            <Filter className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-sg-text-tertiary" />
            <select
              value={categoryFilter}
              onChange={(event) => onCategoryFilterChange(event.target.value as CategoryFilter)}
              className="h-9 rounded-md border border-sg-border bg-sg-surface pl-9 pr-3 text-sg-xs text-sg-text-primary outline-none focus:border-sg-border"
            >
              <option value="all">Todas as categorias</option>
              {COUPON_ATTRIBUTION_TYPES.map((type) => (
                <option key={type.value} value={type.value}>{type.label}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center gap-3 px-5 py-3 border-b border-sg-border bg-sg-surface-alt/60">
        <div className="flex items-center gap-2 text-sg-xs text-sg-text-secondary">
          <CheckSquare className="h-3.5 w-3.5 text-sg-text-tertiary" />
          <span>
            <span className="font-semibold text-sg-text-primary">{formatNumber(selectedCoupons.length)}</span> selecionado{selectedCoupons.length !== 1 ? "s" : ""}
          </span>
        </div>
        <div className="lg:ml-auto flex flex-col sm:flex-row gap-2">
          <select
            value={bulkAttribution}
            onChange={(event) => onBulkAttributionChange(event.target.value as CouponAttributionType)}
            disabled={isSaving}
            className="h-9 rounded-md border border-sg-border bg-sg-surface px-3 text-sg-xs text-sg-text-primary outline-none focus:border-sg-border disabled:opacity-50"
          >
            {COUPON_ATTRIBUTION_TYPES.map((type) => (
              <option key={type.value} value={type.value}>{type.label}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={selectedCoupons.length === 0 || isSaving}
            onClick={() => onBulkApply(selectedCoupons, bulkAttribution)}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-3 text-sg-xs font-semibold text-emerald-100 transition hover:bg-emerald-400/15 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Aplicar categoria
          </button>
          <button
            type="button"
            disabled={selectedCoupons.length === 0 || isSaving}
            onClick={() => onSelectedCouponsChange([])}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-sg-border bg-sg-active-bg px-3 text-sg-xs font-semibold text-sg-text-secondary transition hover:text-sg-text-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
            Limpar
          </button>
        </div>
      </div>

      <div className="overflow-x-auto sg-scroll">
        <table className="w-full text-sg-xs">
          <thead>
            <tr className="bg-sg-surface-header sticky top-0 z-[1]">
              <th className="w-10 px-5 py-3">
                <input
                  type="checkbox"
                  aria-label="Selecionar cupons visiveis"
                  checked={allVisibleSelected}
                  disabled={rows.length === 0 || isSaving}
                  onChange={(event) => handleToggleVisible(event.target.checked)}
                  className="h-4 w-4 rounded border-sg-border bg-sg-surface accent-emerald-500"
                />
              </th>
              <th className="text-left px-5 py-3 font-semibold text-sg-text-primary">Cupom</th>
              <th className="text-left px-3 py-3 font-semibold text-sg-text-primary">Vinculo</th>
              <th className="text-left px-3 py-3 font-semibold text-sg-text-primary">Origem</th>
              <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Faturamento</th>
              <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Pedidos</th>
              <th className="text-right px-5 py-3 font-semibold text-sg-text-primary">Ultimo uso</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-sg-text-tertiary">Nenhum cupom encontrado</td>
              </tr>
            ) : rows.map((row, index) => (
              <tr
                key={row.coupon}
                className={cn("border-b border-sg-border-subtle", index % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt")}
              >
                <td className="px-5 py-3">
                  <input
                    type="checkbox"
                    aria-label={`Selecionar cupom ${row.coupon}`}
                    checked={selectedSet.has(row.coupon)}
                    disabled={isSaving}
                    onChange={(event) => handleToggleCoupon(row.coupon, event.target.checked)}
                    className="h-4 w-4 rounded border-sg-border bg-sg-surface accent-emerald-500"
                  />
                </td>
                <td className="px-5 py-3">
                  <p className="font-semibold text-sg-text-primary">{row.coupon}</p>
                  {!row.seenInOrders && <p className="text-[10px] text-sg-text-tertiary">catalogo importado</p>}
                </td>
                <td className="px-3 py-3 min-w-[220px]">
                  <select
                    value={row.attributionType}
                    disabled={isSaving}
                    onChange={(event) => onAttributionChange(row.coupon, event.target.value)}
                    className="h-9 w-full rounded-md border border-sg-border bg-sg-surface px-3 text-sg-xs text-sg-text-primary outline-none focus:border-sg-border disabled:opacity-50"
                  >
                    {COUPON_ATTRIBUTION_TYPES.map((type) => (
                      <option key={type.value} value={type.value}>{type.label}</option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-3 text-sg-text-secondary">{formatSource(row.source)}</td>
                <td className="px-3 py-3 text-right text-sg-text-primary tabular-nums">{formatCurrency(row.paidRevenue)}</td>
                <td className="px-3 py-3 text-right text-sg-text-secondary tabular-nums">{formatNumber(row.paidOrders)}</td>
                <td className="px-5 py-3 text-right text-sg-text-secondary tabular-nums">{formatLastSeen(row.lastSeen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length >= 300 && (
        <div className="px-5 py-3 text-[11px] text-sg-text-tertiary border-t border-sg-border">
          Mostrando os primeiros 300 resultados. Use a busca para refinar.
        </div>
      )}
    </div>
  );
}

function formatSource(source: string) {
  if (source === "planilha") return "Planilha";
  if (source === "manual") return "Manual";
  if (source === "automatico") return "Automatico";
  if (source === "local") return "Local";
  if (source === "pedido") return "Pedido";
  return source || "-";
}

function formatLastSeen(value: string | null) {
  if (!value) return "-";
  try {
    return parseDate(value).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" });
  } catch {
    return value.slice(0, 10);
  }
}
