import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange } from "@/lib/sg-types";
import {
  COUPON_UNLINKED,
  getCouponAttributionLabel,
  normalizeCouponCode,
  type CouponAttributionType,
} from "@/lib/coupon-attribution";

const TABLE_NAME = "sg_coupon_attributions";

export interface CouponMetricRow {
  coupon: string;
  attributionType: CouponAttributionType;
  label: string;
  source: string;
  paidRevenue: number;
  paidOrders: number;
  cancelledRevenue: number;
  cancelledOrders: number;
  discount: number;
  lastSeen: string | null;
}

export interface CouponTypeMetricRow {
  attributionType: CouponAttributionType;
  label: string;
  paidRevenue: number;
  paidOrders: number;
  cancelledRevenue: number;
  cancelledOrders: number;
  discount: number;
}

export interface ConfigCouponRow {
  coupon: string;
  attributionType: CouponAttributionType;
  label: string;
  source: string;
  usedInPeriod: boolean;
  seenInOrders: boolean;
  paidRevenue: number;
  paidOrders: number;
  lastSeen: string | null;
}

export type CouponConfigFilter = "all" | "unlinked" | "used";
export type CouponCategoryFilter = CouponAttributionType | "all";

interface AffiliateSummary {
  totalCouponRevenue: number;
  attributedRevenue: number;
  attributedOrders: number;
  attributedDiscount: number;
  unlinkedRevenue: number;
  cancelledRevenue: number;
  cancelledOrders: number;
  linkedCouponCount: number;
  unlinkedCouponCount: number;
  couponsInPeriod: number;
}

interface AffiliateSummaryResponse {
  summary: AffiliateSummary;
  byType: CouponTypeMetricRow[];
  byCoupon: CouponMetricRow[];
}

interface AffiliateConfigResponse {
  totalRows: number;
  rows: ConfigCouponRow[];
}

const EMPTY_SUMMARY: AffiliateSummaryResponse = {
  summary: {
    totalCouponRevenue: 0,
    attributedRevenue: 0,
    attributedOrders: 0,
    attributedDiscount: 0,
    unlinkedRevenue: 0,
    cancelledRevenue: 0,
    cancelledOrders: 0,
    linkedCouponCount: 0,
    unlinkedCouponCount: 0,
    couponsInPeriod: 0,
  },
  byType: [],
  byCoupon: [],
};

const EMPTY_CONFIG: AffiliateConfigResponse = {
  totalRows: 0,
  rows: [],
};

function makeParams(range: DateRange) {
  const endTime = range.endTime ?? "23:59:59";
  return {
    p_start: `${range.startDate}T00:00:00-03:00`,
    p_end: `${range.endDate}T${endTime}-03:00`,
  };
}

function toNumber(value: unknown) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function normalizeSummary(data: any): AffiliateSummaryResponse {
  const summary = data?.summary ?? {};
  return {
    summary: {
      totalCouponRevenue: toNumber(summary.totalCouponRevenue),
      attributedRevenue: toNumber(summary.attributedRevenue),
      attributedOrders: toNumber(summary.attributedOrders),
      attributedDiscount: toNumber(summary.attributedDiscount),
      unlinkedRevenue: toNumber(summary.unlinkedRevenue),
      cancelledRevenue: toNumber(summary.cancelledRevenue),
      cancelledOrders: toNumber(summary.cancelledOrders),
      linkedCouponCount: toNumber(summary.linkedCouponCount),
      unlinkedCouponCount: toNumber(summary.unlinkedCouponCount),
      couponsInPeriod: toNumber(summary.couponsInPeriod),
    },
    byType: Array.isArray(data?.byType)
      ? data.byType.map((row: any) => ({
          attributionType: (row.attributionType || COUPON_UNLINKED) as CouponAttributionType,
          label: row.label || getCouponAttributionLabel(row.attributionType),
          paidRevenue: toNumber(row.paidRevenue),
          paidOrders: toNumber(row.paidOrders),
          cancelledRevenue: toNumber(row.cancelledRevenue),
          cancelledOrders: toNumber(row.cancelledOrders),
          discount: toNumber(row.discount),
        }))
      : [],
    byCoupon: Array.isArray(data?.byCoupon)
      ? data.byCoupon.map((row: any) => ({
          coupon: row.coupon || "",
          attributionType: (row.attributionType || COUPON_UNLINKED) as CouponAttributionType,
          label: row.label || getCouponAttributionLabel(row.attributionType),
          source: row.source || "pedido",
          paidRevenue: toNumber(row.paidRevenue),
          paidOrders: toNumber(row.paidOrders),
          cancelledRevenue: toNumber(row.cancelledRevenue),
          cancelledOrders: toNumber(row.cancelledOrders),
          discount: toNumber(row.discount),
          lastSeen: row.lastSeen ?? null,
        }))
      : [],
  };
}

function normalizeConfig(data: any): AffiliateConfigResponse {
  return {
    totalRows: toNumber(data?.totalRows),
    rows: Array.isArray(data?.rows)
      ? data.rows.map((row: any) => ({
          coupon: row.coupon || "",
          attributionType: (row.attributionType || COUPON_UNLINKED) as CouponAttributionType,
          label: row.label || getCouponAttributionLabel(row.attributionType),
          source: row.source || "pedido",
          usedInPeriod: !!row.usedInPeriod,
          seenInOrders: !!row.seenInOrders,
          paidRevenue: toNumber(row.paidRevenue),
          paidOrders: toNumber(row.paidOrders),
          lastSeen: row.lastSeen ?? null,
        }))
      : [],
  };
}

