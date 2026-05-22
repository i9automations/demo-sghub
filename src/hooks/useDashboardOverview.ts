import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { differenceInDays, format, subDays } from "date-fns";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange, SGKpi } from "@/lib/sg-types";
import type { CancelledOrdersResult } from "./useCancelledOrders";
import { cancelledSummaryQueryKey, useCancelledOrdersSummary } from "./useCancelledOrdersSummary";
import { useMLAdsKPIs } from "./useMLAdsKPIs";
import { useMetaInsights } from "./useMetaInsights";
import { useGoogleAdsInsights } from "./useGoogleAdsInsights";
import { useTiktokAdsInsights } from "./useTiktokAdsInsights";
import { salesSummaryQueryKeys, useMLSalesSummary, useNSSalesSummary, useShopeeSalesSummary, useTiktokSalesSummary, type SalesSummary } from "./useSalesSummary";
import { buildUnifiedSalesResult } from "./useUnifiedSales";
import { buildDashboardKpis, type InvestmentBreakdown } from "./useSGKPIs";
import { formatCurrency, formatNumber, ATACADO_META_ACCOUNT_ID } from "@/lib/sg-utils";

const DASHBOARD_RPC_TIMEOUT_MS = 4000;

function localDate(iso: string): Date {
  return new Date(iso + "T12:00:00");
}

function shouldUsePreciseComparison(range: DateRange) {
  return !!range.endTime && range.startDate === range.endDate;
}

function shouldCapRangeAtCurrentTime(range: DateRange) {
  const today = format(new Date(), "yyyy-MM-dd");
  return range.startDate === today && range.endDate === today;
}

