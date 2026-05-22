import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { TIKTOK_ADS_TAX_MULTIPLIER } from "@/lib/sg-utils";
import type { DateRange } from "@/lib/sg-types";

export interface TiktokAdsBreakdownRow {
  id: string;
  name: string;
  type: string | null;
  spend: number;
  gross_revenue: number;
  orders: number;
  roi_credit?: number;
  effective_spend?: number;
}

export interface TiktokAdsTypeBreakdownRow {
  type: string;
  spend: number;
  spendGross: number;
  spendBeforeTax: number;
  taxAmount: number;
  gross_revenue: number;
  orders: number;
  roi_credit: number;
  effective_spend: number;
}

export interface TiktokAdsSummary {
  spend: number;
  spendGross: number;
  spendBeforeTax: number;
  taxAmount: number;
  grossRevenue: number;
  orders: number;
  roiCredit: number;
  effectiveSpend: number;
  productAttributedSpend: number;
  campaigns: TiktokAdsBreakdownRow[];
  products: TiktokAdsBreakdownRow[];
  creatives: TiktokAdsBreakdownRow[];
  productTotals: TiktokAdsBreakdownRow[];
  typeBreakdown: TiktokAdsTypeBreakdownRow[];
}

export interface TiktokSkuProductRevenueRow {
  sku: string;
  productRevenue: Record<string, number>;
}

const emptySummary: TiktokAdsSummary = {
  spend: 0,
  spendGross: 0,
  spendBeforeTax: 0,
  taxAmount: 0,
  grossRevenue: 0,
  orders: 0,
  roiCredit: 0,
  effectiveSpend: 0,
  productAttributedSpend: 0,
  campaigns: [],
  products: [],
  creatives: [],
  productTotals: [],
  typeBreakdown: [],
};

function num(value: unknown) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function withTiktokAdTax(value: unknown) {
  return num(value) * TIKTOK_ADS_TAX_MULTIPLIER;
}

function makeTimestampParams(range: DateRange) {
  const endTime = range.endTime ?? "23:59:59";
  return {
    p_start: `${range.startDate}T00:00:00-03:00`,
    p_end: `${range.endDate}T${endTime}-03:00`,
  };
}

// Display spend matches TikTok Seller Center: raw media cost, no Brazilian
// tax gross-up and no ROI-credit subtraction. roi_credit is still surfaced
// per-row for transparency in popovers, but never deducted from `spend`.
function mapRows(rows: unknown): TiktokAdsBreakdownRow[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row: any) => {
    const spend = num(row.spend);
    const roiCredit = num(row.roi_credit ?? row.roiCredit);
    return {
      id: String(row.id ?? ""),
      name: String(row.name ?? row.id ?? "Sem nome"),
      type: row.type ?? null,
      spend,
      gross_revenue: num(row.gross_revenue ?? row.grossRevenue),
      orders: num(row.orders),
      roi_credit: roiCredit,
      effective_spend: spend,
    };
  });
}

function mapTypeRows(rows: unknown): TiktokAdsTypeBreakdownRow[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row: any) => {
    const spend = num(row.spend);
    const roiCredit = num(row.roi_credit ?? row.roiCredit);
    return {
      type: String(row.type ?? "UNKNOWN"),
      spend,
      spendGross: spend,
      spendBeforeTax: spend,
      taxAmount: 0,
      gross_revenue: num(row.gross_revenue ?? row.grossRevenue),
      orders: num(row.orders),
      roi_credit: roiCredit,
      effective_spend: spend,
    };
  });
}

export function useTiktokAdsInsights(range: DateRange, options: { enabled?: boolean } = {}) {
  return useQuery<TiktokAdsSummary>({
    // endTime is part of the key so a "today" view re-fetches as the day
    // progresses — without it the cache key is static all day and the KPI
    // sticks at whatever value was first fetched (e.g. an early-morning
    // R$ 405 instead of the real end-of-day spend). Matches the sibling
    // useTiktokSkuProductRevenue and useDashboardOverview.
    queryKey: ["sg-tiktok-ads-insights", range.startDate, range.endDate, range.endTime ?? ""],
    enabled: options.enabled ?? true,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_sg_ad_spend_summary", {
        p_start: range.startDate,
        p_end: range.endDate,
      });
      if (error) throw error;
      const raw = (data ?? {}) as any;
      const spend = num(raw.spendGross);
      const roiCredit = num(raw.roiCredit);
      return {
        spend,
        spendGross: spend,
        spendBeforeTax: spend,
        taxAmount: 0,
        grossRevenue: num(raw.grossRevenue),
        orders: num(raw.orders),
        roiCredit,
        effectiveSpend: spend,
        productAttributedSpend: num(raw.productAttributedSpend),
        campaigns: mapRows(raw.campaigns),
        products: mapRows(raw.products),
        creatives: mapRows(raw.creatives),
        productTotals: mapRows(raw.productTotals),
        typeBreakdown: mapTypeRows(raw.types),
      };
    },
    placeholderData: (prev) => prev ?? emptySummary,
  });
}

export function useTiktokSkuProductRevenue(range: DateRange, options: { enabled?: boolean } = {}) {
  return useQuery<TiktokSkuProductRevenueRow[]>({
    queryKey: ["sg-tiktok-sku-product-revenue", range.startDate, range.endDate, range.endTime ?? ""],
    enabled: options.enabled ?? true,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_tiktok_sku_product_revenue", makeTimestampParams(range));
      if (error) throw error;
      if (!Array.isArray(data)) return [];
      return data.map((row: any) => ({
        sku: String(row.sku ?? ""),
        productRevenue: Object.fromEntries(
          Object.entries(row.productRevenue ?? {}).map(([productId, revenue]) => [productId, num(revenue)])
        ),
      })).filter((row) => row.sku);
    },
    placeholderData: (prev) => prev ?? [],
  });
}
