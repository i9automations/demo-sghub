/**
 * ────────────────────────────────────────────────────────────────────────
 *  DEMO RPC HANDLERS — fake, consistent responses for every supabaseSG.rpc().
 *  All values derived from the shared SKU universe in seed.ts.
 * ────────────────────────────────────────────────────────────────────────
 */
import { SKUS, SKU_BY_CODE, CHANNEL_AFFINITY, db } from "./seed";

/* ── deterministic per-(key) noise so numbers are stable across reloads ── */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function noise(key: string, min = 0.78, max = 1.22): number {
  const v = (hashStr(key) % 10000) / 10000;
  return min + v * (max - min);
}
const round2 = (n: number) => Math.round(n * 100) / 100;

function dateOnly(s: string): string {
  return (s || "").slice(0, 10);
}
function enumerateDays(startStr: string, endStr: string): string[] {
  const start = new Date(dateOnly(startStr) + "T00:00:00");
  const end = new Date(dateOnly(endStr) + "T00:00:00");
  const days: string[] = [];
  const cur = new Date(start);
  let guard = 0;
  while (cur <= end && guard < 400) {
    days.push(cur.toISOString().slice(0, 10));
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return days.length ? days : [dateOnly(startStr)];
}

/* ── per-channel daily revenue baseline (BRL) ─────────────────────────── */
const DAILY_BASE: Record<string, number> = {
  site: 6100, atacado: 3050, ml: 5200, shopee: 2350, tiktok: 3750,
};

export type SalesSummary = {
  revenue: number;
  grossRevenue?: number;
  sellerCouponAmount?: number;
  orderCount: number;
  unitsSold: number;
  byDate: { date: string; revenue: number }[];
  bySku: { sku: string; title: string | null; qty: number; revenue: number }[];
  shippingCost?: number;
  saleFee?: number;
  buyerShippingFee?: number;
};

export function makeSalesSummary(
  channel: string,
  startStr: string,
  endStr: string,
  scale = 1,
): SalesSummary {
  const days = enumerateDays(startStr, endStr);
  const base = DAILY_BASE[channel] ?? 3000;

  const byDate = days.map((date) => ({
    date,
    revenue: round2(base * noise(`${channel}|${date}`) * scale),
  }));
  const revenue = round2(byDate.reduce((s, d) => s + d.revenue, 0));

  // distribute across SKUs by popularity × channel affinity
  const aff = CHANNEL_AFFINITY[channel] ?? 1;
  const weighted = SKUS.map((s) => ({
    s, w: s.pop * aff * noise(`${channel}|${s.sku}|sku`, 0.5, 1.5),
  }))
    .sort((a, b) => b.w - a.w)
    .slice(0, 18);
  const wSum = weighted.reduce((acc, x) => acc + x.w, 0) || 1;

  let unitsSold = 0;
  const bySku = weighted.map(({ s, w }) => {
    const skuRevenue = round2((w / wSum) * revenue);
    const qty = Math.max(1, Math.round(skuRevenue / s.price));
    unitsSold += qty;
    return { sku: s.sku, title: s.name, qty, revenue: skuRevenue };
  });

  const orderCount = Math.max(1, Math.round(unitsSold / 1.6));

  const summary: SalesSummary = { revenue, orderCount, unitsSold, byDate, bySku };
  if (channel === "ml") {
    summary.grossRevenue = round2(revenue * 1.06);
    summary.sellerCouponAmount = round2(revenue * 0.03);
    summary.shippingCost = round2(revenue * 0.05);
    summary.saleFee = round2(revenue * 0.13);
  }
  if (channel === "shopee") summary.shippingCost = round2(revenue * 0.06);
  if (channel === "tiktok") summary.buyerShippingFee = round2(revenue * 0.04);
  return summary;
}

function emptyChannel() {
  return { revenue: 0, orders: 0 };
}

function cancelledSummary(startStr: string, endStr: string, scale = 1) {
  const channels = ["ml", "site", "atacado", "shopee", "tiktok"] as const;
  const byChannel: Record<string, { revenue: number; orders: number }> = {};
  let totalRev = 0;
  let totalOrders = 0;
  for (const ch of channels) {
    const sum = makeSalesSummary(ch, startStr, endStr, scale);
    const rev = round2(sum.revenue * 0.04 * noise(`${ch}|cancel`, 0.6, 1.4));
    const orders = Math.max(0, Math.round(sum.orderCount * 0.035));
    byChannel[ch] = { revenue: rev, orders };
    totalRev += rev;
    totalOrders += orders;
  }
  return {
    totalCancelledRevenue: round2(totalRev),
    totalCancelledOrders: totalOrders,
    byChannel: {
      ml: byChannel.ml ?? emptyChannel(),
      site: byChannel.site ?? emptyChannel(),
      atacado: byChannel.atacado ?? emptyChannel(),
      shopee: byChannel.shopee ?? emptyChannel(),
      tiktok: byChannel.tiktok ?? emptyChannel(),
    },
    tiktokShippingCostLost: round2(byChannel.tiktok.revenue * 0.05),
    tiktokReturnCount: Math.round(byChannel.tiktok.orders * 0.5),
    tiktokReturnRevenue: round2(byChannel.tiktok.revenue * 0.4),
  };
}

function mlAdsSummary(startStr: string, endStr: string, scale = 1) {
  const days = enumerateDays(startStr, endStr).length;
  const totalCost = round2(days * 420 * scale * noise(`mlads|${startStr}`));
  const totalClicks = Math.round(days * 320 * scale);
  const totalImpressions = totalClicks * 38;
  const totalRevenue = round2(totalCost * 4.2);
  return {
    totalCost, totalClicks, totalImpressions, totalRevenue,
    roas: round2(totalRevenue / Math.max(1, totalCost)),
    acos: round2(totalCost / Math.max(1, totalRevenue)),
  };
}

/* ════════════════════════════════════════════════════════════════════════
 *  RPC DISPATCH
 * ════════════════════════════════════════════════════════════════════════ */
export function handleRpc(name: string, params: any): { data: any; error: any } {
  const p = params || {};
  const start = p.p_start ?? p.p_from ?? "";
  const end = p.p_end ?? p.p_to ?? "";

  switch (name) {
    case "get_ml_sales_summary":
      return ok(makeSalesSummary("ml", start, end));
    case "get_ns_sales_summary": {
      const channel = p.p_store_id === "4766214" ? "atacado" : "site";
      return ok(makeSalesSummary(channel, start, end));
    }
    case "get_shopee_sales_summary":
      return ok(makeSalesSummary("shopee", start, end));
    case "get_tiktok_sales_summary":
      return ok(makeSalesSummary("tiktok", start, end));

    case "get_cancelled_orders_summary":
      return ok(cancelledSummary(start, end));

    case "get_dashboard_overview": {
      const prevStart = p.p_prev_start ?? start;
      const prevEnd = p.p_prev_end ?? end;
      const cur = {
        ml: makeSalesSummary("ml", start, end),
        site: makeSalesSummary("site", start, end),
        atacado: makeSalesSummary("atacado", start, end),
        shopee: makeSalesSummary("shopee", start, end),
        tiktok: makeSalesSummary("tiktok", start, end),
        cancelled: cancelledSummary(start, end),
        mlAds: mlAdsSummary(start, end),
      };
      const PREV = 0.9; // previous period ~10% lower → positive trends
      const prev = {
        ml: makeSalesSummary("ml", prevStart, prevEnd, PREV),
        site: makeSalesSummary("site", prevStart, prevEnd, PREV),
        atacado: makeSalesSummary("atacado", prevStart, prevEnd, PREV),
        shopee: makeSalesSummary("shopee", prevStart, prevEnd, PREV),
        tiktok: makeSalesSummary("tiktok", prevStart, prevEnd, PREV),
        cancelled: cancelledSummary(prevStart, prevEnd, PREV),
        mlAds: mlAdsSummary(prevStart, prevEnd, PREV),
      };
      return ok({ current: cur, previous: prev });
    }

    case "get_ml_finance_summary":
      return ok(mlFinanceSummary(start, end));

    case "get_ns_customer_metrics": {
      const days = enumerateDays(start, end).length;
      const total = Math.round(days * 20 * noise(`nscust|${start}`));
      const returning = Math.round(total * 0.31);
      return ok({
        newCustomers: total - returning,
        returningCustomers: returning,
        totalUniqueCustomers: total,
        repurchaseRate: round2(returning / Math.max(1, total)),
      });
    }

    case "get_sku_monthly_sales":
      return ok(skuMonthlySales(start, end));

    case "get_sg_ad_spend_summary":
      return ok(tiktokAdSpend(start, end));

    case "get_tiktok_sku_product_revenue":
      return ok(tiktokSkuProductRevenue());

    case "get_tiktok_finance_statements_by_sale_period":
      return ok(tiktokStatements(start, end));
    case "get_tiktok_sample_shipping_summary":
      return ok({
        totalShipping: round2(640 * noise(`samp|${start}`)),
        totalSettlement: round2(-640 * noise(`samp|${start}`)),
        invoicedOrders: 12, sampleOrdersInPeriod: 18,
        byType: { sample: { shipping: 640, settlement: -640, orders: 12 } },
      });
    case "get_tiktok_finance_statement_transactions_by_sale_period":
      return ok(tiktokStatementTransactions(p.p_statement_id));

    case "get_site_coupon_affiliate_summary":
      return ok(couponAffiliateSummary(start, end));
    case "get_site_coupon_config":
      return ok(couponConfig());

    default:
      // Unknown RPC → empty success, never crash the demo.
      return ok(null);
  }
}

function ok(data: any) {
  return { data, error: null };
}

/* ── ML finance summary (plausible derived numbers) ───────────────────── */
function mlFinanceSummary(start: string, end: string) {
  const sales = makeSalesSummary("ml", start, end);
  const revenue = sales.revenue;
  const orderCount = sales.orderCount;
  const effectiveRevenue = round2(revenue * 0.66);
  const effectiveOrders = Math.round(orderCount * 0.66);
  const settledRevenue = round2(revenue * 0.53);
  const settledOrders = Math.round(orderCount * 0.51);
  const saleFee = round2(effectiveRevenue * 0.13);
  const mlFee = round2(effectiveRevenue * 0.1);
  const mpFee = round2(effectiveRevenue * 0.025);
  const financingFee = round2(effectiveRevenue * 0.012);
  const shippingFee = round2(effectiveRevenue * 0.05);
  const chargesTotal = round2(saleFee + mlFee + mpFee + financingFee + shippingFee);
  const byDate = sales.byDate.map((d) => ({
    date: d.date, revenue: d.revenue,
    effectiveCharges: round2(d.revenue * 0.13),
    expectedCharges: round2(d.revenue * 0.14),
    settledOrders: Math.round((orderCount / sales.byDate.length) * 0.5),
    orders: Math.round(orderCount / sales.byDate.length),
  }));
  return {
    grossRevenue: sales.grossRevenue, sellerCouponAmount: sales.sellerCouponAmount,
    revenue, orderCount,
    effectiveRevenue, effectiveOrdersCount: effectiveOrders,
    settledRevenue, settledOrdersCount: settledOrders,
    expectedRevenue: round2(revenue - effectiveRevenue), expectedOrdersCount: orderCount - effectiveOrders,
    effectiveChargesTotal: chargesTotal,
    effectiveSaleFee: saleFee, effectiveMlFee: mlFee, effectiveMpFee: mpFee,
    effectiveFinancingFee: financingFee, effectiveShippingFee: shippingFee, effectiveTaxes: 0,
    effectiveNetReceived: round2(effectiveRevenue - chargesTotal),
    settledTransactionAmount: settledRevenue,
    settledNetReceived: round2(settledRevenue * 0.85),
    expectedChargesTotal: round2(chargesTotal * 0.5),
    expectedNetReceived: round2((revenue - effectiveRevenue) * 0.85),
    expectedFeeFloorTotal: round2((revenue - effectiveRevenue) * 0.1),
    expectedShippingTotal: round2((revenue - effectiveRevenue) * 0.05),
    adjustedChargesTotal: chargesTotal, adjustedNetReceived: round2(effectiveRevenue - chargesTotal),
    financeCoverageRevenuePct: 0.66, financeCoverageOrdersPct: 0.66,
    settlementCoverageRevenuePct: 0.53, settlementCoverageOrdersPct: 0.51,
    estimatedFeeRate: 0.1265, estimatedFeeRateDaysUsed: 7,
    pendingBillingOrdersCount: Math.round(orderCount * 0.18),
    pendingSettlementOrdersCount: Math.round(orderCount * 0.3),
    byStatus: [
      { status: "paid", orders: Math.round(orderCount * 0.94), revenue: round2(revenue * 0.95) },
      { status: "cancelled", orders: Math.round(orderCount * 0.06), revenue: round2(revenue * 0.05) },
    ],
    byDate,
  };
}

/* ── SKU monthly sales (historical) ───────────────────────────────────── */
function skuMonthlySales(start: string, end: string) {
  const startMonth = dateOnly(start).slice(0, 7);
  const endMonth = dateOnly(end).slice(0, 7);
  return db.sg_sku_monthly_demand
    .filter((r) => r.month_key >= startMonth && r.month_key <= endMonth)
    .map((r) => {
      const sku = SKU_BY_CODE.get(r.sku);
      return {
        sku: r.sku,
        monthKey: r.month_key,
        qty: r.total_units,
        revenue: round2(r.total_units * (sku?.price ?? 100)),
      };
    });
}

/* ── TikTok ad spend ──────────────────────────────────────────────────── */
function tiktokAdSpend(start: string, end: string) {
  const days = enumerateDays(start, end).length;
  const spendGross = round2(days * 410 * noise(`ttads|${start}`));
  const grossRevenue = round2(spendGross * 4.6);
  const orders = Math.round(days * 21);
  const campaigns = ["Promo Outono", "Lançamento Chokers", "Sempre Ativa Brincos"].map((name, i) => ({
    id: `ttc${i}`, name, type: ["VIDEO", "PRODUCT_SHOPPING_ADS", "LIVE"][i],
    spend: round2(spendGross / 3 * noise(name, 0.7, 1.3)),
    gross_revenue: round2(grossRevenue / 3 * noise(name + "r", 0.7, 1.3)),
    orders: Math.round(orders / 3), roi_credit: round2(spendGross / 30),
  }));
  return {
    spendGross, roiCredit: round2(spendGross * 0.07), grossRevenue, orders,
    productAttributedSpend: round2(spendGross * 0.72),
    campaigns,
    products: SKUS.slice(0, 6).map((s, i) => ({
      id: s.sku, name: s.name, spend: round2(spendGross / 8 * noise(s.sku, 0.6, 1.4)),
      gross_revenue: round2(grossRevenue / 8), orders: Math.round(orders / 8),
    })),
    creatives: [],
    productTotals: [],
    types: [
      { type: "VIDEO", spend: round2(spendGross * 0.55), gross_revenue: round2(grossRevenue * 0.5), orders: Math.round(orders * 0.5), roi_credit: round2(spendGross * 0.04) },
      { type: "PRODUCT_SHOPPING_ADS", spend: round2(spendGross * 0.3), gross_revenue: round2(grossRevenue * 0.35), orders: Math.round(orders * 0.35), roi_credit: round2(spendGross * 0.02) },
      { type: "LIVE", spend: round2(spendGross * 0.15), gross_revenue: round2(grossRevenue * 0.15), orders: Math.round(orders * 0.15), roi_credit: round2(spendGross * 0.01) },
    ],
  };
}

function tiktokSkuProductRevenue() {
  return SKUS.slice(0, 10).map((s) => ({
    sku: s.sku,
    productRevenue: {
      [`${172800 + (hashStr(s.sku) % 999)}`]: round2(s.pop * 8000 * noise(s.sku + "p1")),
      [`${173800 + (hashStr(s.sku + "x") % 999)}`]: round2(s.pop * 2400 * noise(s.sku + "p2")),
    },
  }));
}

function tiktokStatements(start: string, end: string) {
  const out: any[] = [];
  const days = enumerateDays(start, end);
  const step = Math.max(1, Math.floor(days.length / 4));
  for (let i = 0; i < days.length; i += step) {
    const rev = round2(18000 * noise(`stmt|${days[i]}`));
    const fee = round2(rev * 0.08);
    const ship = round2(rev * 0.05);
    out.push({
      id: `stmt_${hashStr(days[i]) % 99999}`,
      statement_time: days[i] + "T03:00:00-03:00",
      payment_id: `pay_${hashStr(days[i]) % 999}`,
      payment_status: "PAID",
      payment_time: days[i] + "T10:00:00-03:00",
      revenue_amount: rev, fee_amount: fee, shipping_cost_amount: ship,
      adjustment_amount: round2(-rev * 0.005),
      settlement_amount: round2(rev - fee - ship),
      settlement_in_period: round2(rev - fee - ship),
      order_count: Math.round(rev / 90), transaction_count: Math.round(rev / 88),
    });
  }
  return out;
}

function tiktokStatementTransactions(statementId: string | undefined) {
  const sid = statementId || "stmt_demo";
  return Array.from({ length: 8 }).map((_, i) => {
    const rev = round2(99 * noise(`${sid}|${i}`, 0.5, 1.8));
    const fee = round2(-rev * 0.12);
    return {
      id: `txn_${sid}_${i}`, statement_id: sid,
      statement_time: new Date().toISOString(), type: "ORDER",
      order_id: (576920000 + i).toString(), adjustment_order_id: null,
      fee_amount: fee, settlement_amount: round2(rev + fee),
      adjustment_amount: 0, revenue_amount: rev,
      platform_commission_amount: round2(-rev * 0.05),
      affiliate_commission_amount: round2(-rev * 0.03),
      affiliate_ads_commission_amount: 0, affiliate_partner_commission_amount: 0,
      referral_fee_amount: round2(-rev * 0.014), transaction_fee_amount: round2(-rev * 0.03),
      actual_return_shipping_fee_amount: 0, shipping_cost_amount: round2(-rev * 0.08),
    };
  });
}

/* ── Coupons / affiliates ─────────────────────────────────────────────── */
const COUPONS = [
  { coupon: "MARIA10", type: "afiliado", label: "Afiliado" },
  { coupon: "INFLU15", type: "influenciador", label: "Influenciador" },
  { coupon: "VIP20", type: "grupo_vip", label: "Grupo VIP" },
  { coupon: "EMBAIXADORA", type: "clientes_embaixadores", label: "Clientes Embaixadores" },
  { coupon: "WPP10", type: "whatsapp", label: "WhatsApp" },
  { coupon: "CRM5", type: "crm", label: "CRM" },
];
function couponAffiliateSummary(start: string, _end: string) {
  const byCoupon = COUPONS.map((c) => {
    const paidRevenue = round2(4000 * noise(c.coupon + "|" + start, 0.4, 1.8));
    return {
      coupon: c.coupon, attributionType: c.type, label: c.label, source: "pedido",
      paidRevenue, paidOrders: Math.round(paidRevenue / 95),
      cancelledRevenue: round2(paidRevenue * 0.02), cancelledOrders: 1,
      discount: round2(paidRevenue * 0.1), lastSeen: new Date().toISOString(),
    };
  });
  const attributedRevenue = round2(byCoupon.reduce((s, c) => s + c.paidRevenue, 0));
  const attributedOrders = byCoupon.reduce((s, c) => s + c.paidOrders, 0);
  const typeMap = new Map<string, any>();
  for (const c of byCoupon) {
    const e = typeMap.get(c.attributionType) || { attributionType: c.attributionType, label: c.label, paidRevenue: 0, paidOrders: 0, cancelledRevenue: 0, cancelledOrders: 0, discount: 0 };
    e.paidRevenue = round2(e.paidRevenue + c.paidRevenue);
    e.paidOrders += c.paidOrders;
    e.cancelledRevenue = round2(e.cancelledRevenue + c.cancelledRevenue);
    e.cancelledOrders += c.cancelledOrders;
    e.discount = round2(e.discount + c.discount);
    typeMap.set(c.attributionType, e);
  }
  return {
    summary: {
      totalCouponRevenue: round2(attributedRevenue * 1.25),
      attributedRevenue, attributedOrders,
      attributedDiscount: round2(byCoupon.reduce((s, c) => s + c.discount, 0)),
      unlinkedRevenue: round2(attributedRevenue * 0.25),
      cancelledRevenue: round2(byCoupon.reduce((s, c) => s + c.cancelledRevenue, 0)),
      cancelledOrders: byCoupon.length,
      linkedCouponCount: COUPONS.length, unlinkedCouponCount: 9,
      couponsInPeriod: COUPONS.length + 9,
    },
    byType: Array.from(typeMap.values()),
    byCoupon,
  };
}
function couponConfig() {
  const rows = COUPONS.map((c) => {
    const paidRevenue = round2(4000 * noise(c.coupon + "|cfg", 0.4, 1.8));
    return {
      coupon: c.coupon, attributionType: c.type, label: c.label, source: "manual",
      usedInPeriod: true, seenInOrders: true,
      paidRevenue, paidOrders: Math.round(paidRevenue / 95),
      lastSeen: new Date().toISOString(),
    };
  });
  return { totalRows: rows.length, rows };
}
