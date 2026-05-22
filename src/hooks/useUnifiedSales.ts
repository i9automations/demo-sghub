import { useMemo } from "react";
import {
  useMLSalesSummary,
  useNSSalesSummary,
  useShopeeSalesSummary,
  useTiktokSalesSummary,
  type SalesSummary,
} from "./useSalesSummary";
import { classifyABC, type Channel } from "@/lib/sg-utils";
import type { DateRange, UnifiedSale } from "@/lib/sg-types";

export interface UnifiedSalesResult {
  sales: UnifiedSale[];
  totalRevenue: number;
  totalOrders: number;
  totalUnits: number;
  avgTicket: number;
  revenueByChannel: Record<Channel, number>;
  ordersByChannel: Record<Channel, number>;
  unitsByChannel: Record<Channel, number>;
  revenueByDate: { date: string; ml: number; site: number; atacado: number; shopee: number; tiktok: number }[];
  skuSummary: {
    sku: string;
    productName: string;
    totalQty: number;
    totalRevenue: number;
    byChannel: Record<Channel, { qty: number; revenue: number }>;
    abc: Record<Channel, "A" | "B" | "C" | null>;
  }[];
  activeSKUCount: number;
  isLoading: boolean;
}

const EMPTY_CHANNEL = (): Record<Channel, { qty: number; revenue: number }> => ({
  ml: { qty: 0, revenue: 0 },
  site: { qty: 0, revenue: 0 },
  atacado: { qty: 0, revenue: 0 },
  shopee: { qty: 0, revenue: 0 },
  tiktok: { qty: 0, revenue: 0 },
});

