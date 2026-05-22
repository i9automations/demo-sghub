import { useState, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { format, getDaysInMonth, differenceInCalendarDays, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Skeleton } from "@/components/ui/skeleton";
import { motion } from "framer-motion";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import { SG_COLORS, formatCurrency, formatNumber, formatPercent, channelConfig, parseDate, ATACADO_META_ACCOUNT_ID, getPreviousRange, computeDelta, type Channel } from "@/lib/sg-utils";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMLOrders } from "@/hooks/useMLOrders";
import { useNSOrders } from "@/hooks/useNSOrders";
import { useNSCustomerMetrics } from "@/hooks/useNSCustomerMetrics";
import { useShopeeOrders } from "@/hooks/useShopeeOrders";
import { useTiktokOrders } from "@/hooks/useTiktokOrders";
import { useCancelledOrdersSummary } from "@/hooks/useCancelledOrdersSummary";
import { useDashboardOverview } from "@/hooks/useDashboardOverview";
import { usePurchaseOrders } from "@/hooks/usePurchaseOrders";
import { useSkuCostWithKits } from "@/hooks/useSkuCost";
import { useSkuKits } from "@/hooks/useSkuKits";
import { useSkuHierarchy, type HierarchyMap } from "@/hooks/useSkuHierarchy";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import {
  Tooltip as UITooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "@/components/ui/tooltip";
import PeriodFilter from "@/components/PeriodFilter";
import { SGBadge } from "@/components/sg/SGBadge";
import { SGKPIHero } from "@/components/sg/SGKPIHero";
import { SGKPICard } from "@/components/sg/SGKPICard";
import ChannelBadge from "@/components/ChannelBadge";
import ChannelSidebar from "@/components/ChannelSidebar";
import CanaisSubSidebar, { type CanaisView } from "@/components/CanaisSubSidebar";
import MetaAdsView from "@/components/MetaAdsView";
import GoogleAdsView from "@/components/GoogleAdsView";
import AffiliatesView from "@/components/AffiliatesView";
import MLFinanceView from "@/components/MLFinanceView";
import TiktokFinanceView from "@/components/TiktokFinanceView";
import InsightsView from "@/components/InsightsView";
import { useGoogleAdsInsights } from "@/hooks/useGoogleAdsInsights";
import { useMetaInsights } from "@/hooks/useMetaInsights";
import { useMLAdsKPIs } from "@/hooks/useMLAdsKPIs";
import { useTiktokAdsInsights, useTiktokSkuProductRevenue } from "@/hooks/useTiktokAdsInsights";
import { useSkuCategories, resolveSkuCategory } from "@/hooks/useSkuCategories";
import { useStock } from "@/hooks/useStock";
import { NS_SHIPPING_COST_PER_ORDER, NS_PAYMENT_FEE_PCT, PACKAGING_COST_PER_ORDER, MONTHLY_OPERATION_COST } from "@/lib/sg-cost-config";
import { useMLSalesSummary, useNSSalesSummary, useShopeeSalesSummary, useTiktokSalesSummary, type SalesSummary } from "@/hooks/useSalesSummary";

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

/** Aggregate raw orders into daily revenue buckets */
function getDailyRevenue(
  orders: any[],
  dateField: string,
  amountFn: (o: any) => number,
): { date: string; revenue: number }[] {
  const map = new Map<string, number>();
  for (const o of orders) {
    const raw = o[dateField];
    if (!raw) continue;
    const d = format(parseDate(raw), "yyyy-MM-dd");
    map.set(d, (map.get(d) || 0) + amountFn(o));
  }
  return Array.from(map.entries())
    .map(([date, revenue]) => ({ date, revenue }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Channels that have Meta/Google Ads sub-views */
const CHANNELS_WITH_ADS: Channel[] = ["site", "atacado"];

function getChannelViews(channel: Channel): CanaisView[] {
  if (channel === "ml") return ["dashboard", "finance"];
  if (channel === "site") return ["dashboard", "meta-ads", "google-ads", "affiliates"];
  if (channel === "atacado") return ["dashboard", "meta-ads", "google-ads"];
  if (channel === "tiktok") return ["dashboard", "finance"];
  return ["dashboard"];
}

const viewLabels: Record<CanaisView, string> = {
  dashboard: "Dashboard",
  "meta-ads": "Meta Ads",
  "google-ads": "Google Ads",
  affiliates: "Afiliados",
  finance: "Financeiro",
};

// -- Channel data builder (reused for current + previous periods) -----------

interface ChannelDataInputs {
  ml: any;             // useMLOrders().data
  nsSite: any;         // useNSOrders(site).data
  nsAtacado: any;      // useNSOrders(atacado).data
  shopee: any;         // useShopeeOrders().data
  tiktok: any;         // useTiktokOrders().data
  mlLoading: boolean;
  nsSiteLoading: boolean;
  nsAtacadoLoading: boolean;
  shopeeLoading: boolean;
  tiktokLoading: boolean;
  // Pre-computed SKU pipelines per channel. When provided, buildChannelDataSet
  // skips the heavy getAllSKUs + mergeWithHierarchy work and reuses these.
  // Memoizing them outside (one useMemo per channel) means a single channel's
  // refetch doesn't re-merge SKUs for all 5 channels.
  preComputedSKUs?: Partial<Record<"ml"|"site"|"atacado"|"shopee"|"tiktok", { raw: TopSKU[]; merged: TopSKU[] }>>;
  cancelled: any;           // useCancelledOrdersSummary(range)
  hierarchyData: any;       // useSkuHierarchy().data
  costMap: Map<string, any>;
  mlAdSpend: number;
  siteTotalInvestimento: number;
  metaAtacadoSpend: number;
  tiktokAdSpend: number;
  range: { startDate: string; endDate: string; endTime?: string };
}

function buildChannelDataSet(inp: ChannelDataInputs) {
  const { ml, nsSite, nsAtacado, shopee, tiktok,
          mlLoading, nsSiteLoading, nsAtacadoLoading, shopeeLoading, tiktokLoading,
          cancelled,
          hierarchyData, costMap, preComputedSKUs,
          mlAdSpend, siteTotalInvestimento, metaAtacadoSpend, tiktokAdSpend, range } = inp;

  const childToParentMap = hierarchyData?.childToParentMap ?? new Map<string, string>();
  const hierarchyMap = hierarchyData?.hierarchyMap;

  const resolveSKUs = (key: "ml"|"site"|"atacado"|"shopee"|"tiktok", data: any) => {
    const pre = preComputedSKUs?.[key];
    if (pre) return pre;
    const raw = getAllSKUs(data?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  };
  const mlPair = resolveSKUs("ml", ml);
  const sitePair = resolveSKUs("site", nsSite);
  const atacadoPair = resolveSKUs("atacado", nsAtacado);
  const shopeePair = resolveSKUs("shopee", shopee);
  const tiktokPair = resolveSKUs("tiktok", tiktok);
  const mlRawSKUs = mlPair.raw, mlSKUs = mlPair.merged;
  const siteRawSKUs = sitePair.raw, siteSKUs = sitePair.merged;
  const atacadoRawSKUs = atacadoPair.raw, atacadoSKUs = atacadoPair.merged;
  const shopeeRawSKUs = shopeePair.raw, shopeeSKUs = shopeePair.merged;
  const tiktokRawSKUs = tiktokPair.raw, tiktokSKUs = tiktokPair.merged;

  const resolveCost = (sku: string) => {
    const direct = costMap.get(sku);
    if (direct) return direct;
    const parentSku = childToParentMap.get(sku);
    return parentSku ? costMap.get(parentSku) : undefined;
  };

  const computeCmv = (skus: TopSKU[]) => {
    let total = 0;
    for (const s of skus) {
      const c = resolveCost(s.sku);
      if (c) total += c.weightedAvgCost * s.qty;
    }
    return total;
  };

  const totalAllChannelsRevenue =
    (ml?.revenue || 0) +
    (nsSite?.revenue || 0) +
    (nsAtacado?.revenue || 0) +
    (shopee?.revenue || 0) +
    (tiktok?.revenue || 0);
  // Pro-rate the last day by hour so "hoje" doesn't instantly charge the full
  // daily operation cost at 00:01 — it accrues through the day and matches
  // what the previous period (capped at same wall-clock) also accrues.
  const fullDaysBeforeEnd = differenceInCalendarDays(parseISO(range.endDate), parseISO(range.startDate));
  const todayStr = format(new Date(), "yyyy-MM-dd");
  let endDayFraction = 1;
  if (range.endTime) {
    const [h, m, s] = range.endTime.split(":").map(Number);
    endDayFraction = (h + (m || 0) / 60 + (s || 0) / 3600) / 24;
  } else if (range.endDate === todayStr) {
    const now = new Date();
    endDayFraction = (now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600) / 24;
  }
  const effectiveDaysInRange = fullDaysBeforeEnd + endDayFraction;
  const totalOperationCost = effectiveDaysInRange * (MONTHLY_OPERATION_COST / getDaysInMonth(parseISO(range.startDate)));

  const buildChannel = (
    revenue: number,
    orders: number,
    units: number,
    isLoading: boolean,
    allSKUs: TopSKU[],
    rawSKUs: TopSKU[],
    recentOrders: any[],
    dailyRevenue: { date: string; revenue: number }[],
    cancelledRev: number,
    cancelledOrd: number,
    shippingCost: number | null,
    saleFee: number | null,
    packagingCost: number | null,
    extra?: Record<string, any>,
    channelAdSpend = 0,
  ) => {
    const buyerShipping = extra?.buyerShippingFee ?? 0;
    const grossRevenue = revenue + cancelledRev + buyerShipping;
    const netRevenue = revenue;
    const cmvAbsolute = computeCmv(allSKUs);
    const cmvPct = netRevenue > 0 ? (cmvAbsolute / netRevenue) * 100 : 0;
    const platformDisc = extra?.platformDiscount ?? 0;
    const logisticsReimbursement = extra?.logisticsReimbursement ?? 0;
    const taxBase = extra?.buyerShippingFee != null
      ? netRevenue + buyerShipping
      : netRevenue;
    const taxAmount = taxBase * 0.22;
    const returnShippingCost = extra?.returnShippingCost ?? 0;
    // Sample shipping (TikTok creator samples) is a real cost SG eats via the
    // statement but the order list returns it as zero — see migration
    // 20260518110000_tiktok_sample_shipping_from_statement.sql. Deduct it so
    // the Margem reflects what is actually leaving the bank.
    const sampleShippingCost = extra?.sampleShippingCost ?? 0;
    const revenueShare = totalAllChannelsRevenue > 0 ? netRevenue / totalAllChannelsRevenue : 0;
    const operationCost = totalOperationCost * revenueShare;
    const contributionMargin =
      netRevenue +
      platformDisc +
      logisticsReimbursement -
      (saleFee ?? 0) -
      cmvAbsolute -
      (packagingCost ?? 0) -
      (shippingCost ?? 0) -
      returnShippingCost -
      sampleShippingCost -
      taxAmount -
      channelAdSpend -
      operationCost;
    const contributionMarginPct = netRevenue > 0 ? (contributionMargin / netRevenue) * 100 : 0;
    return {
      revenue: grossRevenue, orders, units, isLoading,
      allSKUs, rawSKUs, topSKUs: allSKUs, recentOrders, dailyRevenue,
      cancelledRevenue: cancelledRev, cancelledOrders: cancelledOrd, netRevenue,
      shippingCost, saleFee, packagingCost, operationCost,
      cmvAbsolute, cmvPct, taxAmount,
      contributionMargin, contributionMarginPct,
      channelAdSpend,
      ...extra,
    };
  };

  const cancelML = cancelled.byChannel?.ml || { revenue: 0, orders: 0 };
  const cancelSite = cancelled.byChannel?.site || { revenue: 0, orders: 0 };
  const cancelAtacado = cancelled.byChannel?.atacado || { revenue: 0, orders: 0 };
  const cancelShopee = cancelled.byChannel?.shopee || { revenue: 0, orders: 0 };
  const cancelTiktok = cancelled.byChannel?.tiktok || { revenue: 0, orders: 0 };

  return {
    totalAllChannelsRevenue, totalOperationCost,
    ml: buildChannel(
      ml?.revenue || 0, ml?.orderCount || 0, ml?.unitsSold || 0, mlLoading,
      mlSKUs, mlRawSKUs, (ml?.orders || []).slice(0, 15),
      ml?.byDate ?? getDailyRevenue(ml?.orders || [], "date_created", (o) => o.paid_amount ?? o.total_amount ?? 0),
      cancelML.revenue, cancelML.orders,
      ml?.shippingCost ?? null,
      ml?.saleFee ?? null,
      (ml?.orderCount || 0) * PACKAGING_COST_PER_ORDER,
      undefined,
      mlAdSpend,
    ),
    site: buildChannel(
      nsSite?.revenue || 0, nsSite?.orderCount || 0, nsSite?.unitsSold || 0, nsSiteLoading,
      siteSKUs, siteRawSKUs, (nsSite?.orders || []).slice(0, 15),
      nsSite?.byDate ?? getDailyRevenue(nsSite?.orders || [], "nuvemshop_created_at", (o) => o.total ?? 0),
      cancelSite.revenue, cancelSite.orders,
      (nsSite?.orderCount || 0) * NS_SHIPPING_COST_PER_ORDER,
      (nsSite?.revenue || 0) * NS_PAYMENT_FEE_PCT,
      (nsSite?.orderCount || 0) * PACKAGING_COST_PER_ORDER,
      undefined,
      siteTotalInvestimento,
    ),
    atacado: buildChannel(
      nsAtacado?.revenue || 0, nsAtacado?.orderCount || 0, nsAtacado?.unitsSold || 0, nsAtacadoLoading,
      atacadoSKUs, atacadoRawSKUs, (nsAtacado?.orders || []).slice(0, 15),
      nsAtacado?.byDate ?? getDailyRevenue(nsAtacado?.orders || [], "nuvemshop_created_at", (o) => o.total ?? 0),
      cancelAtacado.revenue, cancelAtacado.orders,
      null,
      null,
      null,
      undefined,
      metaAtacadoSpend,
    ),
    shopee: (() => {
      const shopeeNet = shopee?.revenue || 0;
      const shopeeSaleFee = shopeeNet * 0.20;
      return buildChannel(
        shopeeNet, shopee?.orderCount || 0, shopee?.unitsSold || 0, shopeeLoading,
        shopeeSKUs, shopeeRawSKUs, sortByDateDesc(shopee?.orders || []).slice(0, 15),
        shopee?.byDate ?? getDailyRevenue(shopee?.orders || [], "create_time", (o) => o.total_amount ?? 0),
        cancelShopee.revenue, cancelShopee.orders,
        null,
        shopeeSaleFee,
        (shopee?.orderCount || 0) * PACKAGING_COST_PER_ORDER,
      );
    })(),
    tiktok: buildChannel(
      tiktok?.revenue || 0, tiktok?.orderCount || 0, tiktok?.unitsSold || 0, tiktokLoading,
      tiktokSKUs, tiktokRawSKUs, sortByDateDesc(tiktok?.orders || []).slice(0, 15),
      tiktok?.byDate ?? getDailyRevenue(tiktok?.orders || [], "paid_time", (o) => {
        const orig = (o as any).original_total_product_price;
        const sellerDisc = (o as any).seller_discount ?? 0;
        return orig != null ? orig - sellerDisc : (o.sub_total ?? 0);
      }),
      cancelTiktok.revenue + (tiktok?.refundedRevenue || 0),
      cancelTiktok.orders + (tiktok?.refundedCount || 0),
      (tiktok?.sellerShippingCost || 0) > 0 ? tiktok?.sellerShippingCost : (tiktok?.shippingCost ?? null),
      tiktok?.saleFee ?? null,
      (tiktok?.orderCount || 0) * PACKAGING_COST_PER_ORDER,
      {
        platformDiscount: tiktok?.platformDiscount || 0,
        sampleCount: tiktok?.sampleCount || 0,
        sampleItems: tiktok?.sampleItems || [],
        sampleShippingCost: tiktok?.sampleShippingCost || 0,
        buyerShippingFee: tiktok?.buyerShippingFee || 0,
        saleFeeOrdersRevenue: tiktok?.saleFeeOrdersRevenue || 0,
        saleFeeOrdersCount: tiktok?.saleFeeOrdersCount || 0,
        ordersSaleFee: tiktok?.ordersSaleFee || 0,
        actualSaleFeeTotal: tiktok?.actualSaleFeeTotal || 0,
        taxesAndFeesTotal: tiktok?.taxesAndFeesTotal || 0,
        taxesAndFeesTotalAdjusted: tiktok?.taxesAndFeesTotalAdjusted || 0,
        estimatedExtraTaxes: tiktok?.estimatedExtraTaxes || 0,
        estimatedFeeRate: tiktok?.estimatedFeeRate || 0,
        estimatedFeeRateDaysUsed: tiktok?.estimatedFeeRateDaysUsed || 0,
        platformCommission: tiktok?.platformCommission || 0,
        affiliateCommission: tiktok?.affiliateCommission || 0,
        affiliateCommissionDirect: tiktok?.affiliateCommissionDirect || 0,
        affiliateAdsCommission: tiktok?.affiliateAdsCommission || 0,
        affiliatePartnerCommission: tiktok?.affiliatePartnerCommission || 0,
        referralFee: tiktok?.referralFee || 0,
        transactionFee: tiktok?.transactionFee || 0,
        serviceFee: tiktok?.serviceFee || 0,
        sellerShippingCost: tiktok?.sellerShippingCost || 0,
        financialReturnShippingCost: tiktok?.financialReturnShippingCost || 0,
        logisticsReimbursement: tiktok?.logisticsReimbursement || 0,
        logisticsReimbursementCount: tiktok?.logisticsReimbursementCount || 0,
        platformReimbursement: tiktok?.platformReimbursement || 0,
        returnShippingCost: tiktok?.financialReturnShippingCost || cancelled.tiktokShippingCostLost || 0,
        returnCount: tiktok?.returnCount || 0,
        returnRevenue: tiktok?.returnRevenue || 0,
        refundedCount: tiktok?.refundedCount || 0,
        refundedRevenue: tiktok?.refundedRevenue || 0,
      },
      tiktokAdSpend,
    ),
  };
}

function toBasicChannelData(summary?: SalesSummary) {
  if (!summary) return undefined;
  return {
    orders: [],
    items: [],
    revenue: summary.revenue,
    orderCount: summary.orderCount,
    unitsSold: summary.unitsSold,
  };
}

function toBasicTiktokChannelData(summary?: SalesSummary) {
  if (!summary) return undefined;
  return {
    orders: [],
    items: [],
    revenue: summary.revenue,
    orderCount: summary.orderCount,
    unitsSold: summary.unitsSold,
    shippingCost: 0,
    platformDiscount: 0,
    saleFee: 0,
    ordersSaleFee: 0,
    actualSaleFeeTotal: 0,
    taxesAndFeesTotal: 0,
    taxesAndFeesTotalAdjusted: 0,
    estimatedExtraTaxes: 0,
    estimatedFeeRate: 0,
    estimatedFeeRateDaysUsed: 0,
    platformCommission: 0,
    affiliateCommission: 0,
    affiliateCommissionDirect: 0,
    affiliateAdsCommission: 0,
    affiliatePartnerCommission: 0,
    referralFee: 0,
    transactionFee: 0,
    serviceFee: 0,
    sellerShippingCost: 0,
    financialReturnShippingCost: 0,
    logisticsReimbursement: 0,
    logisticsReimbursementCount: 0,
    platformReimbursement: 0,
    saleFeeOrdersRevenue: 0,
    saleFeeOrdersCount: 0,
    sampleCount: 0,
    sampleItems: [],
    sampleShippingCost: 0,
    buyerShippingFee: 0,
    returnCount: 0,
    returnRevenue: 0,
    returnShippingCost: 0,
    refundedCount: 0,
    refundedRevenue: 0,
  };
}

export default function SGCanais() {
  const [range, setRange] = useState(defaultRange);
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = (searchParams.get("channel") as Channel) || "site";
  // Sub-views (meta-ads, google-ads) only available for site/atacado
  const rawView = (searchParams.get("view") as CanaisView) || "dashboard";
  const availableViews = getChannelViews(activeTab);
  const activeView: CanaisView = availableViews.includes(rawView) ? rawView : "dashboard";
  const isMobile = useIsMobile();
  const [innerTab, setInnerTab] = useState<"dashboard" | "insights">("dashboard");
  const needsDashboardData = activeView === "dashboard";
  const hasCategoryBreakdown =
    needsDashboardData && (
    activeTab === "site" ||
    activeTab === "tiktok" ||
    activeTab === "ml" ||
    activeTab === "shopee"
    );

  const effectiveRange = useMemo(() => {
    const today = format(new Date(), "yyyy-MM-dd");
    if (range.endTime || range.startDate !== today || range.endDate !== today) return range;
    return {
      ...range,
      endTime: format(new Date(), "HH:mm:ss"),
    };
  }, [range.startDate, range.endDate, range.endTime]);

  const needsMlRaw = needsDashboardData && activeTab === "ml";
  const needsSiteRaw = needsDashboardData && activeTab === "site";
  const needsAtacadoRaw = needsDashboardData && activeTab === "atacado";
  const needsShopeeRaw = needsDashboardData && activeTab === "shopee";
  const needsTiktokRaw = needsDashboardData && activeTab === "tiktok";
  const needsSiteAds = needsDashboardData && activeTab === "site";
  const needsAtacadoAds = needsDashboardData && activeTab === "atacado";

  const setView = (v: CanaisView) => {
    if (v === "dashboard") {
      setSearchParams({ view: v, channel: activeTab }, { replace: true });
    } else {
      setSearchParams({ view: v, channel: activeTab }, { replace: true });
    }
  };

  // Single consolidated RPC for ALL 5 channel summaries (current + previous)
  // plus cancelled totals. The hook prefills the per-channel summary caches via
  // queryClient.setQueryData, so the useXxxSalesSummary calls below become
  // cache hits with zero network traffic. Replaces ~10 individual RPC calls.
  useDashboardOverview(effectiveRange, { enabled: needsDashboardData });

  const mlRaw = useMLOrders(effectiveRange, { enabled: needsMlRaw });
  const nsSiteRaw = useNSOrders(effectiveRange, "1116055", { enabled: needsSiteRaw });
  const nsAtacadoRaw = useNSOrders(effectiveRange, "4766214", { enabled: needsAtacadoRaw });
  const shopeeRaw = useShopeeOrders(effectiveRange, { enabled: needsShopeeRaw });
  const tiktokRaw = useTiktokOrders(effectiveRange, { enabled: needsTiktokRaw });
  const mlSummary = useMLSalesSummary(effectiveRange, { enabled: needsDashboardData && !needsMlRaw });
  const nsSiteSummary = useNSSalesSummary(effectiveRange, "1116055", { enabled: needsDashboardData && !needsSiteRaw });
  const nsAtacadoSummary = useNSSalesSummary(effectiveRange, "4766214", { enabled: needsDashboardData && !needsAtacadoRaw });
  const shopeeSummary = useShopeeSalesSummary(effectiveRange, { enabled: needsDashboardData && !needsShopeeRaw });
  const tiktokSummary = useTiktokSalesSummary(effectiveRange, { enabled: needsDashboardData && !needsTiktokRaw });
  const cancelled = useCancelledOrdersSummary(effectiveRange, { enabled: needsDashboardData });
  const { data: purchaseOrders = [] } = usePurchaseOrders(needsDashboardData);
  const kitsQuery = useSkuKits(needsDashboardData);
  const costMap = useSkuCostWithKits(purchaseOrders, kitsQuery.data);
  const hierarchy = useSkuHierarchy(needsDashboardData);
  // Meta insights — site excludes atacado account, atacado fetches only its own
  const metaInsightsSite = useMetaInsights(effectiveRange, null, ATACADO_META_ACCOUNT_ID, { enabled: needsSiteAds });
  const metaInsightsAtacado = useMetaInsights(effectiveRange, ATACADO_META_ACCOUNT_ID, undefined, { enabled: needsAtacadoAds });
  const googleAdsInsights = useGoogleAdsInsights(effectiveRange, { enabled: needsSiteAds });
  const mlAds = useMLAdsKPIs(effectiveRange, needsMlRaw);
  const tiktokAds = useTiktokAdsInsights(effectiveRange, { enabled: needsDashboardData && activeTab === "tiktok" });
  const tiktokSkuProductRevenue = useTiktokSkuProductRevenue(effectiveRange, { enabled: needsDashboardData && activeTab === "tiktok" });

  // ── Previous period (same length, shifted back) ───────────────────────
  // When the current range ends today, cap the previous range at the same
  // wall-clock time so deltas compare e.g. "hoje até 08:54" vs "ontem até
  // 08:54" instead of today-partial vs yesterday-full (which inflates the
  // prev side and distorts the badge).
  const prevRange = useMemo(() => {
    const base = getPreviousRange(effectiveRange);
    return effectiveRange.endTime ? { ...base, endTime: effectiveRange.endTime } : base;
  }, [effectiveRange]);
  const prevMlRaw = useMLOrders(prevRange, { enabled: needsMlRaw });
  const prevNsSiteRaw = useNSOrders(prevRange, "1116055", { enabled: needsSiteRaw });
  const prevNsAtacadoRaw = useNSOrders(prevRange, "4766214", { enabled: needsAtacadoRaw });
  const prevShopeeRaw = useShopeeOrders(prevRange, { enabled: needsShopeeRaw });
  const prevTiktokRaw = useTiktokOrders(prevRange, { enabled: needsTiktokRaw });
  const prevMlSummary = useMLSalesSummary(prevRange, { enabled: needsDashboardData && !needsMlRaw });
  const prevNsSiteSummary = useNSSalesSummary(prevRange, "1116055", { enabled: needsDashboardData && !needsSiteRaw });
  const prevNsAtacadoSummary = useNSSalesSummary(prevRange, "4766214", { enabled: needsDashboardData && !needsAtacadoRaw });
  const prevShopeeSummary = useShopeeSalesSummary(prevRange, { enabled: needsDashboardData && !needsShopeeRaw });
  const prevTiktokSummary = useTiktokSalesSummary(prevRange, { enabled: needsDashboardData && !needsTiktokRaw });
  const prevCancelled = useCancelledOrdersSummary(prevRange, { enabled: needsDashboardData });
  const prevMetaInsightsSite = useMetaInsights(prevRange, null, ATACADO_META_ACCOUNT_ID, { enabled: needsSiteAds });
  const prevMetaInsightsAtacado = useMetaInsights(prevRange, ATACADO_META_ACCOUNT_ID, undefined, { enabled: needsAtacadoAds });
  const prevGoogleAdsInsights = useGoogleAdsInsights(prevRange, { enabled: needsSiteAds });
  const prevMlAds = useMLAdsKPIs(prevRange, needsMlRaw);
  const nsCustomerMetrics = useNSCustomerMetrics(effectiveRange, "1116055", { enabled: needsSiteRaw });
  const prevNsCustomerMetrics = useNSCustomerMetrics(prevRange, "1116055", { enabled: needsSiteRaw });
  const skuCategories = useSkuCategories(hasCategoryBreakdown);
  const stock = useStock({ enabled: needsDashboardData });
  const stockMap = useMemo(() => {
    const m = new Map<string, { blingStock: number; mlStock: number }>();
    for (const r of stock.rows) {
      m.set(r.sku, { blingStock: r.blingStock, mlStock: r.mlStock });
    }
    return m;
  }, [stock.rows]);

  const metaSiteSpend = metaInsightsSite.data?.totalSpend ?? 0;
  const googleAdsSpend = googleAdsInsights.data?.totalSpend ?? 0;
  const siteTotalInvestimento = metaSiteSpend + googleAdsSpend;
  const metaAtacadoSpend = metaInsightsAtacado.data?.totalSpend ?? 0;
  const tiktokAdSpend = tiktokAds.data?.spend ?? 0;

  const mlData = needsMlRaw ? mlRaw.data : toBasicChannelData(mlSummary.data);
  const nsSiteData = needsSiteRaw ? nsSiteRaw.data : toBasicChannelData(nsSiteSummary.data);
  const nsAtacadoData = needsAtacadoRaw ? nsAtacadoRaw.data : toBasicChannelData(nsAtacadoSummary.data);
  const shopeeData = needsShopeeRaw ? shopeeRaw.data : toBasicChannelData(shopeeSummary.data);
  const tiktokData = needsTiktokRaw ? tiktokRaw.data : toBasicTiktokChannelData(tiktokSummary.data);

  const prevMlData = needsMlRaw ? prevMlRaw.data : toBasicChannelData(prevMlSummary.data);
  const prevNsSiteData = needsSiteRaw ? prevNsSiteRaw.data : toBasicChannelData(prevNsSiteSummary.data);
  const prevNsAtacadoData = needsAtacadoRaw ? prevNsAtacadoRaw.data : toBasicChannelData(prevNsAtacadoSummary.data);
  const prevShopeeData = needsShopeeRaw ? prevShopeeRaw.data : toBasicChannelData(prevShopeeSummary.data);
  const prevTiktokData = needsTiktokRaw ? prevTiktokRaw.data : toBasicTiktokChannelData(prevTiktokSummary.data);

  const mlLoading = needsMlRaw ? mlRaw.isLoading : mlSummary.isLoading;
  const nsSiteLoading = needsSiteRaw ? nsSiteRaw.isLoading : nsSiteSummary.isLoading;
  const nsAtacadoLoading = needsAtacadoRaw ? nsAtacadoRaw.isLoading : nsAtacadoSummary.isLoading;
  const shopeeLoading = needsShopeeRaw ? shopeeRaw.isLoading : shopeeSummary.isLoading;
  const tiktokLoading = needsTiktokRaw ? tiktokRaw.isLoading : tiktokSummary.isLoading;

  const prevMlLoading = needsMlRaw ? prevMlRaw.isLoading : prevMlSummary.isLoading;
  const prevNsSiteLoading = needsSiteRaw ? prevNsSiteRaw.isLoading : prevNsSiteSummary.isLoading;
  const prevNsAtacadoLoading = needsAtacadoRaw ? prevNsAtacadoRaw.isLoading : prevNsAtacadoSummary.isLoading;
  const prevShopeeLoading = needsShopeeRaw ? prevShopeeRaw.isLoading : prevShopeeSummary.isLoading;
  const prevTiktokLoading = needsTiktokRaw ? prevTiktokRaw.isLoading : prevTiktokSummary.isLoading;

  // Heavy SKU pipeline (getAllSKUs + mergeWithHierarchy) split per channel so a
  // single channel refetch doesn't re-merge SKUs for all 5. Only the channel
  // whose items changed reruns. Hierarchy/costMap rarely change.
  const childToParentMap = hierarchy.data?.childToParentMap ?? new Map<string, string>();
  const hierarchyMap = hierarchy.data?.hierarchyMap;
  const mlSKUPair = useMemo(() => {
    const raw = getAllSKUs(mlData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [mlData?.items, childToParentMap, hierarchyMap]);
  const siteSKUPair = useMemo(() => {
    const raw = getAllSKUs(nsSiteData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [nsSiteData?.items, childToParentMap, hierarchyMap]);
  const atacadoSKUPair = useMemo(() => {
    const raw = getAllSKUs(nsAtacadoData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [nsAtacadoData?.items, childToParentMap, hierarchyMap]);
  const shopeeSKUPair = useMemo(() => {
    const raw = getAllSKUs(shopeeData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [shopeeData?.items, childToParentMap, hierarchyMap]);
  const tiktokSKUPair = useMemo(() => {
    const raw = getAllSKUs(tiktokData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [tiktokData?.items, childToParentMap, hierarchyMap]);

  const channelData = useMemo(() => buildChannelDataSet({
    ml: mlData, nsSite: nsSiteData, nsAtacado: nsAtacadoData, shopee: shopeeData, tiktok: tiktokData,
    mlLoading, nsSiteLoading, nsAtacadoLoading, shopeeLoading, tiktokLoading,
    preComputedSKUs: { ml: mlSKUPair, site: siteSKUPair, atacado: atacadoSKUPair, shopee: shopeeSKUPair, tiktok: tiktokSKUPair },
    cancelled,
    hierarchyData: hierarchy.data, costMap,
    mlAdSpend: mlAds.data?.totalCost ?? 0,
    siteTotalInvestimento,
    metaAtacadoSpend,
    tiktokAdSpend,
    range: effectiveRange,
  }), [mlData, nsSiteData, nsAtacadoData, shopeeData, tiktokData, mlLoading, nsSiteLoading, nsAtacadoLoading, shopeeLoading, tiktokLoading, hierarchy.data, costMap, cancelled, mlAds.data, siteTotalInvestimento, metaAtacadoSpend, tiktokAdSpend, effectiveRange, mlSKUPair, siteSKUPair, atacadoSKUPair, shopeeSKUPair, tiktokSKUPair]);

  // Previous-period equivalent — used for delta badges on cards
  const prevSiteTotalInvestimento = (prevMetaInsightsSite.data?.totalSpend ?? 0) + (prevGoogleAdsInsights.data?.totalSpend ?? 0);
  const prevMetaAtacadoSpend = prevMetaInsightsAtacado.data?.totalSpend ?? 0;
  const prevTiktokAds = useTiktokAdsInsights(prevRange, { enabled: needsDashboardData && activeTab === "tiktok" });
  const prevTiktokAdSpend = prevTiktokAds.data?.spend ?? 0;
  const prevMlSKUPair = useMemo(() => {
    const raw = getAllSKUs(prevMlData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [prevMlData?.items, childToParentMap, hierarchyMap]);
  const prevSiteSKUPair = useMemo(() => {
    const raw = getAllSKUs(prevNsSiteData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [prevNsSiteData?.items, childToParentMap, hierarchyMap]);
  const prevAtacadoSKUPair = useMemo(() => {
    const raw = getAllSKUs(prevNsAtacadoData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [prevNsAtacadoData?.items, childToParentMap, hierarchyMap]);
  const prevShopeeSKUPair = useMemo(() => {
    const raw = getAllSKUs(prevShopeeData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [prevShopeeData?.items, childToParentMap, hierarchyMap]);
  const prevTiktokSKUPair = useMemo(() => {
    const raw = getAllSKUs(prevTiktokData?.items || []);
    return { raw, merged: mergeWithHierarchy(raw, childToParentMap, hierarchyMap) };
  }, [prevTiktokData?.items, childToParentMap, hierarchyMap]);

  const prevChannelData = useMemo(() => buildChannelDataSet({
    ml: prevMlData, nsSite: prevNsSiteData, nsAtacado: prevNsAtacadoData, shopee: prevShopeeData, tiktok: prevTiktokData,
    mlLoading: prevMlLoading, nsSiteLoading: prevNsSiteLoading, nsAtacadoLoading: prevNsAtacadoLoading, shopeeLoading: prevShopeeLoading, tiktokLoading: prevTiktokLoading,
    preComputedSKUs: { ml: prevMlSKUPair, site: prevSiteSKUPair, atacado: prevAtacadoSKUPair, shopee: prevShopeeSKUPair, tiktok: prevTiktokSKUPair },
    cancelled: prevCancelled,
    hierarchyData: hierarchy.data, costMap,
    mlAdSpend: prevMlAds.data?.totalCost ?? 0,
    siteTotalInvestimento: prevSiteTotalInvestimento,
    metaAtacadoSpend: prevMetaAtacadoSpend,
    tiktokAdSpend: prevTiktokAdSpend,
    range: prevRange,
  }), [prevMlData, prevNsSiteData, prevNsAtacadoData, prevShopeeData, prevTiktokData, prevMlLoading, prevNsSiteLoading, prevNsAtacadoLoading, prevShopeeLoading, prevTiktokLoading, hierarchy.data, costMap, prevCancelled, prevMlAds.data, prevSiteTotalInvestimento, prevMetaAtacadoSpend, prevTiktokAdSpend, prevRange, prevMlSKUPair, prevSiteSKUPair, prevAtacadoSKUPair, prevShopeeSKUPair, prevTiktokSKUPair]);

  const { totalAllChannelsRevenue, totalOperationCost, ...channels } = channelData;
  const { ...prevChannels } = (({ totalAllChannelsRevenue: _a, totalOperationCost: _b, ...rest }) => rest)(prevChannelData);

  const active = channels[activeTab] as typeof channels["tiktok"];
  const prevActive = prevChannels[activeTab] as typeof channels["tiktok"];
  const ticketMedio = active.orders > 0 ? active.netRevenue / active.orders : 0;
  const tiktokAdsByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of tiktokAds.data?.productTotals ?? []) {
      map.set(row.id, row.spend);
    }
    return map;
  }, [tiktokAds.data]);
  const tiktokAdsTypeBreakdown = useMemo(() => {
    return (tiktokAds.data?.typeBreakdown ?? []).filter((row) =>
      row.spendBeforeTax > 0 || row.gross_revenue > 0 || row.orders > 0
    );
  }, [tiktokAds.data]);
  const tiktokRevenueByProduct = useMemo(() => {
    const map = new Map<string, number>();
    if (tiktokSkuProductRevenue.data?.length) {
      for (const row of tiktokSkuProductRevenue.data) {
        for (const [productId, revenue] of Object.entries(row.productRevenue)) {
          map.set(productId, (map.get(productId) ?? 0) + revenue);
        }
      }
      return map;
    }
    for (const sku of (channels.tiktok.rawSKUs ?? []) as TopSKU[]) {
      for (const [productId, revenue] of Object.entries(sku.productRevenue)) {
        map.set(productId, (map.get(productId) ?? 0) + revenue);
      }
    }
    return map;
  }, [channels.tiktok.rawSKUs, tiktokSkuProductRevenue.data]);
  const tiktokProductRevenueBySku = useMemo(() => {
    const map = new Map<string, Record<string, number>>();
    const childToParent = hierarchy.data?.childToParentMap ?? new Map<string, string>();
    const mergeRevenue = (sku: string, productRevenue: Record<string, number>) => {
      const existing = map.get(sku) ?? {};
      for (const [productId, revenue] of Object.entries(productRevenue)) {
        existing[productId] = (existing[productId] ?? 0) + revenue;
      }
      map.set(sku, existing);
    };
    for (const row of tiktokSkuProductRevenue.data ?? []) {
      mergeRevenue(row.sku, row.productRevenue);
      const parentSku = childToParent.get(row.sku);
      if (parentSku) mergeRevenue(parentSku, row.productRevenue);
    }
    return map;
  }, [hierarchy.data, tiktokSkuProductRevenue.data]);
  const visibleTopSkus = active.topSKUs;
  const getTiktokSkuAdSpend = (sku: TopSKU) => {
    let spend = 0;
    const productRevenue = tiktokProductRevenueBySku.get(sku.sku) ?? sku.productRevenue;
    for (const [productId, skuProductRevenue] of Object.entries(productRevenue)) {
      const productSpend = tiktokAdsByProduct.get(productId) ?? 0;
      const totalProductRevenue = tiktokRevenueByProduct.get(productId) ?? 0;
      if (productSpend > 0 && totalProductRevenue > 0) {
        spend += productSpend * (skuProductRevenue / totalProductRevenue);
      }
    }
    return spend;
  };
  const getTiktokSkuBonifications = (skuRevenue: number) => {
    const tt = active as typeof channels["tiktok"];
    const share = active.netRevenue > 0 ? skuRevenue / active.netRevenue : 0;
    return ((tt.platformDiscount ?? 0) + (tt.logisticsReimbursement ?? 0)) * share;
  };
  const getTiktokAllocatedCosts = (skuRevenue: number) => {
    const tt = active as typeof channels["tiktok"];
    const returnShippingCost = tt.returnShippingCost ?? 0;
    const totalCosts = Math.max(
      0,
      (active.saleFee ?? 0) +
        (active.shippingCost ?? 0) +
        (active.packagingCost ?? 0) +
        (active.taxAmount ?? 0) +
        (active.operationCost ?? 0) +
        returnShippingCost,
    );
    const share = active.netRevenue > 0 ? skuRevenue / active.netRevenue : 0;
    return totalCosts * share;
  };
  const isChannelFetching =
    active.isLoading ||
    (activeTab === "ml" && (mlRaw.isFetching || prevMlRaw.isFetching || mlAds.isFetching || prevMlAds.isFetching)) ||
    (activeTab === "site" && (
      nsSiteRaw.isFetching ||
      prevNsSiteRaw.isFetching ||
      metaInsightsSite.isFetching ||
      prevMetaInsightsSite.isFetching ||
      googleAdsInsights.isFetching ||
      prevGoogleAdsInsights.isFetching ||
      nsCustomerMetrics.isFetching ||
      prevNsCustomerMetrics.isFetching
    )) ||
    (activeTab === "atacado" && (
      nsAtacadoRaw.isFetching ||
      prevNsAtacadoRaw.isFetching ||
      metaInsightsAtacado.isFetching ||
      prevMetaInsightsAtacado.isFetching
    )) ||
    (activeTab === "shopee" && (shopeeRaw.isFetching || prevShopeeRaw.isFetching)) ||
    (activeTab === "tiktok" && (tiktokRaw.isFetching || prevTiktokRaw.isFetching || tiktokAds.isFetching || prevTiktokAds.isFetching));

  const categoryBreakdown = useMemo(() => {
    const catMap = skuCategories.data?.map;
    const childToParent = hierarchy.data?.childToParentMap ?? new Map<string, string>();
    // Use rawSKUs (pre-hierarchy) so each SKU maps to its own category
    const rawSKUs = (active as any).rawSKUs as TopSKU[] | undefined;
    if (!catMap || !rawSKUs?.length) return [];

    const catAgg = new Map<string, { revenue: number; cmv: number; qty: number; subs: Map<string, { revenue: number; cmv: number; qty: number }> }>();
    let uncategorizedRev = 0;
    let uncategorizedCmv = 0;
    let uncategorizedQty = 0;

    for (const sku of rawSKUs) {
      // Resolve cost: try SKU directly, then fall back to parent SKU cost
      const cost = costMap.get(sku.sku) || (childToParent.has(sku.sku) ? costMap.get(childToParent.get(sku.sku)!) : undefined);
      const skuCmv = cost ? cost.weightedAvgCost * sku.qty : 0;

      const cat = resolveSkuCategory(catMap, sku.sku, childToParent);
      if (!cat) {
        uncategorizedRev += sku.revenue;
        uncategorizedCmv += skuCmv;
        uncategorizedQty += sku.qty;
        continue;
      }
      const existing = catAgg.get(cat.categoria) || { revenue: 0, cmv: 0, qty: 0, subs: new Map() };
      existing.revenue += sku.revenue;
      existing.cmv += skuCmv;
      existing.qty += sku.qty;
      const sub = existing.subs.get(cat.subcategoria) || { revenue: 0, cmv: 0, qty: 0 };
      sub.revenue += sku.revenue;
      sub.cmv += skuCmv;
      sub.qty += sku.qty;
      existing.subs.set(cat.subcategoria, sub);
      catAgg.set(cat.categoria, existing);
    }

    if (uncategorizedRev > 0) {
      catAgg.set("SEM CATEGORIA", {
        revenue: uncategorizedRev,
        cmv: uncategorizedCmv,
        qty: uncategorizedQty,
        subs: new Map([["Sem categoria", { revenue: uncategorizedRev, cmv: uncategorizedCmv, qty: uncategorizedQty }]]),
      });
    }

    return Array.from(catAgg.entries())
      .map(([name, data]) => ({
        name,
        revenue: data.revenue,
        cmv: data.cmv,
        qty: data.qty,
        subs: Array.from(data.subs.entries())
          .map(([subName, sub]) => ({ name: subName, revenue: sub.revenue, cmv: sub.cmv, qty: sub.qty }))
          .sort((a, b) => b.revenue - a.revenue),
      }))
      .sort((a, b) => b.revenue - a.revenue);
  }, [(active as any).rawSKUs, skuCategories.data, costMap, hierarchy.data]);

  return (
    <div className="flex min-h-full" style={{ alignItems: "flex-start" }}>
      {/* Channel + sub-view navigation now lives in the main sidebar (SGSidebar). */}
      {/* The legacy ChannelSidebar / CanaisSubSidebar are hidden on desktop. */}

      {(activeTab === "tiktok" || activeTab === "ml") && availableViews.length > 1 && activeView !== "dashboard" && (
        <div className="lg:hidden fixed top-0 left-0 right-0 z-30 flex gap-2 px-4 pt-4 pb-3 overflow-x-auto sg-scroll shrink-0 border-b border-sg-border-subtle bg-sg-bg">
          {availableViews.map((v) => {
            const isActive = activeView === v;
            return (
              <button
                key={v}
                onClick={() => setView(v)}
                className={cn(
                  "flex items-center gap-1.5 px-4 py-2 min-h-[44px] rounded-full text-sg-xs font-medium shrink-0 border transition-all",
                  isActive ? "border-sg-info bg-sg-info-bg text-sg-info" : "border-transparent bg-black/[0.04] text-sg-text-tertiary"
                )}
              >
                {viewLabels[v]}
              </button>
            );
          })}
        </div>
      )}

      {/* Meta Ads / Google Ads views — available for site and atacado */}
      {CHANNELS_WITH_ADS.includes(activeTab) && activeView === "meta-ads" && <MetaAdsView channel={activeTab as "site" | "atacado"} />}
      {CHANNELS_WITH_ADS.includes(activeTab) && activeView === "google-ads" && <GoogleAdsView />}
      {activeTab === "site" && activeView === "affiliates" && (
        <AffiliatesView range={range} onRangeChange={setRange} />
      )}
      {activeTab === "tiktok" && activeView === "finance" && (
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden pt-[72px] lg:pt-0">
          <TiktokFinanceView range={range} onRangeChange={setRange} />
        </div>
      )}
      {activeTab === "ml" && activeView === "finance" && (
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden pt-[72px] lg:pt-0">
          <MLFinanceView range={range} onRangeChange={setRange} />
        </div>
      )}
      {/* Dashboard view (existing content) */}
      {activeView === "dashboard" && (
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Mobile view picker */}
        {availableViews.length > 1 && (
        <div className="flex lg:hidden gap-2 px-4 pt-4 pb-3 overflow-x-auto sg-scroll shrink-0 border-b border-sg-border-subtle">
          {availableViews.map((v) => {
            const isActive = activeView === v;
            return (
              <button
                key={v}
                onClick={() => setView(v)}
                className={cn(
                  "flex items-center gap-1.5 px-4 py-2 min-h-[44px] rounded-full text-sg-xs font-medium shrink-0 border transition-all",
                  isActive ? "border-sg-info bg-sg-info-bg text-sg-info" : "border-transparent bg-black/[0.04] text-sg-text-tertiary"
                )}
              >
                {viewLabels[v]}
              </button>
            );
          })}
        </div>
        )}

        {/* Mobile channel picker */}
        <div className="flex lg:hidden gap-2 px-4 pt-3 pb-3 overflow-x-auto sg-scroll shrink-0 border-b border-sg-border-subtle">
          {(["site", "atacado", "ml", "shopee", "tiktok"] as Channel[]).map((ch) => {
            const cfg = channelConfig[ch];
            const isActive = activeTab === ch;
            return (
              <button
                key={ch}
                onClick={() => {
                  setSearchParams({ view: "dashboard", channel: ch }, { replace: true });
                  setInnerTab("dashboard");
                }}
                className={cn(
                  "flex items-center gap-1.5 px-4 py-2 min-h-[44px] rounded-full text-sg-xs font-medium shrink-0 border transition-all",
                  isActive ? "border-current" : "border-transparent bg-black/[0.04] text-sg-text-tertiary"
                )}
                style={isActive ? {
                  background: `${cfg.color}20`,
                  color: cfg.color,
                } : undefined}
              >
                {cfg.label}
              </button>
            );
          })}
        </div>

      <div className="flex-1 min-w-0 overflow-auto sg-scroll p-4 lg:p-8 max-w-[1400px]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 lg:mb-8">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-sg-text-primary">
            {channelConfig[activeTab].label}
          </h1>
          <p className="text-sg-sm mt-1 text-sg-text-tertiary">
            Visao detalhada do canal
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5 text-xs text-sg-text-tertiary">
            <span className="relative flex h-2 w-2">
              <span className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${isChannelFetching ? "animate-ping bg-amber-400" : "animate-ping bg-green-400"}`} />
              <span className={`relative inline-flex rounded-full h-2 w-2 ${isChannelFetching ? "bg-amber-500" : "bg-green-500"}`} />
            </span>
            {isChannelFetching ? "Carregando" : "Tempo real"}
          </div>
          <PeriodFilter value={range} onChange={setRange} />
        </div>
      </div>

        {active.isLoading ? (
        <>
          {/* KPI Row 1 skeletons -- 5 columns */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2 mb-2">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-[72px] rounded-xl" />
            ))}
          </div>
          {/* KPI Row 2 skeletons -- 6 columns */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2 mb-2">
            {[...Array(6)].map((_, i) => (
              <Skeleton key={i} className="h-[64px] rounded-xl" />
            ))}
          </div>
          {/* KPI Row 3 skeletons -- 3 columns */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-2">
            {[...Array(3)].map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
          {/* Chart skeleton */}
          <Skeleton className="h-[260px] rounded-xl mb-6" />
          {/* Two table skeletons side by side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Skeleton className="h-[360px] rounded-xl" />
            <Skeleton className="h-[360px] rounded-xl" />
          </div>
        </>
      ) : (
        <>
          {/* Dashboard / Insights toggle — Site only */}
          {activeTab === "site" && (
            <div className="flex gap-1 mb-3 p-1 rounded-lg bg-black/[0.04] w-fit">
              {(["dashboard", "insights"] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setInnerTab(tab)}
                  className={cn(
                    "px-4 py-1.5 rounded-md text-sg-xs font-semibold transition-all",
                    innerTab === tab
                      ? "bg-black/[0.08] text-sg-text-primary"
                      : "text-sg-text-tertiary hover:text-sg-text-secondary"
                  )}
                >
                  {tab === "dashboard" ? "Dashboard" : "Insights"}
                </button>
              ))}
            </div>
          )}

          {/* Insights P&L view (Site only) */}
          {activeTab === "site" && innerTab === "insights" ? (
            <InsightsView range={range} />
          ) : (
          <>
          {/* Hero KPI -- Faturamento Bruto */}
          <motion.div className="mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              <SGKPIHero
                label="Faturamento Bruto"
                value={formatCurrency(active.revenue)}
                channelColor={channelConfig[activeTab].color}
                delta={computeDelta(active.revenue, prevActive?.revenue)}
              />
            </motion.div>
          </motion.div>

          {/* Row 1 -- Bruto breakdown */}
          {(() => {
            const tiktokBuyerShipping =
              activeTab === "tiktok" ? (active as typeof channels["tiktok"]).buyerShippingFee || 0 : 0;
            const prevTiktokBuyerShipping =
              activeTab === "tiktok" ? ((prevActive as typeof channels["tiktok"])?.buyerShippingFee || 0) : 0;
            const displayNetRevenue = active.netRevenue + tiktokBuyerShipping;
            const prevDisplayNetRevenue = (prevActive?.netRevenue || 0) + prevTiktokBuyerShipping;
            const hasBuyerShipping = activeTab === "tiktok" && tiktokBuyerShipping > 0;
            const cols = hasBuyerShipping ? "lg:grid-cols-4" : "lg:grid-cols-3";

            const curFeePct = active.saleFee != null && displayNetRevenue > 0 ? (active.saleFee / displayNetRevenue) * 100 : null;
            const prevFeePct = prevActive && prevActive.saleFee != null && prevDisplayNetRevenue > 0
              ? (prevActive.saleFee / prevDisplayNetRevenue) * 100
              : null;
            const feeDelta = curFeePct != null && prevFeePct != null
              ? {
                  pct: curFeePct - prevFeePct,
                  isGood: curFeePct - prevFeePct <= 0,   // menor % = melhor
                  previous: prevFeePct,
                  previousFormatted: `${prevFeePct.toFixed(1).replace('.', ',')}%`,
                  unitSuffix: 'pp',
                }
              : null;
            const tiktokFeeCoverage = activeTab === "tiktok" && active.orders > 0
              ? `${(((active as typeof channels["tiktok"]).saleFeeOrdersCount || 0) / active.orders * 100).toFixed(1).replace('.', ',')}%`
              : undefined;

            return (
              <motion.div className={`grid grid-cols-2 ${cols} gap-2 mb-2`} variants={kpiContainerVariants} initial="hidden" animate="visible">
                <motion.div variants={kpiItemVariants}>
                  <SGKPICard
                    label="Vend. Canceladas"
                    value={formatCurrency(active.cancelledRevenue)}
                    subtitle={active.revenue > 0 ? formatPercent((active.cancelledRevenue / active.revenue) * 100) : undefined}
                    channelColor={channelConfig[activeTab].color}
                    isNegative={active.cancelledRevenue > 0}
                    hoverContent={activeTab === "tiktok" ? (() => {
                      const tt = active as typeof channels["tiktok"];
                      const cancelOnly = active.cancelledRevenue - (tt.refundedRevenue ?? 0);
                      return (
                        <div className="space-y-1.5">
                          <div className="flex justify-between items-center" style={{ fontSize: 10 }}>
                            <span style={{ color: 'var(--sg-text-secondary)' }}>Cancelamentos</span>
                            <span className="tabular-nums font-medium" style={{ color: 'rgb(var(--sg-text-primary))' }}>{formatCurrency(cancelOnly)}</span>
                          </div>
                          <div className="flex justify-between items-center" style={{ fontSize: 10 }}>
                            <span style={{ color: 'var(--sg-text-secondary)' }}>Reembolsos concluídos ({tt.refundedCount})</span>
                            <span className="tabular-nums font-medium" style={{ color: '#fca5a5' }}>{formatCurrency(tt.refundedRevenue ?? 0)}</span>
                          </div>
                          {(tt.returnCount ?? 0) - (tt.refundedCount ?? 0) > 0 && (
                            <div className="flex justify-between items-center" style={{ fontSize: 10 }}>
                              <span style={{ color: 'var(--sg-text-tertiary)' }}>Devoluções pendentes ({(tt.returnCount ?? 0) - (tt.refundedCount ?? 0)})</span>
                              <span className="tabular-nums" style={{ color: 'var(--sg-text-tertiary)' }}>{formatCurrency((tt.returnRevenue ?? 0) - (tt.refundedRevenue ?? 0))}</span>
                            </div>
                          )}
                        </div>
                      );
                    })() : undefined}
                  />
                </motion.div>
                <motion.div variants={kpiItemVariants}>
                  <SGKPICard
                    label="Fat. Liquido"
                    value={formatCurrency(displayNetRevenue)}
                    subtitle={active.revenue > 0 ? formatPercent((displayNetRevenue / active.revenue) * 100) : undefined}
                    channelColor={channelConfig[activeTab].color}
                    delta={computeDelta(displayNetRevenue, prevDisplayNetRevenue)}
                    expandContent={activeTab === "tiktok" ? (
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-black/50">Produtos líquidos</span>
                          <span className="text-black/85 font-medium">{formatCurrency(active.netRevenue)}</span>
                        </div>
                        <div className="flex justify-between text-[11px]">
                          <span className="text-black/50">Frete comprador</span>
                          <span className="text-black/85 font-medium">{formatCurrency(tiktokBuyerShipping)}</span>
                        </div>
                        <div className="flex justify-between text-[11px] border-t border-sg-border pt-1.5">
                          <span className="text-black/60">Fat. líquido exibido</span>
                          <span className="text-black font-medium">{formatCurrency(displayNetRevenue)}</span>
                        </div>
                      </div>
                    ) : undefined}
                  />
                </motion.div>
                {hasBuyerShipping && (
                  <motion.div variants={kpiItemVariants}>
                    <SGKPICard
                      label="Frete Comprador"
                      value={formatCurrency(tiktokBuyerShipping)}
                      subtitle="incluido no Fat. Liquido"
                      channelColor={channelConfig[activeTab].color}
                    />
                  </motion.div>
                )}
                <motion.div variants={kpiItemVariants}>
                  <SGKPICard
                    label="Taxa de Vendas"
                    labelSuffix={tiktokFeeCoverage}
                    value={active.saleFee != null ? formatCurrency(active.saleFee) : undefined}
                    subtitle={activeTab === "site"
                      ? "4,5% líquido"
                      : active.saleFee != null && displayNetRevenue > 0 ? formatPercent((active.saleFee / displayNetRevenue) * 100) : undefined}
                    channelColor={channelConfig[activeTab].color}
                    delta={active.saleFee != null ? feeDelta : null}
                    expandContent={activeTab === "tiktok" && active.saleFee != null && active.saleFee > 0 ? (() => {
                      const tiktokExtra = active as typeof channels["tiktok"];
                      const feeRev = tiktokExtra.saleFeeOrdersRevenue || 0;
                      const hasRealBreakdown = (tiktokExtra.taxesAndFeesTotal || 0) > 0;
                      const platformFees = hasRealBreakdown
                        ? (tiktokExtra.platformCommission || 0) + (tiktokExtra.referralFee || 0) + (tiktokExtra.transactionFee || 0) + (tiktokExtra.serviceFee || 0)
                        : feeRev * 0.12;
                      const affiliateComm = hasRealBreakdown
                        ? (tiktokExtra.affiliateCommission || 0)
                        : Math.max(0, (tiktokExtra.actualSaleFeeTotal || active.saleFee) - platformFees);
                      const items: [string, number][] = [
                        ["Taxas TikTok", platformFees],
                        [feeRev > 0 ? `Comissao afiliados (${formatPercent((affiliateComm / feeRev) * 100)})` : "Comissao afiliados", affiliateComm],
                        ["Taxas reais no statement", tiktokExtra.taxesAndFeesTotal || 0],
                        ["Estimativa pendente", tiktokExtra.estimatedExtraTaxes || 0],
                      ];
                      return (
                        <div className="space-y-1.5">
                          {items.map(([label, val]) => (
                            <div key={label} className="flex justify-between items-center" style={{ fontSize: 10 }}>
                              <span style={{ color: 'var(--sg-text-secondary)' }}>{label}</span>
                              <span className="tabular-nums font-medium" style={{ color: 'rgb(var(--sg-text-primary))' }}>
                                {formatCurrency(val)}
                              </span>
                            </div>
                          ))}
                        </div>
                      );
                    })() : undefined}
                  />
                </motion.div>
              </motion.div>
            );
          })()}

          {activeTab === "tiktok" && (
            <motion.div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
              <motion.div variants={kpiItemVariants}>
                <SGKPICard
                  label="Subsidios TikTok"
                  value={formatCurrency((active as typeof channels["tiktok"]).platformDiscount || 0)}
                  subtitle="cupons pagos pela plataforma"
                  channelColor={channelConfig[activeTab].color}
                  isPositive={((active as typeof channels["tiktok"]).platformDiscount || 0) > 0}
                />
              </motion.div>
              <motion.div variants={kpiItemVariants}>
                <SGKPICard
                  label="Extravios Recebidos"
                  value={formatCurrency((active as typeof channels["tiktok"]).logisticsReimbursement || 0)}
                  subtitle={`${formatNumber((active as typeof channels["tiktok"]).logisticsReimbursementCount || 0)} reembolsos`}
                  channelColor={channelConfig[activeTab].color}
                  isPositive={((active as typeof channels["tiktok"]).logisticsReimbursement || 0) > 0}
                />
              </motion.div>
            </motion.div>
          )}

          {/* Row 2 -- Custos: Custo Produto | Embalagem | Custo Envio | Impostos | Investimento | Custo Operação */}
          <motion.div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2 mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              {(() => {
                const curCmvPct = active.netRevenue > 0 ? (active.cmvAbsolute / active.netRevenue) * 100 : null;
                const prevCmvPct = prevActive && prevActive.netRevenue > 0 ? (prevActive.cmvAbsolute / prevActive.netRevenue) * 100 : null;
                const cmvDelta = curCmvPct != null && prevCmvPct != null
                  ? {
                      pct: curCmvPct - prevCmvPct,
                      isGood: curCmvPct - prevCmvPct <= 0,   // menor % = melhor
                      previous: prevCmvPct,
                      previousFormatted: `${prevCmvPct.toFixed(1).replace('.', ',')}%`,
                      unitSuffix: 'pp',
                    }
                  : null;
                return (
                  <SGKPICard
                    label="Custo Produto"
                    value={active.cmvAbsolute > 0 ? formatCurrency(active.cmvAbsolute) : undefined}
                    subtitle={active.cmvAbsolute > 0 && active.netRevenue > 0 ? formatPercent((active.cmvAbsolute / active.netRevenue) * 100) : undefined}
                    size="sm"
                    delta={active.cmvAbsolute > 0 ? cmvDelta : null}
                  />
                );
              })()}
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard
                label="Embalagem"
                value={formatCurrency(active.packagingCost ?? 0)}
                subtitle={`R$${PACKAGING_COST_PER_ORDER.toFixed(2).replace('.', ',')}/pedido`}
                size="sm"
              />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              {(() => {
                const returnShipCost = (active as any).returnShippingCost ?? 0;
                const baseCost = active.shippingCost ?? 0;
                const totalShipping = baseCost + returnShipCost;
                const prevReturnShipCost = (prevActive as any)?.returnShippingCost ?? 0;
                const prevBaseCost = prevActive?.shippingCost ?? 0;
                const prevTotalShipping = prevBaseCost + prevReturnShipCost;
                const curShipPct = active.netRevenue > 0 ? (totalShipping / active.netRevenue) * 100 : null;
                const prevShipPct = prevActive && prevActive.netRevenue > 0 ? (prevTotalShipping / prevActive.netRevenue) * 100 : null;
                const shipDelta = curShipPct != null && prevShipPct != null
                  ? {
                      pct: curShipPct - prevShipPct,
                      isGood: curShipPct - prevShipPct <= 0,
                      previous: prevShipPct,
                      previousFormatted: `${prevShipPct.toFixed(1).replace('.', ',')}%`,
                      unitSuffix: 'pp',
                    }
                  : null;
                return (
                  <SGKPICard
                    label="Custo Envio"
                    value={activeTab === "shopee" ? "N/A" : formatCurrency(totalShipping)}
                    subtitle={
                      activeTab === "shopee" ? "subsidiado" :
                      activeTab === "site" ? "R$15,00/pedido" :
                      totalShipping > 0 && active.netRevenue > 0 ? formatPercent((totalShipping / active.netRevenue) * 100) : undefined
                    }
                    size="sm"
                    delta={activeTab !== "shopee" && totalShipping > 0 ? shipDelta : null}
                    expandContent={totalShipping > 0 && (baseCost > 0 || returnShipCost > 0) ? (
                      <div className="space-y-1.5">
                        {baseCost > 0 && (
                          <div className="flex justify-between text-[11px]">
                            <span className="text-black/50">Frete envios</span>
                            <span className="text-black/72 font-medium">{formatCurrency(baseCost)}</span>
                          </div>
                        )}
                        {returnShipCost > 0 && (
                          <div className="flex justify-between text-[11px]">
                            <span className="text-black/50">Frete devoluções</span>
                            <span className="text-red-400 font-medium">{formatCurrency(returnShipCost)}</span>
                          </div>
                        )}
                      </div>
                    ) : undefined}
                  />
                );
              })()}
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard label="Impostos" value={formatCurrency(active.taxAmount)} subtitle={active.netRevenue > 0 ? formatPercent((active.taxAmount / active.netRevenue) * 100) : undefined} size="sm" />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              {(() => {
                const currentInvestment =
                  activeTab === "ml" && mlAds.data ? mlAds.data.totalCost
                  : activeTab === "site" ? siteTotalInvestimento
                  : activeTab === "atacado" ? metaAtacadoSpend
                  : activeTab === "tiktok" ? tiktokAdSpend
                  : null;
                const prevInvestment =
                  activeTab === "ml" ? (prevMlAds.data?.totalCost ?? 0)
                  : activeTab === "site" ? prevSiteTotalInvestimento
                  : activeTab === "atacado" ? prevMetaAtacadoSpend
                  : activeTab === "tiktok" ? prevTiktokAdSpend
                  : null;
                return (
              <SGKPICard
                label={activeTab === "tiktok" ? "Investimento Ads" : "Investimento"}
                value={
                  activeTab === "ml" && mlAds.data ? formatCurrency(mlAds.data.totalCost)
                  : activeTab === "site" ? formatCurrency(siteTotalInvestimento)
                  : activeTab === "atacado" ? formatCurrency(metaAtacadoSpend)
                  : activeTab === "tiktok" ? formatCurrency(tiktokAdSpend)
                  : undefined
                }
                subtitle={
                  activeTab === "ml" && mlAds.data && active.netRevenue > 0 ? formatPercent((mlAds.data.totalCost / active.netRevenue) * 100)
                  : activeTab === "site" && active.netRevenue > 0 ? formatPercent((siteTotalInvestimento / active.netRevenue) * 100)
                  : activeTab === "atacado" && active.netRevenue > 0 ? formatPercent((metaAtacadoSpend / active.netRevenue) * 100)
                  : activeTab === "tiktok" && active.netRevenue > 0 ? formatPercent((tiktokAdSpend / active.netRevenue) * 100)
                  : undefined
                }
                size="sm"
                delta={currentInvestment != null && currentInvestment > 0 ? computeDelta(currentInvestment, prevInvestment, true) : null}
                expandContent={activeTab === "site" && siteTotalInvestimento > 0 ? (
                  <div className="space-y-1.5">
                    {([["Meta Ads", metaSiteSpend], ["Google Ads", googleAdsSpend]] as [string, number][]).map(([label, val]) => (
                      <div key={label} className="flex justify-between items-center" style={{ fontSize: 10 }}>
                        <span style={{ color: 'var(--sg-text-secondary)' }}>{label}</span>
                        <span className="tabular-nums font-medium" style={{ color: 'rgb(var(--sg-text-primary))' }}>
                          {formatCurrency(val)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : activeTab === "tiktok" && tiktokAds.data ? (
                  <div className="space-y-1.5">
                    {tiktokAdsTypeBreakdown.map((row) => (
                      <div key={row.type} className="flex justify-between items-center" style={{ fontSize: 10 }}>
                        <span style={{ color: 'var(--sg-text-secondary)' }}>{formatTiktokAdsType(row.type)}</span>
                        <span className="tabular-nums font-medium" style={{ color: 'rgb(var(--sg-text-primary))' }}>
                          {formatCurrency(row.spendBeforeTax)}
                        </span>
                      </div>
                    ))}
                    {tiktokAdsTypeBreakdown.length > 0 && (
                      <div className="border-t border-sg-border my-1" />
                    )}
                    {([
                      ["Midia API", tiktokAds.data.spendBeforeTax],
                      ["Imposto Ads", tiktokAds.data.taxAmount],
                      ["Custo TikTok Seller", tiktokAds.data.spendGross],
                      ["Credito ROI", -tiktokAds.data.roiCredit],
                      ["Liquido c/ credito", tiktokAds.data.effectiveSpend],
                    ] as [string, number][]).map(([label, val]) => (
                      <div key={label} className="flex justify-between items-center" style={{ fontSize: 10 }}>
                        <span style={{ color: 'var(--sg-text-secondary)' }}>{label}</span>
                        <span className="tabular-nums font-medium" style={{ color: 'rgb(var(--sg-text-primary))' }}>
                          {formatCurrency(val)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : undefined}
              />
                );
              })()}
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard
                label="Custo Operação"
                value={formatCurrency(active.operationCost ?? 0)}
                subtitle={active.netRevenue > 0 && totalAllChannelsRevenue > 0 ? `${((active.netRevenue / totalAllChannelsRevenue) * 100).toFixed(1)}% do total` : undefined}
                size="sm"
              />
            </motion.div>
          </motion.div>

          {/* Row 3 -- Operacional + Margem */}
          {(() => {
            const prevTicket = prevActive && prevActive.orders > 0 ? prevActive.netRevenue / prevActive.orders : 0;
            return (
          <motion.div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
            <motion.div variants={kpiItemVariants}>
              <SGKPICard
                label="Pedidos"
                value={formatNumber(active.orders)}
                size="sm"
                delta={(() => { const d = computeDelta(active.orders, prevActive?.orders); return d ? { ...d, previousIsCurrency: false } : null; })()}
              />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard
                label="Unidades"
                value={formatNumber(active.units)}
                size="sm"
                delta={(() => { const d = computeDelta(active.units, prevActive?.units); return d ? { ...d, previousIsCurrency: false } : null; })()}
              />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              <SGKPICard
                label="Ticket Medio"
                value={formatCurrency(ticketMedio)}
                size="sm"
                delta={computeDelta(ticketMedio, prevTicket)}
              />
            </motion.div>
            <motion.div variants={kpiItemVariants}>
              {(() => {
                const curMarginPct = active.netRevenue > 0 ? (active.contributionMargin / active.netRevenue) * 100 : null;
                const prevMarginPct = prevActive && prevActive.netRevenue > 0 ? (prevActive.contributionMargin / prevActive.netRevenue) * 100 : null;
                const marginDelta = curMarginPct != null && prevMarginPct != null
                  ? {
                      pct: curMarginPct - prevMarginPct,
                      isGood: curMarginPct - prevMarginPct >= 0,
                      previous: prevMarginPct,
                      previousFormatted: `${prevMarginPct.toFixed(1).replace('.', ',')}%`,
                      unitSuffix: 'pp',
                    }
                  : null;
                return (
                  <SGKPICard
                    label="Margem"
                    value={formatCurrency(active.contributionMargin)}
                    subtitle={active.netRevenue > 0 ? formatPercent(Math.abs((active.contributionMargin / active.netRevenue) * 100)) : undefined}
                    size="sm"
                    isPositive={active.contributionMargin >= 0}
                    isNegative={active.contributionMargin < 0}
                    delta={marginDelta}
                  />
                );
              })()}
            </motion.div>
          </motion.div>
            );
          })()}

          {/* Customer KPIs -- Site only */}
          {activeTab === "site" && (
            <motion.div className="grid grid-cols-2 md:grid-cols-3 gap-2 mb-2" variants={kpiContainerVariants} initial="hidden" animate="visible">
              <motion.div variants={kpiItemVariants}>
                <SGKPICard
                  label="Clientes Novos"
                  value={formatNumber(nsCustomerMetrics.data?.newCustomers ?? 0)}
                  size="sm"
                  delta={computeDelta(nsCustomerMetrics.data?.newCustomers, prevNsCustomerMetrics.data?.newCustomers)}
                />
              </motion.div>
              <motion.div variants={kpiItemVariants}>
                <SGKPICard
                  label="Clientes Recorrentes"
                  value={formatNumber(nsCustomerMetrics.data?.returningCustomers ?? 0)}
                  size="sm"
                  delta={computeDelta(nsCustomerMetrics.data?.returningCustomers, prevNsCustomerMetrics.data?.returningCustomers)}
                />
              </motion.div>
              <motion.div variants={kpiItemVariants}>
                <SGKPICard
                  label="Taxa de Recompra"
                  value={formatPercent(nsCustomerMetrics.data?.repurchaseRate ?? 0)}
                  size="sm"
                  delta={(() => {
                    const cur = nsCustomerMetrics.data?.repurchaseRate;
                    const prev = prevNsCustomerMetrics.data?.repurchaseRate;
                    if (cur == null || prev == null) return null;
                    return {
                      pct: cur - prev,
                      isGood: cur - prev >= 0,
                      previous: prev,
                      previousFormatted: `${prev.toFixed(1).replace('.', ',')}%`,
                      unitSuffix: 'pp',
                    };
                  })()}
                />
              </motion.div>
            </motion.div>
          )}

          {/* TikTok Sample KPIs (only for TikTok) */}
          {activeTab === "tiktok" && (() => {
            const childToParent = hierarchy.data?.childToParentMap ?? new Map<string, string>();
            const sampleCmv = (active as typeof channels["tiktok"]).sampleItems.reduce((sum, item) => {
              const cost = costMap.get(item.sku) || (childToParent.has(item.sku) ? costMap.get(childToParent.get(item.sku)!) : undefined);
              return sum + (cost ? cost.weightedAvgCost * item.quantity : 0);
            }, 0);
            return (
              <motion.div className="grid grid-cols-2 gap-2 mb-4" variants={kpiContainerVariants} initial="hidden" animate="visible">
                <motion.div variants={kpiItemVariants}>
                  <SGKPICard label="CMV Amostras" value={formatCurrency(sampleCmv)} subtitle={`${(active as typeof channels["tiktok"]).sampleCount} amostras enviadas`} channelColor={channelConfig[activeTab].color} />
                </motion.div>
                <motion.div variants={kpiItemVariants}>
                  <SGKPICard label="Frete Amostras" value={formatCurrency((active as typeof channels["tiktok"]).sampleShippingCost)} channelColor={channelConfig[activeTab].color} />
                </motion.div>
              </motion.div>
            );
          })()}

          {/* Daily Revenue Chart */}
          {active.dailyRevenue.length > 0 && (
            <div className="mt-1.5 rounded-lg overflow-hidden border border-black/[0.08] mb-6" style={{ background: 'rgba(255,255,255,0.62)' }}>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-black/[0.08]">
                <div className="flex items-center gap-2">
                  <p className="text-[11px] font-semibold text-black/90">Faturamento Diario</p>
                  <SGBadge label={channelConfig[activeTab].label} variant="channel" color={channelConfig[activeTab].color} />
                </div>
                <p className="text-[9px] text-black/40">ultimos 30 dias</p>
              </div>
              <div className="p-3.5">
              <ResponsiveContainer width="100%" height={isMobile ? 200 : 260}>
                <BarChart data={active.dailyRevenue}>
                  <defs>
                    <linearGradient id={`grad-${activeTab}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={channelConfig[activeTab].color} stopOpacity={0.8} />
                      <stop offset="100%" stopColor={channelConfig[activeTab].color} stopOpacity={0.3} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(20,20,20,0.08)" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(d: string) => format(new Date(d + "T12:00:00"), "dd/MM", { locale: ptBR })}
                    interval={isMobile ? Math.ceil(active.dailyRevenue.length / 5) : 0}
                    tick={{ fill: SG_COLORS.textTertiary, fontSize: isMobile ? 10 : 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)}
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
                    formatter={(v: number) => [formatCurrency(v), "Faturamento"]}
                  />
                  <Bar
                    dataKey="revenue"
                    fill={`url(#grad-${activeTab})`}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={32}
                  />
                </BarChart>
              </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className={cn("grid grid-cols-1 gap-4 mb-4", activeTab !== "tiktok" && "lg:grid-cols-2")}>
            {/* Top SKUs */}
            <div className={cn(
              "rounded-xl border overflow-hidden flex flex-col bg-sg-surface border-sg-border",
              activeTab === "tiktok" ? "h-[560px]" : "max-h-[600px]",
            )}>
              <div className="flex-shrink-0 flex items-center gap-2 px-5 py-4 border-b border-sg-border">
                <h3 className="text-sg-sm font-semibold text-sg-text-primary">
                  {activeTab === "tiktok" ? "Top SKUs" : "SKUs com Venda"}
                </h3>
                <ChannelBadge channel={activeTab} />
                <span className="ml-auto text-sg-xs text-sg-text-tertiary">{visibleTopSkus.length} SKUs</span>
              </div>
              <div className="flex-1 overflow-y-auto sg-scroll">
                <table className={cn("w-full text-sg-xs", activeTab === "tiktok" && "min-w-[1120px]")}>
                  <thead>
                    <tr className="bg-sg-surface-header sticky top-0 z-[1]">
                      <th className="text-left px-5 py-3 font-semibold text-sg-text-primary">#</th>
                      <th className="text-left px-3 py-3 font-semibold text-sg-text-primary">SKU</th>
                      {activeTab === "tiktok" ? (
                        <>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Faturamento</th>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Bonificações</th>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Qtd</th>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">CMV</th>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Taxas</th>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Ads</th>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">ROAS</th>
                          <th className="text-right px-5 py-3 font-semibold text-sg-text-primary">Margem</th>
                        </>
                      ) : (
                        <>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Qtd</th>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">CMV%</th>
                          <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Bling</th>
                          {activeTab === "ml" && (
                            <th className="text-right px-3 py-3 font-semibold text-sg-text-primary">Full</th>
                          )}
                          <th className="text-right px-5 py-3 font-semibold text-sg-text-primary">Faturamento</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTopSkus.length === 0 ? (
                      <tr>
                        <td colSpan={activeTab === "tiktok" ? 10 : activeTab === "ml" ? 7 : 6} className="text-center py-8 text-sg-text-tertiary">
                          Nenhuma venda no periodo
                        </td>
                      </tr>
                    ) : (
                      visibleTopSkus.map((sku, i) => {
                        const childToParent = hierarchy.data?.childToParentMap ?? new Map<string, string>();
                        const cost = costMap.get(sku.sku) || (childToParent.has(sku.sku) ? costMap.get(childToParent.get(sku.sku)!) : undefined);
                        const cmvAmount = cost ? cost.weightedAvgCost * sku.qty : 0;
                        const skuCmv = cost && sku.revenue > 0 ? (cmvAmount / sku.revenue) * 100 : 0;
                        const tiktokSkuAds = activeTab === "tiktok" ? getTiktokSkuAdSpend(sku) : 0;
                        const tiktokSkuTaxes = activeTab === "tiktok" ? getTiktokAllocatedCosts(sku.revenue) : 0;
                        const tiktokSkuBonifications = activeTab === "tiktok" ? getTiktokSkuBonifications(sku.revenue) : 0;
                        const tiktokSkuEffectiveRevenue = sku.revenue + tiktokSkuBonifications;
                        const tiktokSkuMargin = tiktokSkuEffectiveRevenue - cmvAmount - tiktokSkuTaxes - tiktokSkuAds;
                        const tiktokSkuMarginPct = tiktokSkuEffectiveRevenue > 0 ? (tiktokSkuMargin / tiktokSkuEffectiveRevenue) * 100 : 0;
                        const tiktokSkuRoas = tiktokSkuAds > 0 ? tiktokSkuEffectiveRevenue / tiktokSkuAds : 0;
                        const skuStock = stockMap.get(sku.sku);
                        return (
                          <tr
                            key={sku.sku}
                            className={cn(
                              "border-b border-sg-border-subtle",
                              i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"
                            )}
                          >
                            <td className="px-5 py-3 text-sg-text-tertiary">{i + 1}</td>
                            <td className="px-3 py-3">
                              <p className="font-medium text-sg-text-primary">{sku.sku}</p>
                              {sku.name && (
                                <p className="text-sg-xs truncate max-w-[200px] text-sg-text-tertiary">
                                  {sku.name}
                                </p>
                              )}
                            </td>
                            {activeTab === "tiktok" ? (
                              <>
                                <td className="text-right px-3 py-3 font-medium text-sg-text-primary tabular-nums">
                                  {formatCurrency(sku.revenue)}
                                </td>
                                <td className="text-right px-3 py-3 font-medium text-sg-text-primary tabular-nums">
                                  {formatCurrency(tiktokSkuBonifications)}
                                </td>
                                <td className="text-right px-3 py-3 text-sg-text-primary tabular-nums">
                                  {sku.qty}
                                </td>
                                <td className="text-right px-3 py-3 tabular-nums text-amber-400">
                                  {cmvAmount > 0 ? formatCurrency(cmvAmount) : "—"}
                                </td>
                                <td className="text-right px-3 py-3 tabular-nums text-amber-400">
                                  {formatCurrency(tiktokSkuTaxes)}
                                </td>
                                <td className="text-right px-3 py-3 tabular-nums text-amber-400">
                                  {tiktokSkuAds > 0 ? formatCurrency(tiktokSkuAds) : "—"}
                                </td>
                                <td className="text-right px-3 py-3 tabular-nums text-sg-text-primary">
                                  {tiktokSkuRoas > 0 ? `${tiktokSkuRoas.toFixed(2).replace(".", ",")}x` : "—"}
                                </td>
                                <td className={cn("text-right px-5 py-3 font-semibold tabular-nums", tiktokSkuMargin >= 0 ? "text-sg-success" : "text-sg-danger")}>
                                  {formatCurrency(tiktokSkuMargin)}
                                  <span className="ml-2 text-[10px] text-sg-text-tertiary">
                                    {formatPercent(tiktokSkuMarginPct)}
                                  </span>
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="text-right px-3 py-3 text-sg-text-primary tabular-nums">
                                  {sku.qty}
                                </td>
                                <td className="text-right px-3 py-3 tabular-nums">
                                  {skuCmv > 0 ? (
                                    <Popover>
                                      <PopoverTrigger asChild>
                                        <span
                                          className={cn(
                                            "cursor-default underline decoration-dotted underline-offset-2 decoration-white/20",
                                            skuCmv > 70 ? "text-sg-danger" : skuCmv > 50 ? "text-sg-warning" : "text-sg-success"
                                          )}
                                        >
                                          {formatPercent(skuCmv)}
                                        </span>
                                      </PopoverTrigger>
                                      <PopoverContent
                                        side="top"
                                        className="w-44 p-0 border bg-sg-surface border-sg-border"
                                      >
                                        <div className="px-3 py-2 space-y-1">
                                          <div className="flex items-center justify-between text-sg-xs">
                                            <span className="text-sg-text-tertiary">Custo medio</span>
                                            <span className="font-medium text-sg-text-primary">
                                              {formatCurrency(cost!.weightedAvgCost)}
                                            </span>
                                          </div>
                                          <div className="flex items-center justify-between text-sg-xs">
                                            <span className="text-sg-text-tertiary">Custo total</span>
                                            <span className="font-medium text-sg-text-primary">
                                              {formatCurrency(cost!.weightedAvgCost * sku.qty)}
                                            </span>
                                          </div>
                                        </div>
                                      </PopoverContent>
                                    </Popover>
                                  ) : (
                                    <span className="text-sg-text-tertiary">&mdash;</span>
                                  )}
                                </td>
                                <td className="text-right px-3 py-3 tabular-nums text-sg-text-primary">
                                  {skuStock ? formatNumber(skuStock.blingStock) : "—"}
                                </td>
                                {activeTab === "ml" && (
                                  <td className="text-right px-3 py-3 tabular-nums text-sg-text-primary">
                                    {skuStock ? formatNumber(skuStock.mlStock) : "—"}
                                  </td>
                                )}
                                <td className="text-right px-5 py-3 font-medium text-sg-text-primary tabular-nums">
                                  {formatCurrency(sku.revenue)}
                                </td>
                              </>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Recent Orders */}
            <div className="rounded-xl border overflow-hidden flex flex-col min-h-[360px] lg:min-h-[420px] bg-sg-surface border-sg-border">
              <div className="flex-shrink-0 flex items-center gap-2 px-5 py-4 border-b border-sg-border">
                <h3 className="text-sg-sm font-semibold text-sg-text-primary">
                  Pedidos Recentes
                </h3>
                <ChannelBadge channel={activeTab} />
              </div>
              <div className="flex-1 overflow-y-auto sg-scroll">
                <table className="w-full text-sg-xs">
                  <thead>
                    <tr className="bg-sg-surface-header sticky top-0 z-[1]">
                      <th className="text-left px-5 py-3 font-semibold text-sg-text-primary">ID</th>
                      <th className="text-left px-3 py-3 font-semibold text-sg-text-primary">Data / Hora</th>
                      <th className="text-right px-5 py-3 font-semibold text-sg-text-primary">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {active.recentOrders.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="text-center py-8 text-sg-text-tertiary">
                          Nenhum pedido no periodo
                        </td>
                      </tr>
                    ) : (
                      active.recentOrders.map((order: any, i: number) => {
                        const orderId = order.order_sn || order.id || "\u2014";
                        const date = getRecentOrderDate(order);
                        const amount = getRecentOrderAmount(order);
                        return (
                          <tr
                            key={String(orderId) + i}
                            className={cn(
                              "border-b border-sg-border-subtle",
                              i % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt"
                            )}
                          >
                            <td className="px-5 py-3 font-medium text-sg-text-primary truncate max-w-[140px]">
                              {orderId}
                            </td>
                            <td className="px-3 py-3 text-sg-text-secondary">
                              {date ? formatDate(date) : "\u2014"}
                            </td>
                            <td className="text-right px-5 py-3 font-medium text-sg-text-primary tabular-nums">
                              {formatCurrency(amount)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Category Breakdown */}
          {hasCategoryBreakdown && categoryBreakdown.length > 0 && (
            <CategoryBreakdown
              data={categoryBreakdown}
              channelColor={channelConfig[activeTab].color}
              channel={activeTab}
            />
          )}

        </>
          )}
        </>
      )}
      </div>
      </div>
      )}
    </div>
  );
}

// -- CategoryBreakdown -----------------------------------------------------

interface CategoryData {
  name: string;
  revenue: number;
  cmv: number;
  qty: number;
  subs: { name: string; revenue: number; cmv: number; qty: number }[];
}

function CategoryBreakdown({
  data, channelColor, channel,
}: {
  data: CategoryData[];
  channelColor: string;
  channel: Channel;
}) {
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const totalRevenue = data.reduce((sum, cat) => sum + cat.revenue, 0);

  return (
    <div className="rounded-xl border overflow-hidden bg-sg-surface border-sg-border">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-sg-border">
        <h3 className="text-sg-sm font-semibold text-sg-text-primary">
          Faturamento por Categoria
        </h3>
        <ChannelBadge channel={channel} />
      </div>
      <div className="divide-y divide-sg-border-subtle">
        {data.map((cat) => {
          const pct = totalRevenue > 0 ? (cat.revenue / totalRevenue) * 100 : 0;
          const cmvPct = cat.revenue > 0 ? (cat.cmv / cat.revenue) * 100 : 0;
          const isExpanded = expandedCat === cat.name;
          return (
            <div key={cat.name}>
              <button
                className="w-full flex items-center gap-3 px-5 py-3.5 hover:bg-black/[0.02] transition-colors"
                onClick={() => setExpandedCat(isExpanded ? null : cat.name)}
              >
                <svg
                  className="w-3 h-3 text-sg-text-tertiary shrink-0 transition-transform"
                  style={{ transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)" }}
                  viewBox="0 0 12 12" fill="none"
                >
                  <path d="M4.5 2.5L8 6L4.5 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="text-sg-xs font-semibold text-sg-text-primary flex-1 text-left">
                  {cat.name}
                </span>
                <div className="flex items-center gap-3">
                  <span className="text-sg-xs font-medium text-sg-text-primary tabular-nums">
                    {formatCurrency(cat.revenue)}
                  </span>
                  <span
                    className="text-[10px] font-semibold tabular-nums rounded-full px-2 py-0.5"
                    style={{ backgroundColor: `${channelColor}15`, color: channelColor }}
                  >
                    {formatPercent(pct)}
                  </span>
                  <TooltipProvider delayDuration={200}>
                    <UITooltip>
                      <TooltipTrigger asChild>
                        <span className="text-[10px] text-sg-text-secondary tabular-nums cursor-default">
                          CMV {cmvPct > 0 ? formatPercent(cmvPct) : "–"}
                        </span>
                      </TooltipTrigger>
                      {cat.cmv > 0 && (
                        <TooltipContent side="top" className="text-xs">
                          {formatCurrency(cat.cmv)}
                        </TooltipContent>
                      )}
                    </UITooltip>
                  </TooltipProvider>
                  <span className="text-[10px] text-sg-text-secondary tabular-nums">
                    TM {cat.qty > 0 ? formatCurrency(cat.revenue / cat.qty) : "–"}
                  </span>
                </div>
              </button>
              {/* Progress bar */}
              <div className="px-5 -mt-2 pb-3">
                <div className="h-1 rounded-full bg-black/[0.06] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${Math.min(pct, 100)}%`, backgroundColor: channelColor, opacity: 0.6 }}
                  />
                </div>
              </div>
              {/* Subcategories */}
              {isExpanded && cat.subs.length > 0 && (
                <div className="bg-black/[0.015] border-t border-sg-border-subtle">
                  {cat.subs.map((sub) => {
                    const subPctOfCat = cat.revenue > 0 ? (sub.revenue / cat.revenue) * 100 : 0;
                    const subPctOfTotal = totalRevenue > 0 ? (sub.revenue / totalRevenue) * 100 : 0;
                    const subCmvPct = sub.revenue > 0 ? (sub.cmv / sub.revenue) * 100 : 0;
                    const subTM = sub.qty > 0 ? sub.revenue / sub.qty : 0;
                    return (
                      <div
                        key={sub.name}
                        className="flex items-center gap-3 px-5 py-2.5 pl-11"
                      >
                        <span className="text-sg-xs text-sg-text-secondary flex-1">
                          {sub.name}
                        </span>
                        <div className="flex items-center gap-3">
                          <span className="text-sg-xs text-sg-text-primary tabular-nums">
                            {formatCurrency(sub.revenue)}
                          </span>
                          <span className="text-[10px] text-sg-text-tertiary tabular-nums w-10 text-right">
                            {formatPercent(subPctOfCat)}
                          </span>
                          <span className="text-[10px] text-sg-text-tertiary tabular-nums w-10 text-right">
                            {formatPercent(subPctOfTotal)}
                          </span>
                          <TooltipProvider delayDuration={200}>
                            <UITooltip>
                              <TooltipTrigger asChild>
                                <span className="text-[10px] text-sg-text-tertiary tabular-nums min-w-[60px] text-right cursor-default">
                                  CMV {subCmvPct > 0 ? formatPercent(subCmvPct) : "–"}
                                </span>
                              </TooltipTrigger>
                              {sub.cmv > 0 && (
                                <TooltipContent side="top" className="text-xs">
                                  {formatCurrency(sub.cmv)}
                                </TooltipContent>
                              )}
                            </UITooltip>
                          </TooltipProvider>
                          <span className="text-[10px] text-sg-text-tertiary tabular-nums min-w-[70px] text-right">
                            TM {subTM > 0 ? formatCurrency(subTM) : "–"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// -- Helpers ---------------------------------------------------------------


interface TopSKU {
  sku: string;
  name?: string;
  qty: number;
  revenue: number;
  productRevenue: Record<string, number>;
}

function getAllSKUs(items: any[]): TopSKU[] {
  const map = new Map<string, TopSKU>();

  for (const item of items) {
    const sku = item.sku || item.seller_sku || item.item_sku || item.sku_id || "SEM-SKU";
    const existing = map.get(sku) || { sku, qty: 0, revenue: 0, productRevenue: {} };
    const qty = item.quantity || item.model_quantity_purchased || 0;
    const unitPrice = item.unit_price || item.sale_price || item.price || 0;
    const revenue = item.total_price || item.revenue || (unitPrice * qty) || 0;
    const productId = item.product_id ? String(item.product_id) : "";
    const productRevenue = item.productRevenue && typeof item.productRevenue === "object"
      ? item.productRevenue as Record<string, number>
      : undefined;
    existing.qty += qty;
    existing.revenue += revenue;
    if (productRevenue) {
      for (const [id, value] of Object.entries(productRevenue)) {
        existing.productRevenue[id] = (existing.productRevenue[id] ?? 0) + Number(value || 0);
      }
    } else if (productId) {
      existing.productRevenue[productId] = (existing.productRevenue[productId] ?? 0) + revenue;
    }
    if (!existing.name) {
      existing.name = item.title || item.product_name || item.item_name || item.name || item.sku_name;
    }
    map.set(sku, existing);
  }

  return Array.from(map.values());
}

/** Merge child SKU entries into their parent, sorted by revenue desc. */
function mergeWithHierarchy(
  skus: TopSKU[],
  childToParentMap: Map<string, string>,
  hierarchyMap: HierarchyMap | undefined,
): TopSKU[] {
  if (!childToParentMap.size) return skus.sort((a, b) => b.revenue - a.revenue);

  const resultMap = new Map<string, TopSKU>();

  for (const sku of skus) {
    const parentSku = childToParentMap.get(sku.sku);
    if (parentSku) {
      // Child -- merge into parent row
      const existing = resultMap.get(parentSku) ?? {
        sku: parentSku,
        name: hierarchyMap?.get(parentSku)?.parentName ?? parentSku,
        qty: 0,
        revenue: 0,
        productRevenue: {},
      };
      existing.qty += sku.qty;
      existing.revenue += sku.revenue;
      for (const [productId, revenue] of Object.entries(sku.productRevenue)) {
        existing.productRevenue[productId] = (existing.productRevenue[productId] ?? 0) + revenue;
      }
      resultMap.set(parentSku, existing);
    } else {
      // Not a known child (could be a parent itself or standalone)
      const existing = resultMap.get(sku.sku);
      if (existing) {
        existing.qty += sku.qty;
        existing.revenue += sku.revenue;
        for (const [productId, revenue] of Object.entries(sku.productRevenue)) {
          existing.productRevenue[productId] = (existing.productRevenue[productId] ?? 0) + revenue;
        }
        if (!existing.name && sku.name) existing.name = sku.name;
      } else {
        resultMap.set(sku.sku, { ...sku, productRevenue: { ...sku.productRevenue } });
      }
    }
  }

  return Array.from(resultMap.values()).sort((a, b) => b.revenue - a.revenue);
}

function sortByDateDesc(orders: any[]): any[] {
  return [...orders].sort((a, b) => {
    const da = getRecentOrderDate(a);
    const db = getRecentOrderDate(b);
    return db.localeCompare(da);
  });
}

function getRecentOrderDate(order: any) {
  return order.paid_time || order.create_time || order.nuvemshop_created_at || order.date_created || "";
}

function getRecentOrderAmount(order: any) {
  if (order.original_total_product_price != null) {
    return (
      (order.original_total_product_price ?? 0) -
      (order.seller_discount ?? 0) -
      (order.platform_discount ?? 0)
    );
  }
  return order.sub_total ?? order.total_amount ?? order.total ?? order.paid_amount ?? 0;
}

function formatDate(raw: string | number) {
  try {
    return format(parseDate(raw), "dd/MM HH:mm", { locale: ptBR });
  } catch {
    return String(raw);
  }
}

function formatTiktokAdsType(type: string) {
  const normalized = type.trim().toUpperCase();
  if (normalized === "PRODUCT") return "Product GMV Max";
  if (normalized === "LIVE") return "LIVE GMV Max";
  if (normalized === "UNKNOWN") return "GMV Max";
  return type;
}
