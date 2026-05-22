import { useState, useMemo } from "react";
import { Search, ChevronUp, ChevronDown, ChevronsUpDown } from "lucide-react";
import { SG_COLORS, formatCurrency, formatPercent, channelConfig, type Channel } from "@/lib/sg-utils";
import type { UnifiedStockRow, SkuCostData } from "@/lib/sg-types";
import { Skeleton } from "@/components/ui/skeleton";
import GlassCard from "@/components/GlassCard";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
interface SKURow {
  sku: string;
  productName: string;
  totalQty: number;
  totalRevenue: number;
  byChannel: Record<Channel, { qty: number; revenue: number }>;
  abc: Record<Channel, "A" | "B" | "C" | null>;
}

interface SKUTableProps {
  data: SKURow[];
  totalRevenue: number;
  stockRows?: UnifiedStockRow[];
  costMap?: Map<string, SkuCostData>;
}

type SortKey = "sku" | "totalQty" | "totalRevenue" | "revenuePct";
type SortDir = "asc" | "desc";

const channelBadgeClass: Record<Channel, string> = {
  ml:      "border border-[#FFE600]/40 text-[#FFE600] bg-[#FFE600]/10",
  site:    "border border-[#1a56ff]/40 text-[#1a56ff] bg-[#1a56ff]/10",
  atacado: "border border-[#6b8cff]/40 text-[#6b8cff] bg-[#6b8cff]/10",
  shopee:  "border border-[#FF5722]/40 text-[#FF5722] bg-[#FF5722]/10",
  tiktok:  "border border-[#69C9D0]/40 text-[#69C9D0] bg-[#69C9D0]/10",
};

const CHANNEL_BADGE: Record<Channel, { short: string; color: string; bg: string; border: string }> = {
  ml:      { short: 'ML',   color: '#FFE600', bg: 'rgba(255,230,0,0.14)',    border: 'rgba(255,230,0,0.30)' },
  site:    { short: 'SITE', color: '#5B9BFF', bg: 'rgba(91,155,255,0.14)',   border: 'rgba(91,155,255,0.30)' },
  atacado: { short: 'ATA',  color: '#6b8cff', bg: 'rgba(107,140,255,0.14)',  border: 'rgba(107,140,255,0.30)' },
  shopee:  { short: 'SH',   color: '#FF7A55', bg: 'rgba(255,122,85,0.14)',   border: 'rgba(255,122,85,0.30)' },
  tiktok:  { short: 'TK',   color: '#69C9D0', bg: 'rgba(105,201,208,0.14)', border: 'rgba(105,201,208,0.30)' },
};

const CHANNELS: Channel[] = ["site", "atacado", "ml", "shopee", "tiktok"];
const PAGE_SIZE = 20;

