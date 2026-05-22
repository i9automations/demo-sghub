import React from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import { SG_COLORS, formatCurrency, channelConfig, type Channel } from "@/lib/sg-utils";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { useIsMobile } from "@/hooks/use-mobile";
interface TooltipEntry {
  dataKey: Channel;
  value: number;
  payload?: Record<string, number>;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string;
  orderedChannels: { key: Channel; color: string; gradient: string }[];
}

const CustomTooltip = React.memo(function CustomTooltip({ active, payload, label, orderedChannels }: CustomTooltipProps) {
  if (!active || !payload?.length) return null;

  const dateStr = (() => {
    try { return format(new Date(label), "dd 'de' MMMM 'de' yyyy", { locale: ptBR }); }
    catch { return label; }
  })();
  const total = payload.reduce((s, e) => s + (e.value || 0), 0);

  const sorted = [...payload].sort((a, b) => {
    const ai = orderedChannels.findIndex((c) => c.key === a.dataKey);
    const bi = orderedChannels.findIndex((c) => c.key === b.dataKey);
    return ai - bi;
  });

  return (
    <div
      className="rounded-lg min-w-[220px] sg-light-control"
      style={{
        padding: "10px 14px",
        fontFamily: "'Poppins', sans-serif",
        zIndex: 50,
        position: "relative",
      }}
    >
      <p style={{ fontSize: 10, color: "rgba(20,20,20,0.46)", marginBottom: 6 }}>
        {dateStr}
      </p>
      <p style={{ fontSize: 13, fontWeight: 700, color: "#141414", marginBottom: 8, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>
        Total: {formatCurrency(total)}
      </p>
      <div style={{ height: 1, background: "rgba(20,20,20,0.08)", marginBottom: 8 }} />
      {sorted.map((entry) => {
        const pct = total > 0 ? ((entry.value / total) * 100).toFixed(1) : "0.0";
        const ch = orderedChannels.find((c) => c.key === entry.dataKey);
        return (
          <div key={entry.dataKey} className="flex justify-between items-center mb-1">
            <span className="flex items-center gap-1.5" style={{ color: "rgba(20,20,20,0.62)", fontSize: 10 }}>
              <span className="w-2 h-2 rounded-sm inline-block shrink-0" style={{ backgroundColor: ch?.color, opacity: 0.85 }} />
              {channelConfig[entry.dataKey]?.label || entry.dataKey}
            </span>
            <span style={{ color: "#141414", fontSize: 10, fontVariantNumeric: "tabular-nums" }}>
              {formatCurrency(entry.value)} · <span style={{ color: "rgba(20,20,20,0.46)" }}>{pct}%</span>
            </span>
          </div>
        );
      })}
    </div>
  );
});

interface TopSKU {
  sku: string;
  productName: string;
  totalQty: number;
  totalRevenue: number;
  byChannel: Record<Channel, { qty: number; revenue: number }>;
  abc: Record<Channel, "A" | "B" | "C" | null>;
}

const CHANNEL_META: { key: Channel; color: string; gradient: string }[] = [
  { key: "site",    color: SG_COLORS.site,    gradient: "url(#gradientSite)"    },
  { key: "atacado", color: SG_COLORS.atacado, gradient: "url(#gradientAtacado)" },
  { key: "ml",      color: SG_COLORS.ml,      gradient: "url(#gradientMl)"      },
  { key: "shopee",  color: SG_COLORS.shopee,  gradient: "url(#gradientShopee)"  },
  { key: "tiktok",  color: SG_COLORS.tiktok,  gradient: "url(#gradientTiktok)"  },
];

const CHANNEL_BADGE: Record<Channel, { short: string; color: string; bg: string; border: string }> = {
  ml:      { short: 'ML',   color: '#9b968c', bg: 'rgba(155,150,140,0.14)', border: 'rgba(155,150,140,0.26)' },
  site:    { short: 'SITE', color: '#1d1d1b', bg: 'rgba(29,29,27,0.08)',    border: 'rgba(29,29,27,0.18)' },
  atacado: { short: 'ATA',  color: '#7d837d', bg: 'rgba(125,131,125,0.13)', border: 'rgba(125,131,125,0.24)' },
  shopee:  { short: 'SH',   color: '#b07f6a', bg: 'rgba(176,127,106,0.13)', border: 'rgba(176,127,106,0.24)' },
  tiktok:  { short: 'TK',   color: '#5e6370', bg: 'rgba(94,99,112,0.13)',   border: 'rgba(94,99,112,0.24)' },
};

interface RevenueChartProps {
  data: { date: string; ml: number; site: number; atacado: number; shopee: number; tiktok: number }[];
  topSKUs?: TopSKU[];
}

function RevenueChart({ data: rawData, topSKUs }: RevenueChartProps) {
  const isMobile = useIsMobile();

  const data = React.useMemo(() => rawData.map(r => ({
    date: r.date,
    ml: r.ml,
    site: r.site,
    atacado: r.atacado,
    shopee: r.shopee,
    tiktok: r.tiktok,
  })), [rawData]);

  const totals = data.reduce(
    (acc, row) => { acc.ml += row.ml; acc.site += row.site; acc.atacado += row.atacado; acc.shopee += row.shopee; acc.tiktok += row.tiktok; return acc; },
    { ml: 0, site: 0, atacado: 0, shopee: 0, tiktok: 0 } as Record<Channel, number>
  );
  const orderedChannels = [...CHANNEL_META].sort((a, b) => totals[b.key] - totals[a.key]);

  return (
    <div
      className="sg-card h-full min-h-[280px] p-4 flex flex-col"
      style={{
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Accent line */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 1,
          background: "linear-gradient(90deg, rgba(20,20,20,0.10), transparent 70%)",
        }}
      />

      <div style={{ position: "relative", zIndex: 2, display: "flex", flexDirection: "column", flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 12 }}>
          <h3
            style={{
              fontFamily: "'Poppins', sans-serif",
              fontWeight: 600,
              fontSize: 12,
              color: "rgba(20,20,20,0.62)",
              letterSpacing: "0.06em",
              whiteSpace: "nowrap",
            }}
          >
            Faturamento por Periodo
          </h3>
        </div>

        <div style={{ position: "relative", zIndex: 10 }}>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={data} barCategoryGap="20%">
            <defs>
              <linearGradient id="gradientMl" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={SG_COLORS.ml} stopOpacity={0.85} />
                <stop offset="95%" stopColor={SG_COLORS.ml} stopOpacity={0.10} />
              </linearGradient>
              <linearGradient id="gradientSite" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={SG_COLORS.site} stopOpacity={0.85} />
                <stop offset="95%" stopColor={SG_COLORS.site} stopOpacity={0.10} />
              </linearGradient>
              <linearGradient id="gradientAtacado" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={SG_COLORS.atacado} stopOpacity={0.85} />
                <stop offset="95%" stopColor={SG_COLORS.atacado} stopOpacity={0.10} />
              </linearGradient>
              <linearGradient id="gradientShopee" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={SG_COLORS.shopee} stopOpacity={0.85} />
                <stop offset="95%" stopColor={SG_COLORS.shopee} stopOpacity={0.10} />
              </linearGradient>
              <linearGradient id="gradientTiktok" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={SG_COLORS.tiktok} stopOpacity={0.85} />
                <stop offset="95%" stopColor={SG_COLORS.tiktok} stopOpacity={0.10} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(20,20,20,0.06)" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={(d) => {
                try {
                  return format(new Date(d), "dd/MM", { locale: ptBR });
                } catch {
                  return d;
                }
              }}
              interval={isMobile ? Math.ceil(data.length / 5) : Math.max(Math.ceil(data.length / 8) - 1, 0)}
              tick={{ fontSize: 9, fill: "rgba(20,20,20,0.46)", fontFamily: "'Poppins', sans-serif" }}
              axisLine={{ stroke: "rgba(20,20,20,0.10)" }}
              tickLine={false}
              angle={-35}
              textAnchor="end"
              height={35}
            />
            <YAxis
              tickFormatter={(v) => `R$${(v / 1000).toFixed(0)}k`}
              tick={{ fontSize: 10, fill: "rgba(20,20,20,0.46)", fontFamily: "'Poppins', sans-serif" }}
              axisLine={false}
              tickLine={false}
              width={isMobile ? 45 : 60}
            />
            <Tooltip
              trigger="click"
              cursor={{ fill: "rgba(20,20,20,0.04)" }}
              content={<CustomTooltip orderedChannels={orderedChannels} />}
            />
            <Legend
              iconSize={8}
              wrapperStyle={{ fontSize: 10, fontFamily: "'Poppins', sans-serif" }}
              formatter={(value: string) => {
                const cfg = channelConfig[value as Channel];
                return <span style={{ fontSize: 10, color: "rgba(20,20,20,0.62)", fontFamily: "'Poppins', sans-serif" }}>{cfg?.label || value}</span>;
              }}
            />
            {orderedChannels.map((ch, i) => (
              <Bar
                key={ch.key}
                dataKey={ch.key}
                stackId="a"
                fill={ch.gradient}
                radius={
                  i === orderedChannels.length - 1 ? [2, 2, 0, 0] // top bar: round top 2px
                  : [0, 0, 0, 0]
                }
                animationDuration={600}
                animationEasing="ease-out"
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
        </div>

        {/* Top 10 SKUs */}
        {topSKUs && topSKUs.length > 0 && (
          <div className="mt-3 pt-3 flex-1" style={{ borderTop: "1px solid rgba(20,20,20,0.08)" }}>
            <h4
              style={{
                fontFamily: "'Poppins', sans-serif",
                fontWeight: 600,
                fontSize: 10,
                color: "rgba(20,20,20,0.46)",
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                marginBottom: 8,
              }}
            >
              Top 10 SKUs
            </h4>
            <div className="space-y-1.5">
              {topSKUs.map((sku, i) => (
                <div key={sku.sku} className="flex items-center gap-2" style={{ fontSize: 12 }}>
                  <span
                    className="w-4 text-right shrink-0"
                    style={{ fontFamily: "'Poppins', sans-serif", color: "rgba(20,20,20,0.40)", fontSize: 10 }}
                  >
                    {i + 1}
                  </span>
                  <span
                    className="truncate min-w-0 flex-1"
                    style={{
                      fontFamily: "'Poppins', sans-serif",
                      fontWeight: 500,
                      fontSize: 12,
                      color: "rgba(20,20,20,0.78)",
                    }}
                  >
                    {sku.sku}
                  </span>
                  <div className="flex items-center justify-center gap-0.5 shrink-0">
                    {CHANNEL_META.map((ch) => {
                      const abc = sku.abc[ch.key];
                      if (!abc) return null;
                      const badge = CHANNEL_BADGE[ch.key];
                      return (
                        <span
                          key={ch.key}
                          className="inline-flex items-center gap-1 leading-none"
                          style={{
                            fontFamily: "'Poppins', sans-serif",
                            fontSize: 8,
                            padding: "2px 5px",
                            borderRadius: 4,
                            background: badge.bg,
                            border: `1px solid ${badge.border}`,
                          }}
                        >
                          <span style={{ fontWeight: 600, opacity: 0.7, color: badge.color }}>{badge.short}</span>
                          <span style={{ fontWeight: 800, color: badge.color }}>{abc}</span>
                        </span>
                      );
                    })}
                  </div>
                  <span
                    className="shrink-0 text-right min-w-[32px]"
                    style={{
                      fontFamily: "'Poppins', sans-serif",
                      fontSize: 10,
                      fontVariantNumeric: "tabular-nums",
                      color: "rgba(20,20,20,0.46)",
                    }}
                  >
                    {sku.totalQty} un
                  </span>
                  <span
                    className="shrink-0 text-right min-w-[72px]"
                    style={{
                      fontFamily: "'Poppins', sans-serif",
                      fontWeight: 700,
                      fontSize: 12,
                      fontVariantNumeric: "tabular-nums",
                      letterSpacing: "-0.02em",
                      color: "#141414",
                    }}
                  >
                    {formatCurrency(sku.totalRevenue)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default React.memo(RevenueChart);