export function buildUnifiedSalesResult(params: {
  ml?: SalesSummary;
  nsSite?: SalesSummary;
  nsAtacado?: SalesSummary;
  shopee?: SalesSummary;
  tiktok?: SalesSummary;
  isLoading: boolean;
}): UnifiedSalesResult {
  const { ml, nsSite, nsAtacado, shopee, tiktok, isLoading } = params;

  const siteRev = nsSite?.revenue || 0;
  const atacadoRev = nsAtacado?.revenue || 0;

  const totalRevenue =
    (ml?.revenue || 0) +
    siteRev + atacadoRev +
    (shopee?.revenue || 0) +
    (tiktok?.revenue || 0);

  const siteOrders = nsSite?.orderCount || 0;
  const atacadoOrders = nsAtacado?.orderCount || 0;

  const totalOrders =
    (ml?.orderCount || 0) +
    siteOrders + atacadoOrders +
    (shopee?.orderCount || 0) +
    (tiktok?.orderCount || 0);

  const siteUnits = nsSite?.unitsSold || 0;
  const atacadoUnits = nsAtacado?.unitsSold || 0;

  const totalUnits =
    (ml?.unitsSold || 0) +
    siteUnits + atacadoUnits +
    (shopee?.unitsSold || 0) +
    (tiktok?.unitsSold || 0);

  const avgTicket = totalOrders > 0 ? totalRevenue / totalOrders : 0;

  const revenueByChannel: Record<Channel, number> = {
    ml:      ml?.revenue || 0,
    site:    siteRev,
    atacado: atacadoRev,
    shopee:  shopee?.revenue || 0,
    tiktok:  tiktok?.revenue || 0,
  };

  const ordersByChannel: Record<Channel, number> = {
    ml:      ml?.orderCount || 0,
    site:    siteOrders,
    atacado: atacadoOrders,
    shopee:  shopee?.orderCount || 0,
    tiktok:  tiktok?.orderCount || 0,
  };

  const unitsByChannel: Record<Channel, number> = {
    ml:      ml?.unitsSold || 0,
    site:    siteUnits,
    atacado: atacadoUnits,
    shopee:  shopee?.unitsSold || 0,
    tiktok:  tiktok?.unitsSold || 0,
  };

  const dateMap = new Map<string, { ml: number; site: number; atacado: number; shopee: number; tiktok: number }>();
  const emptyDate = () => ({ ml: 0, site: 0, atacado: 0, shopee: 0, tiktok: 0 });

  for (const { date, revenue } of ml?.byDate || []) {
    const e = dateMap.get(date) || emptyDate();
    e.ml += revenue;
    dateMap.set(date, e);
  }
  for (const { date, revenue } of nsSite?.byDate || []) {
    const e = dateMap.get(date) || emptyDate();
    e.site += revenue;
    dateMap.set(date, e);
  }
  for (const { date, revenue } of nsAtacado?.byDate || []) {
    const e = dateMap.get(date) || emptyDate();
    e.atacado += revenue;
    dateMap.set(date, e);
  }
  for (const { date, revenue } of shopee?.byDate || []) {
    const e = dateMap.get(date) || emptyDate();
    e.shopee += revenue;
    dateMap.set(date, e);
  }
  for (const { date, revenue } of tiktok?.byDate || []) {
    const e = dateMap.get(date) || emptyDate();
    e.tiktok += revenue;
    dateMap.set(date, e);
  }

  const revenueByDate = Array.from(dateMap.entries())
    .map(([date, vals]) => ({ date, ...vals }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const skuMap = new Map<string, {
    productName: string;
    totalQty: number;
    totalRevenue: number;
    byChannel: Record<Channel, { qty: number; revenue: number }>;
  }>();

  const upsertSku = (
    sku: string,
    title: string | null,
    qty: number,
    revenue: number,
    ch: Channel,
  ) => {
    const existing = skuMap.get(sku) || {
      productName: title || sku,
      totalQty: 0,
      totalRevenue: 0,
      byChannel: EMPTY_CHANNEL(),
    };
    existing.byChannel[ch] = { qty, revenue };
    existing.totalQty += qty;
    existing.totalRevenue += revenue;
    if (title && existing.productName === sku) existing.productName = title;
    skuMap.set(sku, existing);
  };

  for (const { sku, title, qty, revenue } of ml?.bySku || []) upsertSku(sku, title, qty, revenue, "ml");
  for (const { sku, title, qty, revenue } of nsSite?.bySku || []) upsertSku(sku, title, qty, revenue, "site");
  for (const { sku, title, qty, revenue } of nsAtacado?.bySku || []) upsertSku(sku, title, qty, revenue, "atacado");
  for (const { sku, title, qty, revenue } of shopee?.bySku || []) upsertSku(sku, title, qty, revenue, "shopee");
  for (const { sku, title, qty, revenue } of tiktok?.bySku || []) upsertSku(sku, title, qty, revenue, "tiktok");

  const makeABC = (ch: Channel) => classifyABC(
    Array.from(skuMap.entries())
      .filter(([, v]) => v.byChannel[ch].revenue > 0)
      .map(([sku, v]) => ({ sku, revenue: v.byChannel[ch].revenue }))
  );

  const mlABC = makeABC("ml");
  const siteABC = makeABC("site");
  const atacadoABC = makeABC("atacado");
  const shopeeABC = makeABC("shopee");
  const tiktokABC = makeABC("tiktok");

  const skuSummary = Array.from(skuMap.entries())
    .map(([sku, data]) => ({
      sku,
      productName: data.productName,
      totalQty: data.totalQty,
      totalRevenue: data.totalRevenue,
      byChannel: data.byChannel,
      abc: {
        ml:      mlABC.get(sku) || null,
        site:    siteABC.get(sku) || null,
        atacado: atacadoABC.get(sku) || null,
        shopee:  shopeeABC.get(sku) || null,
        tiktok:  tiktokABC.get(sku) || null,
      },
    }))
    .sort((a, b) => b.totalRevenue - a.totalRevenue);

  return {
    sales: [],
    totalRevenue,
    totalOrders,
    totalUnits,
    avgTicket,
    revenueByChannel,
    ordersByChannel,
    unitsByChannel,
    revenueByDate,
    skuSummary,
    activeSKUCount: skuMap.size,
    isLoading,
  };
}

export function useUnifiedSales(range: DateRange): UnifiedSalesResult {
  const ml      = useMLSalesSummary(range);
  const nsSite    = useNSSalesSummary(range, "1116055");
  const nsAtacado = useNSSalesSummary(range, "4766214");
  const shopee  = useShopeeSalesSummary(range);
  const tiktok  = useTiktokSalesSummary(range);

  const isLoading = ml.isLoading || nsSite.isLoading || nsAtacado.isLoading || shopee.isLoading || tiktok.isLoading;

  return useMemo(() => {
    return buildUnifiedSalesResult({
      ml: ml.data,
      nsSite: nsSite.data,
      nsAtacado: nsAtacado.data,
      shopee: shopee.data,
      tiktok: tiktok.data,
      isLoading,
    });
  // isLoading intentionally excluded: it doesn't affect computed data.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ml.data, nsSite.data, nsAtacado.data, shopee.data, tiktok.data]);
}
