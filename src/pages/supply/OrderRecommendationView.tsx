import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { format, addMonths, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { ArrowRight, AlertTriangle, Plane, ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useDemandPlanning, type DemandSkuRow } from "@/hooks/useDemandPlanning";
import { useDemandTargets, useDemandOverrides, useAllDemandSnapshots, useDeleteDemandSnapshot, type DemandSnapshotRow } from "@/hooks/useDemandTargets";
import { usePurchaseOrders } from "@/hooks/usePurchaseOrders";
import { useSkuKits } from "@/hooks/useSkuKits";
import { useSkuCostWithKits } from "@/hooks/useSkuCost";
import { SUBCATEGORIA_TO_CATEGORIA } from "@/hooks/useSkuCategories";
import { formatCurrency, formatNumber } from "@/lib/sg-utils";
import { SGKPICard } from "@/components/sg/SGKPICard";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import GlassCard from "@/components/GlassCard";

// 6 months = lead time (3 produzir + 3 entregar). Fixed horizon for this view.
const RECOMMENDATION_HORIZON_MONTHS = 6;

function formatMonth(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(y, m - 1, 1);
  const label = format(d, "MMM yyyy", { locale: ptBR });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export default function OrderRecommendationView() {
  const [, setSearchParams] = useSearchParams();
  const [showAll, setShowAll] = useState(false);
  const [snapshotsExpanded, setSnapshotsExpanded] = useState(false);

  // Fixed 6-month horizon starting from the current month.
  const { periodStart, periodEnd } = useMemo(() => {
    const today = new Date();
    const start = format(today, "yyyy-MM");
    const end = format(addMonths(today, RECOMMENDATION_HORIZON_MONTHS - 1), "yyyy-MM");
    return { periodStart: start, periodEnd: end };
  }, []);

  const targets = useDemandTargets(periodStart, periodEnd);
  const overrides = useDemandOverrides(periodStart, periodEnd);
  const snapshots = useAllDemandSnapshots();
  const deleteSnapshot = useDeleteDemandSnapshot();
  const purchaseOrders = usePurchaseOrders();
  const kits = useSkuKits();
  const costMap = useSkuCostWithKits(purchaseOrders.data ?? [], kits.data);

  const handleDeleteSnapshot = (id: string, name: string) => {
    if (!window.confirm(`Excluir a projecao "${name}"? Esta acao nao pode ser desfeita.`)) return;
    deleteSnapshot.mutate(id, {
      onSuccess: () => toast.success("Projecao excluida"),
      onError: () => toast.error("Erro ao excluir projecao"),
    });
  };

  const demand = useDemandPlanning({
    revenueTargets: targets.data ?? new Map(),
    periodStart,
    periodEnd,
    overrides: overrides.data ?? new Map(),
  });

  const isLoading =
    demand.isLoading ||
    targets.isLoading ||
    overrides.isLoading ||
    purchaseOrders.isLoading ||
    kits.isLoading;

  // Totals + KPIs
  const totals = useMemo(() => {
    const skusWithPedir = demand.skuRows.filter((r) => r.pedir > 0);
    const totalPedir = skusWithPedir.reduce((s, r) => s + r.pedir, 0);
    const totalCost = skusWithPedir.reduce((s, r) => {
      const avgCost = costMap.get(r.sku)?.weightedAvgCost ?? 0;
      return s + r.pedir * avgCost;
    }, 0);
    const stockoutCount = demand.skuRows.filter((r) => r.stockoutRisk).length;
    const airFreightCount = demand.skuRows.filter((r) => r.airFreightRisk).length;
    return {
      skusToOrderCount: skusWithPedir.length,
      totalPedir,
      totalCost,
      stockoutCount,
      airFreightCount,
    };
  }, [demand.skuRows, costMap]);

  // Group by subcategoria (sorted by total pedir desc, then by volume)
  const groups = useMemo(() => {
    const visibleRows = showAll
      ? demand.skuRows
      : demand.skuRows.filter((r) => r.pedir > 0);

    const bySubcat = new Map<string, DemandSkuRow[]>();
    for (const row of visibleRows) {
      const list = bySubcat.get(row.subcategoria) ?? [];
      list.push(row);
      bySubcat.set(row.subcategoria, list);
    }

    return Array.from(bySubcat.entries())
      .map(([subcat, rows]) => {
        const subtotalPedir = rows.reduce((s, r) => s + r.pedir, 0);
        const subtotalNeed  = rows.reduce((s, r) => s + r.totalNeeded, 0);
        const subtotalStock = rows.reduce((s, r) => s + r.estoqueAtual, 0);
        const subtotalAReceber = rows.reduce((s, r) => s + r.aReceber, 0);
        const subtotalCost = rows.reduce((s, r) => {
          const avgCost = costMap.get(r.sku)?.weightedAvgCost ?? 0;
          return s + r.pedir * avgCost;
        }, 0);
        return {
          subcat,
          categoria: SUBCATEGORIA_TO_CATEGORIA[subcat] ?? subcat,
          rows: rows.sort((a, b) => b.pedir - a.pedir),
          subtotalPedir,
          subtotalNeed,
          subtotalStock,
          subtotalAReceber,
          subtotalCost,
        };
      })
      .sort((a, b) => b.subtotalPedir - a.subtotalPedir);
  }, [demand.skuRows, showAll, costMap]);

  const hasAnyTargets = (targets.data?.size ?? 0) > 0;

  return (
    <div className="flex-1 min-w-0 overflow-auto p-4 lg:p-8">
      {/* Header */}
      <div className="mb-6 lg:mb-8 flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-sg-text-primary">
            Recomendacao de Pedidos
          </h1>
          <p className="text-sg-sm mt-1 text-sg-text-tertiary">
            Horizonte fixo de {RECOMMENDATION_HORIZON_MONTHS} meses ({formatMonth(periodStart)} a {formatMonth(periodEnd)}) &middot;
            lead time 3m producao + 3m entrega
          </p>
        </div>
        <button
          onClick={() => setSearchParams({ view: "demanda" }, { replace: true })}
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sg-xs font-medium border border-[#C8A960]/40 text-[#C8A960] hover:bg-[#C8A960]/10 transition-colors"
        >
          Editar projecao
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Saved projections (snapshot history) */}
      <SnapshotsPanel
        snapshots={snapshots.data ?? []}
        isLoading={snapshots.isLoading}
        expanded={snapshotsExpanded}
        onToggle={() => setSnapshotsExpanded((p) => !p)}
        onOpenInDemanda={() => setSearchParams({ view: "demanda" }, { replace: true })}
        onDelete={handleDeleteSnapshot}
        isDeleting={deleteSnapshot.isPending}
        deletingId={deleteSnapshot.variables ?? null}
      />

      {isLoading ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl bg-white/[0.08]" />
            ))}
          </div>
          <Skeleton className="h-[400px] rounded-xl bg-white/[0.08]" />
        </>
      ) : !hasAnyTargets ? (
        <GlassCard variant="solid" className="p-8 text-center">
          <p className="text-sg-sm text-sg-text-secondary">
            Nenhum target de receita definido para o periodo.
          </p>
          <p className="text-sg-xs text-sg-text-tertiary mt-2">
            Configure os targets na aba <strong>Demanda</strong> para ver recomendacoes de pedido.
          </p>
          <button
            onClick={() => setSearchParams({ view: "demanda" }, { replace: true })}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sg-xs font-medium bg-[#C8A960]/15 text-[#C8A960] border border-[#C8A960]/60 hover:bg-[#C8A960]/25 transition-colors"
          >
            Abrir Demanda
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </GlassCard>
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <SGKPICard
              label="Total a pedir"
              value={formatNumber(totals.totalPedir)}
              subtitle={`${totals.skusToOrderCount} SKU${totals.skusToOrderCount === 1 ? "" : "s"}`}
            />
            <SGKPICard
              label="Custo estimado"
              value={formatCurrency(totals.totalCost)}
              subtitle="Baseado em custo medio"
            />
            <SGKPICard
              label="Risco de ruptura"
              value={formatNumber(totals.stockoutCount)}
              subtitle="Cobertura < 30d com pedir > 0"
              isNegative={totals.stockoutCount > 0}
            />
            <SGKPICard
              label="Precisam de aereo"
              value={formatNumber(totals.airFreightCount)}
              subtitle="Sem PO e cob. < lead time"
              isNegative={totals.airFreightCount > 0}
            />
          </div>

          {/* Filter toggle */}
          <div className="flex items-center justify-between mb-3">
            <p className="text-sg-xs text-sg-text-tertiary">
              {showAll
                ? `Mostrando todos os ${demand.skuRows.length} SKUs do planejamento`
                : `Mostrando ${totals.skusToOrderCount} SKUs que precisam ser pedidos`}
            </p>
            <label className="flex items-center gap-2 cursor-pointer">
              <Switch
                checked={showAll}
                onCheckedChange={setShowAll}
                className="data-[state=checked]:bg-[#C8A960]"
              />
              <span className="text-sg-xs text-sg-text-secondary whitespace-nowrap">
                Mostrar todos
              </span>
            </label>
          </div>

          {/* Table */}
          <GlassCard variant="solid" className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sg-xs">
                <thead>
                  <tr style={{ background: "#222222", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                    <th className="text-left px-3.5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap min-w-[120px]">SKU</th>
                    <th className="text-left px-3.5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Produto</th>
                    <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Projecao 6m</th>
                    <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Estoque</th>
                    <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">A Receber</th>
                    <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-[#C8A960] uppercase tracking-[0.10em] whitespace-nowrap">Pedir</th>
                    <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Custo est.</th>
                    <th className="text-center px-3.5 py-2.5 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Alertas</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.length === 0 && (
                    <tr>
                      <td colSpan={8} className="text-center py-8 text-sg-text-tertiary">
                        Nenhum SKU precisa de pedido no momento. Estoque + POs cobrem a demanda.
                      </td>
                    </tr>
                  )}
                  {groups.map(({ subcat, categoria, rows, subtotalPedir, subtotalNeed, subtotalStock, subtotalAReceber, subtotalCost }) => (
                    <GroupBlock
                      key={subcat}
                      subcat={subcat}
                      categoria={categoria}
                      rows={rows}
                      subtotalPedir={subtotalPedir}
                      subtotalNeed={subtotalNeed}
                      subtotalStock={subtotalStock}
                      subtotalAReceber={subtotalAReceber}
                      subtotalCost={subtotalCost}
                      costMap={costMap}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </>
      )}
    </div>
  );
}

// ── Subcategory group block ───────────────────────────────────

interface GroupBlockProps {
  subcat: string;
  categoria: string;
  rows: DemandSkuRow[];
  subtotalPedir: number;
  subtotalNeed: number;
  subtotalStock: number;
  subtotalAReceber: number;
  subtotalCost: number;
  costMap: Map<string, { weightedAvgCost: number }>;
}

function GroupBlock({
  subcat,
  categoria,
  rows,
  subtotalPedir,
  subtotalNeed,
  subtotalStock,
  subtotalAReceber,
  subtotalCost,
  costMap,
}: GroupBlockProps) {
  return (
    <>
      {/* Subcategory subtotal header */}
      <tr style={{ background: "#1a1a1a", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
        <td className="px-3.5 py-2 font-semibold text-sg-text-primary text-sg-xs" colSpan={2}>
          {subcat}
          <span className="ml-2 text-sg-text-tertiary font-normal">· {categoria}</span>
        </td>
        <td className="text-right px-3.5 py-2 text-sg-xs text-sg-text-secondary tabular-nums">{formatNumber(subtotalNeed)}</td>
        <td className="text-right px-3.5 py-2 text-sg-xs text-sg-text-secondary tabular-nums">{formatNumber(subtotalStock)}</td>
        <td className="text-right px-3.5 py-2 text-sg-xs text-sg-text-secondary tabular-nums">{formatNumber(subtotalAReceber)}</td>
        <td className="text-right px-3.5 py-2 text-sg-xs font-bold text-[#C8A960] tabular-nums">{formatNumber(subtotalPedir)}</td>
        <td className="text-right px-3.5 py-2 text-sg-xs text-sg-text-secondary tabular-nums">{formatCurrency(subtotalCost)}</td>
        <td />
      </tr>
      {/* SKU rows */}
      {rows.map((row, i) => {
        const avgCost = costMap.get(row.sku)?.weightedAvgCost ?? 0;
        const estCost = row.pedir * avgCost;
        return (
          <tr
            key={row.sku}
            className={`border-b border-sg-border-subtle ${i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"}`}
          >
            <td className="px-3.5 py-2 font-medium text-sg-text-primary whitespace-nowrap">{row.sku}</td>
            <td className="px-3.5 py-2 text-sg-text-secondary truncate max-w-[240px]">{row.productName}</td>
            <td className="text-right px-3.5 py-2 text-sg-text-secondary tabular-nums">{formatNumber(row.totalNeeded)}</td>
            <td className="text-right px-3.5 py-2 text-sg-text-secondary tabular-nums">{formatNumber(row.estoqueAtual)}</td>
            <td className="text-right px-3.5 py-2 text-sg-text-secondary tabular-nums">{formatNumber(row.aReceber)}</td>
            <td className="text-right px-3.5 py-2 font-semibold tabular-nums" style={{ color: row.pedir > 0 ? "#C8A960" : "rgba(255,255,255,0.30)" }}>
              {formatNumber(row.pedir)}
            </td>
            <td className="text-right px-3.5 py-2 text-sg-text-tertiary tabular-nums">
              {estCost > 0 ? formatCurrency(estCost) : "—"}
            </td>
            <td className="text-center px-3.5 py-2">
              <div className="flex items-center justify-center gap-1">
                {row.stockoutRisk && (
                  <span title="Risco de ruptura (cobertura < 30d)" className="inline-flex items-center gap-0.5 text-sg-danger">
                    <AlertTriangle className="w-3 h-3" />
                  </span>
                )}
                {row.airFreightRisk && (
                  <span title="Pode precisar aereo (sem PO, cobertura < lead time)" className="inline-flex items-center gap-0.5 text-sg-warning">
                    <Plane className="w-3 h-3" />
                  </span>
                )}
                {!row.stockoutRisk && !row.airFreightRisk && (
                  <span className="text-sg-text-tertiary">—</span>
                )}
              </div>
            </td>
          </tr>
        );
      })}
    </>
  );
}

// ── Saved snapshots panel ─────────────────────────────────────

interface SnapshotsPanelProps {
  snapshots: DemandSnapshotRow[];
  isLoading: boolean;
  expanded: boolean;
  onToggle: () => void;
  onOpenInDemanda: () => void;
  onDelete: (id: string, name: string) => void;
  isDeleting: boolean;
  deletingId: string | null;
}

function SnapshotsPanel({
  snapshots,
  isLoading,
  expanded,
  onToggle,
  onOpenInDemanda,
  onDelete,
  isDeleting,
  deletingId,
}: SnapshotsPanelProps) {
  if (isLoading) {
    return <Skeleton className="h-14 rounded-lg bg-white/[0.05] mb-4" />;
  }

  if (snapshots.length === 0) {
    return null;
  }

  return (
    <div className="mb-4 rounded-lg border border-sg-border-subtle" style={{ background: "#161616" }}>
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-white/5 transition-colors rounded-lg"
      >
        <div className="flex items-center gap-2">
          <span className="text-sg-xs font-semibold text-sg-text-primary">
            Projecoes Salvas
          </span>
          <span className="text-sg-xs text-sg-text-tertiary">
            ({snapshots.length} salva{snapshots.length === 1 ? "" : "s"})
          </span>
        </div>
        {expanded
          ? <ChevronUp className="w-4 h-4 text-sg-text-tertiary" />
          : <ChevronDown className="w-4 h-4 text-sg-text-tertiary" />
        }
      </button>

      {expanded && (
        <div className="border-t border-sg-border-subtle">
          <div className="overflow-x-auto">
            <table className="w-full text-sg-xs">
              <thead>
                <tr style={{ background: "#1a1a1a" }}>
                  <th className="text-left px-4 py-2 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Nome</th>
                  <th className="text-left px-4 py-2 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Periodo</th>
                  <th className="text-left px-4 py-2 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Criado em</th>
                  <th className="text-right px-4 py-2 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">SKUs</th>
                  <th className="text-right px-4 py-2 text-[8px] font-semibold text-white/30 uppercase tracking-[0.10em] whitespace-nowrap">Total pedir</th>
                  <th className="w-10 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {snapshots.map((snap, i) => {
                  const rows = Array.isArray(snap.sku_rows) ? snap.sku_rows : [];
                  const totalPedir = rows.reduce((s, r) => s + (r.pedir ?? 0), 0);
                  const skusWithOrder = rows.filter((r) => (r.pedir ?? 0) > 0).length;
                  const createdLabel = (() => {
                    try {
                      return format(parseISO(snap.created_at), "dd/MM/yyyy HH:mm", { locale: ptBR });
                    } catch {
                      return snap.created_at;
                    }
                  })();
                  const isThisDeleting = isDeleting && deletingId === snap.id;
                  return (
                    <tr
                      key={snap.id}
                      className={`border-b border-sg-border-subtle ${i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"}`}
                    >
                      <td className="px-4 py-2 font-medium text-sg-text-primary truncate max-w-[240px]">{snap.name}</td>
                      <td className="px-4 py-2 text-sg-text-secondary whitespace-nowrap">
                        {snap.period_start} a {snap.period_end}
                      </td>
                      <td className="px-4 py-2 text-sg-text-tertiary whitespace-nowrap">{createdLabel}</td>
                      <td className="text-right px-4 py-2 text-sg-text-secondary tabular-nums">
                        {skusWithOrder}/{rows.length}
                      </td>
                      <td className="text-right px-4 py-2 font-semibold text-[#C8A960] tabular-nums">
                        {formatNumber(totalPedir)}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          disabled={isThisDeleting}
                          onClick={() => onDelete(snap.id, snap.name)}
                          title="Excluir projecao"
                          className="inline-flex items-center justify-center w-7 h-7 rounded text-sg-text-tertiary hover:text-sg-danger hover:bg-sg-danger-bg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2 border-t border-sg-border-subtle flex items-center justify-between gap-2">
            <p className="text-[10px] text-sg-text-tertiary">
              Para carregar uma projecao, abra a aba Demanda e use o painel "Salvos".
            </p>
            <button
              onClick={onOpenInDemanda}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sg-xs font-medium border border-[#C8A960]/40 text-[#C8A960] hover:bg-[#C8A960]/10 transition-colors"
            >
              Abrir Demanda
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