export default function SKUTable({ data: rawData, totalRevenue: rawTotalRevenue, stockRows, costMap }: SKUTableProps) {
  const data = useMemo(() => rawData.map(r => ({
    ...r,
    totalQty: r.totalQty,
    totalRevenue: r.totalRevenue,
    byChannel: Object.fromEntries(
      Object.entries(r.byChannel).map(([ch, v]) => [ch, { qty: v.qty, revenue: v.revenue }])
    ) as typeof r.byChannel,
  })), [rawData]);
  const totalRevenue = rawTotalRevenue;
  const stockMap = useMemo(() => {
    const m = new Map<string, { blingStock: number; mlStock: number }>();
    for (const r of stockRows ?? []) m.set(r.sku, { blingStock: r.blingStock, mlStock: r.mlStock });
    return m;
  }, [stockRows]);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("totalRevenue");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    let result = data;
    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(
        (r) => r.sku.toLowerCase().includes(q) || r.productName.toLowerCase().includes(q)
      );
    }
    result = [...result].sort((a, b) => {
      let va: number, vb: number;
      if (sortKey === "sku") return sortDir === "asc" ? a.sku.localeCompare(b.sku) : b.sku.localeCompare(a.sku);
      if (sortKey === "totalQty") { va = a.totalQty; vb = b.totalQty; }
      else if (sortKey === "revenuePct") { va = a.totalRevenue; vb = b.totalRevenue; }
      else { va = a.totalRevenue; vb = b.totalRevenue; }
      return sortDir === "asc" ? va - vb : vb - va;
    });
    return result;
  }, [data, search, sortKey, sortDir]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  const pageData = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir("desc"); }
    setPage(0);
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return <ChevronsUpDown className="w-3 h-3 inline ml-1 opacity-30" />;
    return sortDir === "asc"
      ? <ChevronUp className="w-3 h-3 inline ml-1" />
      : <ChevronDown className="w-3 h-3 inline ml-1" />;
  };

  return (
    <GlassCard variant="solid" className="overflow-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-4 border-b border-sg-border">
        <h3 className="text-sg-sm font-semibold text-sg-text-primary shrink-0">
          Performance por SKU
        </h3>
        <div className="flex items-center gap-2 rounded-lg px-3 py-1.5 min-h-[44px] border border-sg-border bg-black/[0.04]">
          <Search className="w-3.5 h-3.5 text-sg-text-tertiary shrink-0" />
          <input
            type="text"
            placeholder="Buscar SKU..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0); }}
            className="bg-transparent outline-none text-sg-xs w-full sm:w-40 text-sg-text-secondary placeholder:text-sg-text-tertiary"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto sg-scroll">
        <table className="w-full text-sg-xs">
          <thead>
            <tr style={{ background: 'rgba(255,255,255,0.94)', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              <th className="text-left px-3.5 py-2.5 text-[8px] font-semibold text-black/45 uppercase tracking-[0.10em] cursor-pointer sticky left-0 z-[2] min-w-[140px] border-r border-black/10 whitespace-nowrap" style={{ background: 'rgba(255,255,255,0.94)' }} onClick={() => toggleSort("sku")}>
                SKU / Produto <SortIcon col="sku" />
              </th>
              <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-black/45 uppercase tracking-[0.10em] cursor-pointer whitespace-nowrap" onClick={() => toggleSort("totalQty")}>
                Vendas <SortIcon col="totalQty" />
              </th>
              <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-black/45 uppercase tracking-[0.10em] whitespace-nowrap">CMV%</th>
              <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-black/45 uppercase tracking-[0.10em] whitespace-nowrap">Estoque</th>
              <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-black/45 uppercase tracking-[0.10em] whitespace-nowrap">Fulfillm.</th>
              <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-black/45 uppercase tracking-[0.10em] cursor-pointer whitespace-nowrap" onClick={() => toggleSort("totalRevenue")}>
                Faturamento <SortIcon col="totalRevenue" />
              </th>
              <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-black/45 uppercase tracking-[0.10em] cursor-pointer whitespace-nowrap" onClick={() => toggleSort("revenuePct")}>
                % Fat. <SortIcon col="revenuePct" />
              </th>
              <th className="text-center px-3.5 py-2.5 text-[8px] font-semibold text-black/45 uppercase tracking-[0.10em] whitespace-nowrap">Curva</th>
            </tr>
          </thead>
          <tbody>
            {pageData.map((row, i) => {
              const pct = totalRevenue > 0 ? (row.totalRevenue / totalRevenue) * 100 : 0;
              const cost = costMap?.get(row.sku);
              const cmv = cost ? cost.weightedAvgCost * row.totalQty : 0;
              const cmvPct = row.totalRevenue > 0 && cmv > 0 ? (cmv / row.totalRevenue) * 100 : 0;

              return (
                <tr
                  key={row.sku}
                  className={cn(
                    "transition-colors hover:bg-sg-hover-bg border-b border-sg-border-subtle",
                    i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"
                  )}
                >
                  {/* SKU / Produto */}
                  <td className={cn(
                    "px-3.5 py-2.5 sticky left-0 z-[1] min-w-[140px] border-r border-black/10",
                    i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"
                  )}>
                    <p className="text-xs font-bold text-black/90">{row.sku}</p>
                    <p className="text-[10px] text-black/50 mt-0.5 truncate max-w-[200px]" title={row.productName}>{row.productName}</p>
                  </td>

                  {/* Vendas */}
                  <td className="text-right px-3 py-3 font-medium text-sg-text-primary tabular-nums">
                    <Popover>
                      <PopoverTrigger asChild>
                        <span className="cursor-default underline decoration-dotted underline-offset-2 decoration-black/30">
                          {row.totalQty}
                        </span>
                      </PopoverTrigger>
                      <PopoverContent
                        side="top"
                        className="w-60 p-0 border bg-sg-surface border-sg-border"
                      >
                        <div className="px-3 py-2 border-b border-sg-border">
                          <p className="text-sg-xs font-semibold text-sg-text-primary">Vendas por Canal</p>
                        </div>
                        <div className="px-3 py-2 space-y-1.5">
                          {CHANNELS.map((ch) => {
                            const chData = row.byChannel[ch];
                            if (!chData || chData.qty === 0) return null;
                            const avgTicket = chData.qty > 0 ? chData.revenue / chData.qty : 0;
                            return (
                              <div key={ch} className="flex items-center justify-between text-sg-xs">
                                <div className="flex items-center gap-1.5">
                                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: channelConfig[ch].color }} />
                                  <span className="text-sg-text-secondary">{channelConfig[ch].label}</span>
                                </div>
                                <div className="flex items-center gap-3">
                                  <span className="font-medium text-sg-text-primary">{chData.qty} un.</span>
                                  <span className="text-sg-text-tertiary">TM {formatCurrency(avgTicket)}</span>
                                </div>
                              </div>
                            );
                          })}
                          {row.totalQty > 0 && row.totalRevenue > 0 && (
                            <div className="flex items-center justify-between text-sg-xs pt-1 border-t border-sg-border-subtle">
                              <span className="text-sg-text-tertiary">Ticket medio geral</span>
                              <span className="font-medium text-sg-text-primary">
                                {formatCurrency(row.totalRevenue / row.totalQty)}
                              </span>
                            </div>
                          )}
                        </div>
                      </PopoverContent>
                    </Popover>
                  </td>

                  {/* CMV% */}
                  <td className="text-right px-3.5 py-2.5 tabular-nums">
                    {cmvPct > 0 ? (
                      <Popover>
                        <PopoverTrigger asChild>
                          <span
                            className="cursor-default underline decoration-dotted underline-offset-2 decoration-black/30 text-xs font-bold"
                            style={{
                              color: cmvPct > 70 ? '#c92626' : cmvPct > 50 ? '#CAA960' : '#15965d',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {formatPercent(cmvPct)}
                          </span>
                        </PopoverTrigger>
                        <PopoverContent
                          side="top"
                          className="w-56 p-0 border bg-sg-surface border-sg-border"
                        >
                          <div className="px-3 py-2 border-b border-sg-border">
                            <p className="text-sg-xs font-semibold text-sg-text-primary">CMV% por Canal</p>
                          </div>
                          <div className="px-3 py-2 space-y-1.5">
                            {CHANNELS.map((ch) => {
                              const chData = row.byChannel[ch];
                              if (!chData || chData.qty === 0) return null;
                              const chCmv = cost!.weightedAvgCost * chData.qty;
                              const chCmvPct = chData.revenue > 0 ? (chCmv / chData.revenue) * 100 : 0;
                              return (
                                <div key={ch} className="flex items-center justify-between text-sg-xs">
                                  <div className="flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: channelConfig[ch].color }} />
                                    <span className="text-sg-text-secondary">{channelConfig[ch].label}</span>
                                  </div>
                                  <span
                                    className={cn(
                                      "font-medium",
                                      chCmvPct > 70 ? "text-sg-danger" : chCmvPct > 50 ? "text-sg-warning" : "text-sg-success"
                                    )}
                                  >
                                    {formatPercent(chCmvPct)}
                                  </span>
                                </div>
                              );
                            })}
                            <div className="flex items-center justify-between text-sg-xs pt-1 border-t border-sg-border-subtle">
                              <span className="text-sg-text-tertiary">Custo medio</span>
                              <span className="font-medium text-sg-text-primary">
                                {formatCurrency(cost!.weightedAvgCost)}
                              </span>
                            </div>
                          </div>
                        </PopoverContent>
                      </Popover>
                    ) : (
                      <span className="text-sg-text-tertiary">&mdash;</span>
                    )}
                  </td>

                  {/* Estoque */}
                  <td className="text-right px-3 py-3 text-sg-text-secondary tabular-nums">
                    {stockMap.get(row.sku)?.blingStock ?? <span className="text-sg-text-tertiary">&mdash;</span>}
                  </td>

                  {/* Fulfillment */}
                  <td className="text-right px-3 py-3 text-sg-text-secondary tabular-nums">
                    {stockMap.get(row.sku)?.mlStock ?? <span className="text-sg-text-tertiary">&mdash;</span>}
                  </td>

                  {/* Faturamento */}
                  <td className="text-right px-3 py-3 font-medium text-sg-text-primary tabular-nums">
                    <Popover>
                      <PopoverTrigger asChild>
                        <span className="cursor-default underline decoration-dotted underline-offset-2 decoration-black/30">
                          {formatCurrency(row.totalRevenue)}
                        </span>
                      </PopoverTrigger>
                      <PopoverContent
                        side="top"
                        className="w-64 p-0 border bg-sg-surface border-sg-border"
                      >
                        <div className="px-3 py-2 border-b border-sg-border">
                          <p className="text-sg-xs font-semibold text-sg-text-primary">Faturamento por Canal</p>
                        </div>
                        <div className="px-3 py-2 space-y-1.5">
                          {CHANNELS.map((ch) => {
                            const chRevenue = row.byChannel[ch]?.revenue ?? 0;
                            if (chRevenue <= 0) return null;
                            const chPct = row.totalRevenue > 0 ? (chRevenue / row.totalRevenue) * 100 : 0;
                            return (
                              <div key={ch} className="flex items-center justify-between text-sg-xs">
                                <div className="flex items-center gap-1.5">
                                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: channelConfig[ch].color }} />
                                  <span className="text-sg-text-secondary">{channelConfig[ch].label}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="font-medium text-sg-text-primary">
                                    {formatCurrency(chRevenue)}
                                  </span>
                                  <span className="w-10 text-right text-sg-text-tertiary">
                                    {formatPercent(chPct)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </PopoverContent>
                    </Popover>
                  </td>

                  {/* % Fat. */}
                  <td className="text-right px-3 py-3 text-sg-text-secondary tabular-nums">
                    {formatPercent(pct)}
                  </td>

                  {/* Curva */}
                  <td className="text-center px-3.5 py-2.5">
                    <div className="flex items-center justify-center gap-1">
                      {CHANNELS.map((ch) => {
                        const abc = row.abc[ch];
                        if (!abc) return null;
                        const badge = CHANNEL_BADGE[ch];
                        return (
                          <span
                            key={ch}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[8px] leading-none"
                            style={{
                              background: badge.bg,
                              border: `1px solid ${badge.border}`,
                            }}
                            title={`${channelConfig[ch].label}: Curva ${abc}`}
                          >
                            <span className="font-semibold opacity-70" style={{ color: badge.color }}>{badge.short}</span>
                            <span className="font-extrabold" style={{ color: badge.color }}>{abc}</span>
                          </span>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              );
            })}
            {pageData.length === 0 && (
              <tr>
                <td colSpan={8} className="text-center py-8 text-sg-text-tertiary">
                  Nenhum SKU encontrado
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-sg-border">
          <span className="text-sg-xs text-sg-text-tertiary">
            {filtered.length} SKUs &mdash; Pagina {page + 1} de {totalPages}
          </span>
          <div className="flex gap-1">
            <button
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
              className="px-4 py-2.5 min-h-[44px] rounded text-sg-xs border border-sg-border text-sg-text-secondary disabled:opacity-30 hover:bg-sg-hover-bg transition-colors"
            >
              Anterior
            </button>
            <button
              disabled={page >= totalPages - 1}
              onClick={() => setPage(page + 1)}
              className="px-4 py-2.5 min-h-[44px] rounded text-sg-xs border border-sg-border text-sg-text-secondary disabled:opacity-30 hover:bg-sg-hover-bg transition-colors"
            >
              Proxima
            </button>
          </div>
        </div>
      )}
    </GlassCard>
  );
}

export function SKUTableSkeleton() {
  return (
    <GlassCard variant="solid" className="overflow-hidden">
      <div className="flex items-center justify-between px-5 py-4 border-b border-sg-border">
        <Skeleton className="h-4 w-32 rounded bg-black/[0.06]" />
        <Skeleton className="h-7 w-44 rounded-lg bg-black/[0.06]" />
      </div>
      <div className="p-2 space-y-1">
        {[...Array(8)].map((_, i) => (
          <Skeleton key={i} className="h-10 w-full rounded bg-black/[0.06]" />
        ))}
      </div>
    </GlassCard>
  );
}