function shouldRetryLegacyConfigRpc(error: any) {
  const message = [
    error?.message,
    error?.details,
    error?.hint,
  ].filter(Boolean).join(" ");

  return error?.code === "PGRST202"
    || message.includes("p_attribution_type")
    || message.includes("get_site_coupon_config");
}

function filterConfigByAttribution(
  data: AffiliateConfigResponse,
  attributionType: CouponCategoryFilter,
): AffiliateConfigResponse {
  if (attributionType === "all") return data;

  const rows = data.rows.filter((row) => row.attributionType === attributionType);
  return {
    totalRows: rows.length,
    rows,
  };
}

export function useAffiliateCoupons(
  range: DateRange,
  options: {
    enabled?: boolean;
    configEnabled?: boolean;
    configSearch?: string;
    configFilter?: CouponConfigFilter;
    configAttributionType?: CouponCategoryFilter;
  } = {},
) {
  const enabled = options.enabled ?? true;
  const configEnabled = options.configEnabled ?? true;
  const configSearch = options.configSearch ?? "";
  const configFilter = options.configFilter ?? "unlinked";
  const configAttributionType = options.configAttributionType ?? "all";
  const queryClient = useQueryClient();

  const summaryQuery = useQuery({
    queryKey: ["sg-affiliate-coupons-summary", range.startDate, range.endDate, range.endTime ?? ""],
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_site_coupon_affiliate_summary", makeParams(range));
      if (error) throw error;
      return normalizeSummary(data);
    },
    enabled,
    staleTime: 10 * 60 * 1000,
  });

  const configQuery = useQuery({
    queryKey: [
      "sg-affiliate-coupons-config",
      range.startDate,
      range.endDate,
      range.endTime ?? "",
      configSearch,
      configFilter,
      configAttributionType,
    ],
    queryFn: async () => {
      const params = {
        ...makeParams(range),
        p_search: configSearch,
        p_filter: configFilter,
        p_limit: 300,
      };

      let usedLegacyFallback = false;
      let { data, error } = await supabaseSG.rpc("get_site_coupon_config", {
        ...params,
        p_attribution_type: configAttributionType,
      });

      if (error && shouldRetryLegacyConfigRpc(error)) {
        usedLegacyFallback = true;
        const legacyResult = await supabaseSG.rpc("get_site_coupon_config", params);
        data = legacyResult.data;
        error = legacyResult.error;
      }

      if (error) throw error;

      const normalized = normalizeConfig(data);
      return usedLegacyFallback
        ? filterConfigByAttribution(normalized, configAttributionType)
        : normalized;
    },
    enabled: enabled && configEnabled,
    staleTime: 5 * 60 * 1000,
  });

  const saveAttribution = useMutation({
    mutationFn: async ({ coupon, attributionType }: { coupon: string; attributionType: CouponAttributionType }) => {
      const code = normalizeCouponCode(coupon);
      const { error } = await supabaseSG
        .from(TABLE_NAME)
        .upsert({
          coupon_code: code,
          attribution_type: attributionType,
          source: "manual",
          updated_at: new Date().toISOString(),
        }, { onConflict: "coupon_code" });
      if (error) throw error;
      return { localOnly: false };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-affiliate-coupons-summary"] });
      queryClient.invalidateQueries({ queryKey: ["sg-affiliate-coupons-config"] });
    },
  });

  const saveAttributions = useMutation({
    mutationFn: async ({ coupons, attributionType }: { coupons: string[]; attributionType: CouponAttributionType }) => {
      const rows = Array.from(new Set(coupons.map(normalizeCouponCode).filter(Boolean))).map((code) => ({
        coupon_code: code,
        attribution_type: attributionType,
        source: "manual",
        updated_at: new Date().toISOString(),
      }));
      if (rows.length === 0) return { count: 0 };

      const { error } = await supabaseSG
        .from(TABLE_NAME)
        .upsert(rows, { onConflict: "coupon_code" });
      if (error) throw error;
      return { count: rows.length };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-affiliate-coupons-summary"] });
      queryClient.invalidateQueries({ queryKey: ["sg-affiliate-coupons-config"] });
    },
  });

  const summaryData = summaryQuery.data ?? EMPTY_SUMMARY;
  const configData = configQuery.data ?? EMPTY_CONFIG;

  return {
    summary: summaryData.summary,
    byType: summaryData.byType,
    byCoupon: summaryData.byCoupon,
    configCoupons: configData.rows,
    configTotalRows: configData.totalRows,
    tableAvailable: true,
    isLoading: summaryQuery.isLoading || (configEnabled && configQuery.isLoading),
    isFetching: summaryQuery.isFetching || (configEnabled && configQuery.isFetching),
    isSaving: saveAttribution.isPending || saveAttributions.isPending,
    saveCouponAttribution: saveAttribution.mutateAsync,
    saveCouponAttributions: saveAttributions.mutateAsync,
    error: summaryQuery.error || configQuery.error,
  };
}
