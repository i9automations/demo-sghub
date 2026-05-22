import { useState } from "react";
import { format, subDays } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Skeleton } from "@/components/ui/skeleton";
import { motion } from "framer-motion";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import { SG_COLORS, formatCurrency, formatNumber } from "@/lib/sg-utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useGoogleAdsInsights } from "@/hooks/useGoogleAdsInsights";
import PeriodFilter from "@/components/PeriodFilter";
import { SGKPIHero } from "@/components/sg/SGKPIHero";
import { SGKPICard } from "@/components/sg/SGKPICard";
import type { DateRange } from "@/lib/sg-types";
import GoogleAdsCampaignTable, { CAMPAIGN_TYPE_COLORS } from "@/components/GoogleAdsCampaignTable";

const GOOGLE_ADS_COLOR = "#4285F4";

const defaultRange: DateRange = {
  startDate: format(subDays(new Date(), 29), "yyyy-MM-dd"),
  endDate: format(new Date(), "yyyy-MM-dd"),
};

const kpiContainerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.04, delayChildren: 0.02 } },
};

const kpiItemVariants = {
  hidden: { opacity: 0, y: 6 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.15, ease: [0.25, 0.1, 0.25, 1] } },
};

export default function GoogleAdsView() {
  const [range, setRange] = useState(defaultRange);
  const { data, isLoading } = useGoogleAdsInsights(range);
  const isMobile = useIsMobile();

  return (
    <div className="flex-1 min-w-0 overflow-auto p-4 lg:p-8 max-w-[1400px]">
      {/* Header */}
      <div className="flex items-center justify-between mb-6 lg:mb-8">
        <div>
          <h1 className="text-2xl font-bold text-sg-text-primary">Google Ads</h1>
          <p className="text-sg-sm mt-1 text-sg-text-tertiary">
            Consolidacao de investimento Google Ads
          </p>
        </div>
        <PeriodFilter value={range} onChange={setRange} />
      </div>

      {isLoading ? (
        <>
          <Skeleton className="h-[72px] rounded-xl mb-2" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-lg" />
            ))}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-6">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-lg" />
            ))}
          </div>
          <Skeleton className="h-[260px] rounded-xl mb-6" />
          <Skeleton className="h-[360px] rounded-xl" />
        </>
      ) : data ? (
        <>
          {/* KPI Hero — Investimento Total */}
          <motion.div className="mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              <SGKPIHero
                label="Investimento Total"
                value={formatCurrency(data.totalSpend)}
                channelColor={GOOGLE_ADS_COLOR}
              />
            </motion.div>
          </motion.div>

          {/* KPI Row 1 — Impressoes, Cliques, Conversoes, ROAS */}
          <motion.div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="Impressoes" value={formatNumber(data.totalImpressions)} channelColor={GOOGLE_ADS_COLOR} />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="Cliques" value={formatNumber(data.totalClicks)} channelColor={GOOGLE_ADS_COLOR} />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="Conversoes" value={formatNumber(data.totalConversions)} channelColor={GOOGLE_ADS_COLOR} />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard
                label="ROAS"
                value={data.roas > 0 ? `${data.roas.toFixed(2)}x` : undefined}
                subtitle={data.totalConversions > 0 ? `${formatNumber(data.totalConversions)} conversoes` : undefined}
                channelColor={GOOGLE_ADS_COLOR}
              />
            </motion.div>
          </motion.div>

          {/* KPI Row 2 — CPC, CPM, CTR, Valor de Conversao */}
          <motion.div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-6" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="CPC" value={data.avgCpc > 0 ? formatCurrency(data.avgCpc) : undefined} subtitle="Custo por clique" size="sm" />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="CPM" value={data.avgCpm > 0 ? formatCurrency(data.avgCpm) : undefined} subtitle="Por 1.000 impressoes" size="sm" />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="CTR" value={data.avgCtr > 0 ? `${data.avgCtr.toFixed(2)}%` : undefined} subtitle="Taxa de clique" size="sm" />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="Valor de Conversao" value={data.totalConversionsValue > 0 ? formatCurrency(data.totalConversionsValue) : undefined} size="sm" />
            </motion.div>
          </motion.div>

          {/* Daily Spend Chart */}
          {data.dailySpend.length > 0 && (
            <div className="rounded-xl border bg-sg-surface border-sg-border p-3 lg:p-5 mb-6">
              <h3 className="text-sg-sm font-semibold text-sg-text-primary mb-4">
                Investimento Diario
              </h3>
              <ResponsiveContainer width="100%" height={isMobile ? 200 : 260}>
                <BarChart data={data.dailySpend}>
                  <defs>
                    <linearGradient id="grad-google-ads" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={GOOGLE_ADS_COLOR} stopOpacity={0.8} />
                      <stop offset="100%" stopColor={GOOGLE_ADS_COLOR} stopOpacity={0.3} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(20,20,20,0.08)" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(d: string) => format(new Date(d + "T12:00:00"), "dd/MM", { locale: ptBR })}
                    interval={isMobile ? Math.ceil(data.dailySpend.length / 5) : 0}
                    tick={{ fill: SG_COLORS.textTertiary, fontSize: isMobile ? 10 : 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(Math.round(v))}
                    tick={{ fill: SG_COLORS.textTertiary, fontSize: isMobile ? 10 : 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={isMobile ? 40 : 50}
                  />
                  <Tooltip
                    trigger="click"
                    contentStyle={{
                      backgroundColor: SG_COLORS.bg,
                      border: `1px solid ${SG_COLORS.border}`,
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    labelFormatter={(d: string) => format(new Date(d + "T12:00:00"), "dd/MM/yyyy")}
                    formatter={(v: number) => [formatCurrency(v), "Investimento"]}
                  />
                  <Bar dataKey="spend" fill="url(#grad-google-ads)" radius={[4, 4, 0, 0]} maxBarSize={32} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Campaign Table */}
          <GoogleAdsCampaignTable campaigns={data.spendByCampaign} />

          {/* Investimento por Tipo de Campanha */}
          {data.spendByType.length > 0 && (
            <div className="rounded-xl border overflow-hidden mt-6 bg-sg-surface border-sg-border">
              <div className="flex items-center gap-2 px-5 py-4 border-b border-sg-border">
                <h3 className="text-sg-sm font-semibold text-sg-text-primary">Tipo de Campanha</h3>
              </div>
              <div className="overflow-x-auto sg-scroll">
                <table className="w-full text-sg-xs">
                  <thead>
                    <tr className="bg-sg-surface-header border-b border-sg-border">
                      <th className="text-left px-5 py-2.5 text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Tipo</th>
                      <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Investimento</th>
                      <th className="text-right px-3.5 py-2.5 text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">Conversoes</th>
                      <th className="text-right px-5 py-2.5 text-[8px] font-semibold text-sg-text-tertiary uppercase tracking-[0.10em]">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.spendByType.map((row) => {
                      const config = CAMPAIGN_TYPE_COLORS[row.type];
                      const label = config?.label ?? row.type;
                      const color = config?.color ?? "rgba(20,20,20,0.25)";
                      const pct = data.totalSpend > 0 ? (row.spend / data.totalSpend) * 100 : 0;

                      return (
                        <tr key={row.type} className="border-b border-sg-border-subtle hover:bg-sg-hover-bg">
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color }} />
                              <span className="text-sg-text-primary font-medium">{label}</span>
                            </div>
                            <div
                              className="mt-1.5 h-1 rounded-full"
                              style={{ width: `${Math.max(pct, 1)}%`, background: color + "88", maxWidth: "100%" }}
                            />
                          </td>
                          <td className="px-3 py-3 text-right text-sg-text-primary font-medium tabular-nums">{formatCurrency(row.spend)}</td>
                          <td className="px-3 py-3 text-right text-sg-text-secondary tabular-nums">{formatNumber(row.conversions)}</td>
                          <td className="px-5 py-3 text-right text-sg-text-secondary tabular-nums">{pct.toFixed(1)}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-24 gap-4 rounded-lg border border-dashed border-sg-border-subtle bg-sg-surface">
          <div className="w-12 h-12 rounded-xl flex items-center justify-center border border-sg-border-subtle bg-sg-surface-alt">
            <svg className="w-5 h-5 text-sg-text-tertiary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></svg>
          </div>
          <p className="text-sm font-semibold text-sg-text-secondary">Sem dados</p>
          <p className="text-xs text-sg-text-tertiary text-center max-w-xs leading-relaxed">
            Nenhum dado de Google Ads encontrado para o periodo selecionado.
          </p>
        </div>
      )}
    </div>
  );
}