function makeParams(range: DateRange) {
  const endTime = range.endTime ?? "23:59:59";
  return {
    p_start: `${range.startDate}T00:00:00-03:00`,
    p_end: `${range.endDate}T${endTime}-03:00`,
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`get_dashboard_overview timeout after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

type DashboardOverviewPayload = {
  current: {
    ml: SalesSummary;
    site: SalesSummary;
    atacado: SalesSummary;
    shopee: SalesSummary;
    tiktok: SalesSummary;
    cancelled: Omit<CancelledOrdersResult, "rawOrders" | "tiktokShippingCostLost" | "tiktokReturnCount" | "tiktokReturnRevenue" | "isLoading">;
    mlAds: { totalCost: number; totalClicks: number; totalImpressions: number; totalRevenue: number; roas: number | null; acos: number | null };
  };
  previous: {
    ml: SalesSummary;
    site: SalesSummary;
    atacado: SalesSummary;
    shopee: SalesSummary;
    tiktok: SalesSummary;
    cancelled: Omit<CancelledOrdersResult, "rawOrders" | "tiktokShippingCostLost" | "tiktokReturnCount" | "tiktokReturnRevenue" | "isLoading">;
    mlAds: { totalCost: number; totalClicks: number; totalImpressions: number; totalRevenue: number; roas: number | null; acos: number | null };
  };
};

const EMPTY_CANCELLED: CancelledOrdersResult = {
  totalCancelledRevenue: 0,
  totalCancelledOrders: 0,
  byChannel: {
    ml: { revenue: 0, orders: 0 },
    site: { revenue: 0, orders: 0 },
    atacado: { revenue: 0, orders: 0 },
    shopee: { revenue: 0, orders: 0 },
    tiktok: { revenue: 0, orders: 0 },
  },
  rawOrders: {
    ml: [],
    site: [],
    atacado: [],
    shopee: [],
    tiktok: [],
  },
  tiktokShippingCostLost: 0,
  tiktokReturnCount: 0,
  tiktokReturnRevenue: 0,
  isLoading: false,
};

interface DashboardOverviewOptions {
  enabled?: boolean;
  /**
   * Defers the Meta/Google/TikTok ad-spend queries (8 heavy fetches that only
   * feed the Investimento KPI). When false, they don't run — so the dashboard
   * paints from the consolidated RPC without waiting on them. Flip to true
   * after first paint so the Investimento KPI fills in.
   */
  adInvestmentEnabled?: boolean;
}

export function useDashboardOverview(range: DateRange, options: DashboardOverviewOptions = {}) {
  const queryClient = useQueryClient();
  const enabled = options.enabled ?? true;
  const adInvestmentEnabled = enabled && (options.adInvestmentEnabled ?? true);
  const effectiveRange = useMemo<DateRange>(() => {
    if (range.endTime || !shouldCapRangeAtCurrentTime(range)) return range;
    return {
      ...range,
      // Snapshot the current clock only when the selected range changes.
      // This prevents the query key from drifting every second and retriggering
      // the dashboard fetch loop for periods that end today.
      endTime: format(new Date(), "HH:mm:ss"),
    };
  }, [range.startDate, range.endDate, range.endTime]);

  const prevRange = useMemo<DateRange>(() => {
    const days = differenceInDays(localDate(effectiveRange.endDate), localDate(effectiveRange.startDate)) + 1;
    const prevStart = format(subDays(localDate(effectiveRange.startDate), days), "yyyy-MM-dd");
    const prevEnd = format(subDays(localDate(effectiveRange.startDate), 1), "yyyy-MM-dd");
    return {
      startDate: prevStart,
      endDate: prevEnd,
      endTime: effectiveRange.endTime,
    };
  }, [effectiveRange.startDate, effectiveRange.endDate, effectiveRange.endTime]);

  // The consolidated RPC is partial-day aware: full days are served from
  // materialized views and the final in-progress day is read directly.
  const rpcEnabled = enabled;

  const rpc = useQuery<DashboardOverviewPayload>({
    queryKey: ["sg-dashboard-overview", effectiveRange.startDate, effectiveRange.endDate, effectiveRange.endTime ?? "", prevRange.startDate, prevRange.endDate, prevRange.endTime ?? ""],
    queryFn: async () => {
      const { data, error } = await withTimeout(
        supabaseSG.rpc("get_dashboard_overview", {
          ...makeParams(effectiveRange),
          p_prev_start: `${prevRange.startDate}T00:00:00-03:00`,
          p_prev_end: `${prevRange.endDate}T${prevRange.endTime ?? "23:59:59"}-03:00`,
        }),
        DASHBOARD_RPC_TIMEOUT_MS,
      );
      if (error) throw error;
      return data as DashboardOverviewPayload;
    },
    enabled: rpcEnabled,
    staleTime: 15 * 60 * 1000,
    retry: false,
    placeholderData: (previousData) => previousData,
  });

  const activeRpcData = rpcEnabled && !rpc.isPlaceholderData ? rpc.data : undefined;

  useEffect(() => {
    if (!activeRpcData) return;

    queryClient.setQueryData(salesSummaryQueryKeys.ml(effectiveRange), activeRpcData.current.ml);
    queryClient.setQueryData(salesSummaryQueryKeys.ns(effectiveRange, "1116055"), activeRpcData.current.site);
    queryClient.setQueryData(salesSummaryQueryKeys.ns(effectiveRange, "4766214"), activeRpcData.current.atacado);
    queryClient.setQueryData(salesSummaryQueryKeys.shopee(effectiveRange), activeRpcData.current.shopee);
    queryClient.setQueryData(salesSummaryQueryKeys.tiktok(effectiveRange), activeRpcData.current.tiktok);
    queryClient.setQueryData(cancelledSummaryQueryKey(effectiveRange), activeRpcData.current.cancelled);

    queryClient.setQueryData(salesSummaryQueryKeys.ml(prevRange), activeRpcData.previous.ml);
    queryClient.setQueryData(salesSummaryQueryKeys.ns(prevRange, "1116055"), activeRpcData.previous.site);
    queryClient.setQueryData(salesSummaryQueryKeys.ns(prevRange, "4766214"), activeRpcData.previous.atacado);
    queryClient.setQueryData(salesSummaryQueryKeys.shopee(prevRange), activeRpcData.previous.shopee);
    queryClient.setQueryData(salesSummaryQueryKeys.tiktok(prevRange), activeRpcData.previous.tiktok);
    queryClient.setQueryData(cancelledSummaryQueryKey(prevRange), activeRpcData.previous.cancelled);
  }, [activeRpcData, effectiveRange, prevRange, queryClient]);

  const fallbackEnabled = enabled && (!rpcEnabled || rpc.isError);

  const ml = useMLSalesSummary(effectiveRange, { enabled: fallbackEnabled });
  const nsSite = useNSSalesSummary(effectiveRange, "1116055", { enabled: fallbackEnabled });
  const nsAtacado = useNSSalesSummary(effectiveRange, "4766214", { enabled: fallbackEnabled });
  const shopee = useShopeeSalesSummary(effectiveRange, { enabled: fallbackEnabled });
  const tiktok = useTiktokSalesSummary(effectiveRange, { enabled: fallbackEnabled });

  const prevMl = useMLSalesSummary(prevRange, { enabled: fallbackEnabled });
  const prevNsSite = useNSSalesSummary(prevRange, "1116055", { enabled: fallbackEnabled });
  const prevNsAtacado = useNSSalesSummary(prevRange, "4766214", { enabled: fallbackEnabled });
  const prevShopee = useShopeeSalesSummary(prevRange, { enabled: fallbackEnabled });
  const prevTiktok = useTiktokSalesSummary(prevRange, { enabled: fallbackEnabled });

  const cancelled = useCancelledOrdersSummary(effectiveRange, { enabled: fallbackEnabled });
  const cancelledPrev = useCancelledOrdersSummary(prevRange, { enabled: fallbackEnabled });
  const mlAds = useMLAdsKPIs(effectiveRange, fallbackEnabled);
  const mlAdsPrev = useMLAdsKPIs(prevRange, fallbackEnabled);

  // Ad spend from Meta / Google / TikTok isn't part of the consolidated
  // dashboard RPC, so it's always fetched directly. These are 8 heavy
  // fetches that only feed the Investimento KPI — deferred behind
  // adInvestmentEnabled so they don't block the dashboard's first paint.
  const metaSite = useMetaInsights(effectiveRange, null, ATACADO_META_ACCOUNT_ID, { enabled: adInvestmentEnabled });
  const metaSitePrev = useMetaInsights(prevRange, null, ATACADO_META_ACCOUNT_ID, { enabled: adInvestmentEnabled });
  const metaAtacado = useMetaInsights(effectiveRange, ATACADO_META_ACCOUNT_ID, undefined, { enabled: adInvestmentEnabled });
  const metaAtacadoPrev = useMetaInsights(prevRange, ATACADO_META_ACCOUNT_ID, undefined, { enabled: adInvestmentEnabled });
  const googleAds = useGoogleAdsInsights(effectiveRange, { enabled: adInvestmentEnabled });
  const googleAdsPrev = useGoogleAdsInsights(prevRange, { enabled: adInvestmentEnabled });
  const tiktokAds = useTiktokAdsInsights(effectiveRange, { enabled: adInvestmentEnabled });
  const tiktokAdsPrev = useTiktokAdsInsights(prevRange, { enabled: adInvestmentEnabled });

  const rpcSales = useMemo(() => {
    if (!activeRpcData) return null;
    return buildUnifiedSalesResult({
      ml: activeRpcData.current.ml,
      nsSite: activeRpcData.current.site,
      nsAtacado: activeRpcData.current.atacado,
      shopee: activeRpcData.current.shopee,
      tiktok: activeRpcData.current.tiktok,
      isLoading: false,
    });
  }, [activeRpcData]);

  const rpcPrevious = useMemo(() => {
    if (!activeRpcData) return null;
    return buildUnifiedSalesResult({
      ml: activeRpcData.previous.ml,
      nsSite: activeRpcData.previous.site,
      nsAtacado: activeRpcData.previous.atacado,
      shopee: activeRpcData.previous.shopee,
      tiktok: activeRpcData.previous.tiktok,
      isLoading: false,
    });
  }, [activeRpcData]);

  const fallbackSalesLoading =
    ml.isLoading ||
    nsSite.isLoading ||
    nsAtacado.isLoading ||
    shopee.isLoading ||
    tiktok.isLoading;

  const fallbackPrevSalesLoading =
    prevMl.isLoading ||
    prevNsSite.isLoading ||
    prevNsAtacado.isLoading ||
    prevShopee.isLoading ||
    prevTiktok.isLoading;

  const fallbackSales = useMemo(() => {
    return buildUnifiedSalesResult({
      ml: ml.data,
      nsSite: nsSite.data,
      nsAtacado: nsAtacado.data,
      shopee: shopee.data,
      tiktok: tiktok.data,
      isLoading: fallbackSalesLoading,
    });
  }, [ml.data, nsSite.data, nsAtacado.data, shopee.data, tiktok.data, fallbackSalesLoading]);

  const fallbackPrevious = useMemo(() => {
    return buildUnifiedSalesResult({
      ml: prevMl.data,
      nsSite: prevNsSite.data,
      nsAtacado: prevNsAtacado.data,
      shopee: prevShopee.data,
      tiktok: prevTiktok.data,
      isLoading: fallbackPrevSalesLoading,
    });
  }, [prevMl.data, prevNsSite.data, prevNsAtacado.data, prevShopee.data, prevTiktok.data, fallbackPrevSalesLoading]);

  const sales = rpcSales ?? fallbackSales;
  const previous = rpcPrevious ?? fallbackPrevious;
  const cancelledData = activeRpcData?.current.cancelled
    ? { ...EMPTY_CANCELLED, ...activeRpcData.current.cancelled }
    : cancelled;
  const cancelledPrevData = activeRpcData?.previous.cancelled
    ? { ...EMPTY_CANCELLED, ...activeRpcData.previous.cancelled }
    : cancelledPrev;
  const mlAdsData = activeRpcData?.current.mlAds ?? mlAds.data;
  const mlAdsPrevData = activeRpcData?.previous.mlAds ?? mlAdsPrev.data;

  const investment = useMemo<InvestmentBreakdown>(() => ({
    meliAds: mlAdsData?.totalCost ?? 0,
    metaSite: metaSite.data?.totalSpend ?? 0,
    metaAtacado: metaAtacado.data?.totalSpend ?? 0,
    googleAds: googleAds.data?.totalSpend ?? 0,
    tiktokAds: tiktokAds.data?.spend ?? 0,
  }), [mlAdsData, metaSite.data, metaAtacado.data, googleAds.data, tiktokAds.data]);

  const investmentPrev = useMemo<InvestmentBreakdown>(() => ({
    meliAds: mlAdsPrevData?.totalCost ?? 0,
    metaSite: metaSitePrev.data?.totalSpend ?? 0,
    metaAtacado: metaAtacadoPrev.data?.totalSpend ?? 0,
    googleAds: googleAdsPrev.data?.totalSpend ?? 0,
    tiktokAds: tiktokAdsPrev.data?.spend ?? 0,
  }), [mlAdsPrevData, metaSitePrev.data, metaAtacadoPrev.data, googleAdsPrev.data, tiktokAdsPrev.data]);

  const kpis = useMemo(() => {
    const raw = buildDashboardKpis(
      sales,
      previous,
      cancelledData,
      cancelledPrevData,
      mlAdsData,
      mlAdsPrevData,
      {
        disableInvestmentTrend: shouldUsePreciseComparison(effectiveRange),
        investment,
        investmentPrev,
      },
    );
    return raw;
  }, [sales, previous, cancelledData, cancelledPrevData, effectiveRange, mlAdsData, mlAdsPrevData, investment, investmentPrev]);

  const isFetching = rpc.isFetching || (
    fallbackEnabled && (
      ml.isFetching ||
      nsSite.isFetching ||
      nsAtacado.isFetching ||
      shopee.isFetching ||
      tiktok.isFetching ||
      prevMl.isFetching ||
      prevNsSite.isFetching ||
      prevNsAtacado.isFetching ||
      prevShopee.isFetching ||
      prevTiktok.isFetching
    )
  );

  return {
    sales,
    kpis,
    usingRpc: !!activeRpcData,
    isFetching,
    isLoading: (!activeRpcData && (rpc.isLoading || rpc.isPlaceholderData)) || (
      fallbackEnabled && (
        fallbackSalesLoading ||
        fallbackPrevSalesLoading
      )
    ),
  };
}
