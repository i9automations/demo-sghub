import { useMemo } from "react";
import { useUnifiedSales } from "./useUnifiedSales";
import { useMLAdsKPIs } from "./useMLAdsKPIs";
import { useMetaInsights } from "./useMetaInsights";
import { useGoogleAdsInsights } from "./useGoogleAdsInsights";
import { useTiktokAdsInsights } from "./useTiktokAdsInsights";
import { formatCurrency, formatNumber, channelConfig, CHANNELS, ATACADO_META_ACCOUNT_ID, type Channel } from "@/lib/sg-utils";
import type { DateRange, SGKpi, SGKpiChannelBreakdown } from "@/lib/sg-types";
import type { CancelledOrdersResult } from "./useCancelledOrders";
import type { UnifiedSalesResult } from "./useUnifiedSales";
import { subDays, differenceInDays, format } from "date-fns";
import { useCancelledOrdersSummary } from "./useCancelledOrdersSummary";

function channelTrend(curr: number, prev: number): number | null {
  if (prev === 0) return curr > 0 ? 100 : null;
  return ((curr - prev) / prev) * 100;
}

function channelBreakdown(
  getValue: (ch: Channel) => number,
  fmt: (v: number) => string,
  getPrev?: (ch: Channel) => number,
): SGKpiChannelBreakdown[] {
  return CHANNELS.map((ch) => {
    const value = getValue(ch);
    return {
      channel: ch,
      label: channelConfig[ch].label,
      color: channelConfig[ch].color,
      value,
      formatted: fmt(value),
      trend: getPrev ? channelTrend(value, getPrev(ch)) : null,
    };
  }).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

/** Parse "YYYY-MM-DD" as local noon to avoid UTC midnight → wrong day in BRT */
function localDate(iso: string): Date {
  return new Date(iso + "T12:00:00");
}

interface MLAdsKpiSnapshot {
  totalCost: number;
}

export interface InvestmentBreakdown {
  meliAds: number;
  metaSite: number;
  metaAtacado: number;
  googleAds: number;
  tiktokAds: number;
}

function sumInvestment(b: InvestmentBreakdown | undefined): number {
  if (!b) return 0;
  return b.meliAds + b.metaSite + b.metaAtacado + b.googleAds + b.tiktokAds;
}

export function buildDashboardKpis(
  current: UnifiedSalesResult,
  previous: UnifiedSalesResult,
  cancelled: CancelledOrdersResult,
  cancelledPrev: CancelledOrdersResult,
  mlAdsData?: MLAdsKpiSnapshot,
  mlAdsPrevData?: MLAdsKpiSnapshot,
  options?: { disableInvestmentTrend?: boolean; investment?: InvestmentBreakdown; investmentPrev?: InvestmentBreakdown },
): SGKpi[] {
  const trend = (curr: number, prev: number): number | null => {
    if (prev === 0) return curr > 0 ? 100 : null;
    return ((curr - prev) / prev) * 100;
  };

  const getCancelledRev = (ch: Channel) => cancelled.byChannel[ch]?.revenue || 0;
  const getCancelledOrd = (ch: Channel) => cancelled.byChannel[ch]?.orders || 0;
  const getPrevCancelledRev = (ch: Channel) => cancelledPrev.byChannel[ch]?.revenue || 0;
  const getPrevCancelledOrd = (ch: Channel) => cancelledPrev.byChannel[ch]?.orders || 0;

  return [
    {
      label: "Faturamento Bruto",
      value: current.totalRevenue + cancelled.totalCancelledRevenue,
      formatted: formatCurrency(current.totalRevenue + cancelled.totalCancelledRevenue),
      trend: trend(
        current.totalRevenue + cancelled.totalCancelledRevenue,
        previous.totalRevenue + cancelledPrev.totalCancelledRevenue,
      ),
      icon: "DollarSign",
      byChannel: channelBreakdown(
        (ch) => current.revenueByChannel[ch] + getCancelledRev(ch),
        formatCurrency,
        (ch) => previous.revenueByChannel[ch] + getPrevCancelledRev(ch),
      ),
    },
    {
      label: "Faturamento Líquido",
      value: current.totalRevenue,
      formatted: formatCurrency(current.totalRevenue),
      trend: trend(current.totalRevenue, previous.totalRevenue),
      icon: "DollarSign",
      byChannel: channelBreakdown(
        (ch) => current.revenueByChannel[ch],
        formatCurrency,
        (ch) => previous.revenueByChannel[ch],
      ),
    },
    (() => {
      // Investimento now consolidates every ad source: Meli + Meta (site + atacado) + Google + TikTok.
      // Falls back to mlAdsData when the consolidated breakdown isn't provided (legacy callers).
      const consolidatedTotal = options?.investment
        ? sumInvestment(options.investment)
        : (mlAdsData?.totalCost ?? 0);
      const consolidatedPrev = options?.investmentPrev
        ? sumInvestment(options.investmentPrev)
        : (mlAdsPrevData?.totalCost ?? 0);
      return {
        label: "Investimento",
        value: consolidatedTotal,
        formatted: formatCurrency(consolidatedTotal),
        trend: options?.disableInvestmentTrend ? null : trend(consolidatedTotal, consolidatedPrev),
        icon: "TrendingUp",
      };
    })(),
    {
      label: "Ticket Médio",
      value: current.avgTicket,
      formatted: formatCurrency(current.avgTicket),
      trend: trend(current.avgTicket, previous.avgTicket),
      icon: "Receipt",
      byChannel: channelBreakdown(
        (ch) => current.ordersByChannel[ch] > 0
          ? current.revenueByChannel[ch] / current.ordersByChannel[ch]
          : 0,
        formatCurrency,
        (ch) => previous.ordersByChannel[ch] > 0
          ? previous.revenueByChannel[ch] / previous.ordersByChannel[ch]
          : 0,
      ),
    },
    {
      label: "Unidades Vendidas",
      value: current.totalUnits,
      formatted: formatNumber(current.totalUnits),
      trend: trend(current.totalUnits, previous.totalUnits),
      icon: "Package",
      byChannel: channelBreakdown(
        (ch) => current.unitsByChannel[ch],
        formatNumber,
        (ch) => previous.unitsByChannel[ch],
      ),
    },
    {
      label: "Pedidos",
      value: current.totalOrders,
      formatted: formatNumber(current.totalOrders),
      trend: trend(current.totalOrders, previous.totalOrders),
      icon: "ShoppingCart",
      byChannel: channelBreakdown(
        (ch) => current.ordersByChannel[ch],
        formatNumber,
        (ch) => previous.ordersByChannel[ch],
      ),
    },
    {
      label: "Pedidos Cancelados",
      value: cancelled.totalCancelledOrders,
      formatted: formatNumber(cancelled.totalCancelledOrders),
      trend: trend(cancelled.totalCancelledOrders, cancelledPrev.totalCancelledOrders),
      icon: "XCircle",
      color: cancelled.totalCancelledOrders > 0 ? "#C1121F" : undefined,
      byChannel: channelBreakdown(
        (ch) => getCancelledOrd(ch),
        formatNumber,
        (ch) => getPrevCancelledOrd(ch),
      ),
    },
    {
      label: "Valor Cancelados",
      value: cancelled.totalCancelledRevenue,
      formatted: formatCurrency(cancelled.totalCancelledRevenue),
      trend: trend(cancelled.totalCancelledRevenue, cancelledPrev.totalCancelledRevenue),
      icon: "Ban",
      color: cancelled.totalCancelledRevenue > 0 ? "#C1121F" : undefined,
      byChannel: channelBreakdown(
        (ch) => getCancelledRev(ch),
        formatCurrency,
        (ch) => getPrevCancelledRev(ch),
      ),
    },
  ];
}

export function useSGKPIs(range: DateRange) {
  const effectiveRange = useMemo<DateRange>(() => {
    const today = format(new Date(), "yyyy-MM-dd");
    if (range.endTime || range.startDate !== today || range.endDate !== today) return range;
    return {
      ...range,
      endTime: format(new Date(), "HH:mm:ss"),
    };
  }, [range.startDate, range.endDate, range.endTime]);

  // Current period
  const current = useUnifiedSales(effectiveRange);

  // Previous period (same duration, shifted back)
  const days = differenceInDays(localDate(effectiveRange.endDate), localDate(effectiveRange.startDate)) + 1;
  const prevStart = format(subDays(localDate(effectiveRange.startDate), days), "yyyy-MM-dd");
  const prevEnd = format(subDays(localDate(effectiveRange.startDate), 1), "yyyy-MM-dd");
  const prevRange: DateRange = { startDate: prevStart, endDate: prevEnd, endTime: effectiveRange.endTime };
  const previous = useUnifiedSales(prevRange);

  // Cancelled orders — per channel
  const cancelled = useCancelledOrdersSummary(effectiveRange);
  const cancelledPrev = useCancelledOrdersSummary(prevRange);

  // Ad investment by source — consolidated as a single Investimento KPI.
  const mlAds = useMLAdsKPIs(effectiveRange);
  const mlAdsPrev = useMLAdsKPIs(prevRange);
  const metaSite = useMetaInsights(effectiveRange, null, ATACADO_META_ACCOUNT_ID);
  const metaSitePrev = useMetaInsights(prevRange, null, ATACADO_META_ACCOUNT_ID);
  const metaAtacado = useMetaInsights(effectiveRange, ATACADO_META_ACCOUNT_ID);
  const metaAtacadoPrev = useMetaInsights(prevRange, ATACADO_META_ACCOUNT_ID);
  const googleAds = useGoogleAdsInsights(effectiveRange);
  const googleAdsPrev = useGoogleAdsInsights(prevRange);
  const tiktokAds = useTiktokAdsInsights(effectiveRange);
  const tiktokAdsPrev = useTiktokAdsInsights(prevRange);

  const investment = useMemo<InvestmentBreakdown>(() => ({
    meliAds: mlAds.data?.totalCost ?? 0,
    metaSite: metaSite.data?.totalSpend ?? 0,
    metaAtacado: metaAtacado.data?.totalSpend ?? 0,
    googleAds: googleAds.data?.totalSpend ?? 0,
    tiktokAds: tiktokAds.data?.spend ?? 0,
  }), [mlAds.data, metaSite.data, metaAtacado.data, googleAds.data, tiktokAds.data]);

  const investmentPrev = useMemo<InvestmentBreakdown>(() => ({
    meliAds: mlAdsPrev.data?.totalCost ?? 0,
    metaSite: metaSitePrev.data?.totalSpend ?? 0,
    metaAtacado: metaAtacadoPrev.data?.totalSpend ?? 0,
    googleAds: googleAdsPrev.data?.totalSpend ?? 0,
    tiktokAds: tiktokAdsPrev.data?.spend ?? 0,
  }), [mlAdsPrev.data, metaSitePrev.data, metaAtacadoPrev.data, googleAdsPrev.data, tiktokAdsPrev.data]);

  const isLoading = current.isLoading || previous.isLoading || cancelled.isLoading || cancelledPrev.isLoading;

  const kpis = useMemo((): SGKpi[] => {
    return buildDashboardKpis(
      current,
      previous,
      cancelled,
      cancelledPrev,
      mlAds.data,
      mlAdsPrev.data,
      {
        disableInvestmentTrend: !!effectiveRange.endTime && effectiveRange.startDate === effectiveRange.endDate,
        investment,
        investmentPrev,
      },
    );
  }, [current, previous, cancelled, cancelledPrev, mlAds.data, mlAdsPrev.data, investment, investmentPrev, effectiveRange.endTime, effectiveRange.startDate, effectiveRange.endDate]);

  return { kpis, isLoading };
}
