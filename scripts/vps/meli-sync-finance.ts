/**
 * VPS-only — deploy em /opt/sg-sync/src/syncs/meli-sync-finance.ts.
 *
 * Concilia o financeiro do Mercado Livre/Mercado Pago em tres camadas:
 * - orders/payments: /orders/{id} + /v1/payments/{payment_id}
 * - billing: /billing/integration/group/ML/order/details?order_ids=...
 * - settlements: Account Money settlement reports do Mercado Pago
 * - invoices: /billing/integration/monthly/periods + period summary/payment details
 *
 * Execucoes sugeridas:
 *   npx tsx src/runner.ts meli-sync-finance --mode=orders,billing --days=3 --limit=300
 *   npx tsx src/runner.ts meli-sync-finance --mode=settlements --from=2026-05-04 --to=2026-05-04
 *   npx tsx src/runner.ts meli-sync-finance --mode=invoices --invoice_limit=6
 */

import { createHash } from "node:crypto";
import { createSyncHealth, isTimeLimitExceeded, logSyncHealth } from "../shared/sync-health.js";
import { loadTokens, safeRefreshTokens, type Tokens } from "../shared/ml-tokens.js";
import { getSupabase } from "../shared/supabase.js";

const ML_API = "https://api.mercadolibre.com";
const MP_API = "https://api.mercadopago.com";
const DEFAULT_SAFE_LIMIT_MS = 50 * 60_000;
const REQUEST_GAP_MS = Math.max(100, Number(process.env.ML_FINANCE_REQUEST_GAP_MS ?? 250));
const BILLING_REQUEST_GAP_MS = Math.max(REQUEST_GAP_MS, Number(process.env.ML_BILLING_REQUEST_GAP_MS ?? 13_000));
const MAX_RETRIES = Math.max(1, Number(process.env.ML_FINANCE_MAX_RETRIES ?? 4));
const UPSERT_BATCH = 500;

type Body = {
  mode?: string;
  days?: number;
  from?: string;
  to?: string;
  limit?: number;
  order_id?: string | number;
  billing_chunk_size?: number;
  safe_limit_ms?: number;
  force_reports?: boolean;
  create_missing_reports?: boolean;
  invoice_limit?: number;
  invoice_period_key?: string;
  period_key?: string;
  invoice_details?: boolean;
  invoice_detail_limit?: number;
  invoice_detail_page_size?: number;
};

type MlOrderRow = {
  id: string | number;
  date_created: string | null;
  last_updated?: string | null;
  status: string | null;
  paid_amount?: number | null;
  total_amount?: number | null;
};

type ApiResponse = {
  ok: boolean;
  status: number;
  body: any;
  headers: Headers;
};

type BinaryApiResponse = {
  ok: boolean;
  status: number;
  body: Buffer | any;
  headers: Headers;
};

let tokens: Tokens | null = null;
let nextRequestAt = 0;

function boolValue(value: unknown, fallback: boolean) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  return String(value).toLowerCase() === "true";
}

function positiveInt(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function md5(value: string) {
  return createHash("md5").update(value).digest("hex");
}

function num(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

function intValue(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

function chunks<T>(items: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function text(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  return String(value);
}

function dateText(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function dateOnlyText(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const match = raw.match(/\d{4}-\d{2}-\d{2}/);
  if (match) return match[0];
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function listFromBody(body: any): any[] {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.results)) return body.results;
  if (Array.isArray(body?.documents)) return body.documents;
  if (Array.isArray(body?.payments)) return body.payments;
  if (Array.isArray(body?.details)) return body.details;
  if (Array.isArray(body?.data)) return body.data;
  return [];
}

function todayBrt() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00-03:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function defaultFrom(days: number) {
  return addDays(todayBrt(), -days);
}

function brtDayBounds(date: string) {
  return {
    begin: `${date}T03:00:00Z`,
    end: `${addDays(date, 1)}T02:59:59Z`,
  };
}

function period(body: Body, fallbackDays: number) {
  const days = positiveInt(body.days, fallbackDays);
  const from = body.from ?? defaultFrom(days);
  const to = body.to ?? todayBrt();
  return { from, to };
}

function parseModes(raw?: string) {
  const normalized = (raw ?? "orders,billing").trim().toLowerCase();
  if (normalized === "all") return new Set(["orders", "billing", "settlements", "invoices"]);
  return new Set(normalized.split(",").map((part) => part.trim()).filter(Boolean));
}

async function waitTurn() {
  const waitMs = Math.max(0, nextRequestAt - Date.now());
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
  nextRequestAt = Date.now() + REQUEST_GAP_MS;
}

async function parseResponse(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/csv") || contentType.includes("application/octet-stream")) {
    return await response.text();
  }

  const raw = await response.text();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw.slice(0, 1000);
  }
}

async function authedRequest(baseUrl: string, path: string, init: RequestInit = {}): Promise<ApiResponse> {
  if (!tokens) throw new Error("ML tokens not loaded");

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    await waitTurn();
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${tokens.access_token}`,
      },
    });

    if (response.status === 401 && attempt === 0) {
      const refreshed = await safeRefreshTokens(tokens);
      if (!refreshed) {
        return { ok: false, status: response.status, body: await parseResponse(response), headers: response.headers };
      }
      tokens = refreshed;
      continue;
    }

    if (response.status === 429 && attempt < MAX_RETRIES) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const waitMs = Number.isFinite(retryAfter) ? retryAfter * 1000 : 2000 * (attempt + 1);
      nextRequestAt = Math.max(nextRequestAt, Date.now() + waitMs);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }

    if (!response.ok && response.status >= 500 && attempt < MAX_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      continue;
    }

    return {
      ok: response.ok,
      status: response.status,
      body: await parseResponse(response),
      headers: response.headers,
    };
  }

  return { ok: false, status: 429, body: { message: "max retries exceeded" }, headers: new Headers() };
}

async function authedBinaryRequest(baseUrl: string, path: string, init: RequestInit = {}): Promise<BinaryApiResponse> {
  if (!tokens) throw new Error("ML tokens not loaded");

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    await waitTurn();
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${tokens.access_token}`,
      },
    });

    if (response.status === 401 && attempt === 0) {
      const refreshed = await safeRefreshTokens(tokens);
      if (!refreshed) {
        return { ok: false, status: response.status, body: await parseResponse(response), headers: response.headers };
      }
      tokens = refreshed;
      continue;
    }

    if (response.status === 429 && attempt < MAX_RETRIES) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const waitMs = Number.isFinite(retryAfter) ? retryAfter * 1000 : 2000 * (attempt + 1);
      nextRequestAt = Math.max(nextRequestAt, Date.now() + waitMs);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }

    if (!response.ok && response.status >= 500 && attempt < MAX_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      continue;
    }

    if (!response.ok) {
      return { ok: false, status: response.status, body: await parseResponse(response), headers: response.headers };
    }

    return {
      ok: true,
      status: response.status,
      body: Buffer.from(await response.arrayBuffer()),
      headers: response.headers,
    };
  }

  return { ok: false, status: 429, body: { message: "max retries exceeded" }, headers: new Headers() };
}

async function mlGet(path: string) {
  return authedRequest(ML_API, path, { headers: { accept: "application/json" } });
}

async function mlBillingGet(path: string) {
  const response = await mlGet(path);
  if (BILLING_REQUEST_GAP_MS > REQUEST_GAP_MS) {
    nextRequestAt = Math.max(nextRequestAt, Date.now() + BILLING_REQUEST_GAP_MS);
  }
  return response;
}

async function mpGet(path: string) {
  return authedRequest(MP_API, path, { headers: { accept: "application/json" } });
}

async function mpPost(path: string, payload: unknown) {
  return authedRequest(MP_API, path, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

async function loadOrders(body: Body, fallbackDays: number) {
  const { from, to } = period(body, fallbackDays);
  const limit = positiveInt(body.limit, 300);
  const orderId = text(body.order_id);
  let query = getSupabase()
    .from("mercadolivre_orders")
    .select("id,date_created,last_updated,status,paid_amount,total_amount")
    .eq("status", "paid");

  if (orderId) {
    query = query.eq("id", orderId).limit(1);
  } else {
    query = query
      .gte("date_created", `${from}T00:00:00-03:00`)
      .lte("date_created", `${to}T23:59:59-03:00`)
      .order("date_created", { ascending: false })
      .limit(limit);
  }

  const { data, error } = await query;
  if (error) throw error;
  return { orders: (data ?? []) as MlOrderRow[], from, to, limit };
}

async function upsert(table: string, rows: any[], onConflict: string) {
  if (rows.length === 0) return 0;
  let synced = 0;
  for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
    const batch = rows.slice(i, i + UPSERT_BATCH);
    const { error } = await getSupabase().from(table).upsert(batch, { onConflict });
    if (error) throw error;
    synced += batch.length;
  }
  return synced;
}

function paymentRow(orderId: string, payment: any) {
  return {
    payment_id: String(payment.id),
    order_id: orderId,
    status: text(payment.status),
    status_detail: text(payment.status_detail),
    payment_method_id: text(payment.payment_method_id),
    payment_type_id: text(payment.payment_type_id ?? payment.payment_type),
    transaction_amount: num(payment.transaction_amount),
    total_paid_amount: num(payment.total_paid_amount),
    marketplace_fee: num(payment.marketplace_fee),
    shipping_cost: num(payment.shipping_cost),
    coupon_amount: num(payment.coupon_amount),
    date_approved: dateText(payment.date_approved),
    money_release_date: dateText(payment.money_release_date),
    money_release_status: text(payment.money_release_status),
    raw_json: payment,
    synced_at: new Date().toISOString(),
  };
}

function mpPaymentRow(orderId: string, payment: any) {
  const feeDetails = Array.isArray(payment.fee_details) ? payment.fee_details : [];
  const feeTotal = feeDetails.reduce((sum: number, fee: any) => sum + (num(fee.amount) ?? 0), 0);
  return {
    payment_id: String(payment.id),
    order_id: orderId,
    status: text(payment.status),
    status_detail: text(payment.status_detail),
    payment_method_id: text(payment.payment_method_id),
    payment_type_id: text(payment.payment_type_id),
    transaction_amount: num(payment.transaction_amount),
    transaction_amount_refunded: num(payment.transaction_amount_refunded),
    total_paid_amount: num(payment.transaction_details?.total_paid_amount),
    net_received_amount: num(payment.transaction_details?.net_received_amount),
    installments: intValue(payment.installments),
    installment_amount: num(payment.transaction_details?.installment_amount),
    fee_details_total: Math.round(feeTotal * 100) / 100,
    money_release_date: dateText(payment.money_release_date),
    raw_json: payment,
    synced_at: new Date().toISOString(),
  };
}

async function syncPayments(body: Body, startedAt: number, safeLimitMs: number) {
  const loaded = await loadOrders(body, 3);
  let ordersSeen = 0;
  let paymentRows = 0;
  let mpRows = 0;
  let failures = 0;

  for (const order of loaded.orders) {
    if (isTimeLimitExceeded(startedAt, safeLimitMs)) break;
    const orderId = String(order.id);
    const detail = await mlGet(`/orders/${encodeURIComponent(orderId)}`);
    if (!detail.ok) {
      failures += 1;
      console.warn(`orders/${orderId} failed: ${detail.status}`);
      continue;
    }

    ordersSeen += 1;
    const payments = Array.isArray(detail.body?.payments) ? detail.body.payments : [];
    const rows = payments.filter((p: any) => p?.id != null).map((p: any) => paymentRow(orderId, p));
    paymentRows += await upsert("mercadolivre_order_payments", rows, "payment_id");

    for (const row of rows) {
      const mpPayment = await mpGet(`/v1/payments/${encodeURIComponent(row.payment_id)}`);
      if (!mpPayment.ok) {
        failures += 1;
        console.warn(`mp payment ${row.payment_id} failed: ${mpPayment.status}`);
        continue;
      }
      mpRows += await upsert("mercadopago_payments", [mpPaymentRow(orderId, mpPayment.body)], "payment_id");
    }
  }

  return {
    orders_loaded: loaded.orders.length,
    orders_seen: ordersSeen,
    payment_rows: paymentRows,
    mp_payment_rows: mpRows,
    failures,
    period: `${loaded.from} to ${loaded.to}`,
    limit: loaded.limit,
  };
}

function billingHeaderRow(orderId: string, result: any, chargeRows: any[]) {
  const paymentInfo = Array.isArray(result.payment_info) ? result.payment_info : [];
  const saleFee = result.sale_fee ?? {};
  const releaseDates = paymentInfo.map((p: any) => dateText(p.money_release_date)).filter(Boolean).sort();
  const releaseStatuses = paymentInfo.map((p: any) => text(p.money_release_status)).filter(Boolean);
  const taxWithholding = paymentInfo.reduce((sum: number, p: any) => {
    const taxes = Array.isArray(p.tax_details) ? p.tax_details : [];
    return sum + taxes.reduce((inner: number, tax: any) => inner + (num(tax.original_amount) ?? 0), 0);
  }, 0);
  const chargesTotal = chargeRows.reduce((sum, row) => sum + (num(row.detail_amount) ?? 0), 0);

  return {
    order_id: orderId,
    payment_ids: paymentInfo.map((p: any) => String(p.payment_id)).filter(Boolean),
    money_release_date: releaseDates[0] ?? null,
    money_release_status: releaseStatuses[0] ?? null,
    sale_fee_gross: num(saleFee.gross),
    sale_fee_net: num(saleFee.net),
    sale_fee_rebate: num(saleFee.rebate),
    sale_fee_discount: num(saleFee.discount),
    tax_withholding_amount: Math.round(taxWithholding * 100) / 100,
    charges_total: Math.round(chargesTotal * 100) / 100,
    raw_json: result,
    synced_at: new Date().toISOString(),
  };
}

function billingChargeRows(orderId: string, result: any) {
  const details = Array.isArray(result.details) ? result.details : [];
  const firstPaymentId = Array.isArray(result.payment_info) && result.payment_info[0]?.payment_id
    ? String(result.payment_info[0].payment_id)
    : null;

  return details.map((detail: any, index: number) => {
    const charge = detail.charge_info ?? {};
    const shipping = detail.shipping_info ?? {};
    const detailId = text(charge.detail_id ?? charge.id);
    const fallbackKey = md5(JSON.stringify({ orderId, index, charge, shipping }));
    return {
      id: detailId ? `${orderId}:${detailId}` : `${orderId}:${fallbackKey}`,
      order_id: orderId,
      payment_id: text(charge.payment_id) ?? firstPaymentId,
      detail_id: detailId,
      transaction_detail: text(charge.transaction_detail),
      detail_type: text(charge.detail_type),
      detail_sub_type: text(charge.detail_sub_type),
      detail_amount: num(charge.detail_amount),
      debited_from_operation: text(charge.debited_from_operation),
      discount_amount: num(charge.discount_amount),
      rebate_amount: num(charge.rebate),
      shipping_id: text(shipping.shipping_id),
      pack_id: text(shipping.pack_id),
      raw_json: detail,
      synced_at: new Date().toISOString(),
    };
  });
}

async function syncBilling(body: Body, startedAt: number, safeLimitMs: number) {
  const loaded = await loadOrders(body, 14);
  const chunkSize = Math.min(50, positiveInt(body.billing_chunk_size, Number(process.env.ML_FINANCE_BILLING_CHUNK_SIZE ?? 20)));
  let found = 0;
  let empty = 0;
  let failures = 0;
  let chargeRows = 0;

  for (const batch of chunks(loaded.orders, chunkSize)) {
    if (isTimeLimitExceeded(startedAt, safeLimitMs)) break;
    const orderIds = batch.map((order) => String(order.id));
    const response = await mlGet(`/billing/integration/group/ML/order/details?order_ids=${encodeURIComponent(orderIds.join(","))}`);
    if (!response.ok) {
      failures += orderIds.length;
      console.warn(`billing batch ${orderIds[0]}..${orderIds[orderIds.length - 1]} failed: ${response.status}`);
      continue;
    }

    const results = Array.isArray(response.body?.results) ? response.body.results : [];
    if (results.length === 0) {
      empty += orderIds.length;
      continue;
    }

    const headerRows: any[] = [];
    const allCharges: any[] = [];
    const foundIds = new Set<string>();
    for (const result of results) {
      const orderId = text(result.order_id) ?? (results.length === 1 ? orderIds[0] : null);
      if (!orderId) continue;
      const charges = billingChargeRows(orderId, result);
      headerRows.push(billingHeaderRow(orderId, result, charges));
      allCharges.push(...charges);
      foundIds.add(orderId);
    }

    found += await upsert("mercadolivre_billing_order_details", headerRows, "order_id");
    chargeRows += await upsert("mercadolivre_billing_charges", allCharges, "id");
    empty += Math.max(0, orderIds.length - foundIds.size);
  }

  return {
    orders_loaded: loaded.orders.length,
    billing_found: found,
    billing_empty: empty,
    charge_rows: chargeRows,
    failures,
    chunk_size: chunkSize,
    period: `${loaded.from} to ${loaded.to}`,
    limit: loaded.limit,
  };
}

function billingPeriodKey(period: any): string | null {
  return text(period?.key ?? period?.period_key ?? period?.period?.key ?? period?.billing_period?.key);
}

function billingPeriodRow(period: any) {
  const info = period.period ?? period.billing_period ?? period;
  const key = billingPeriodKey(period);
  if (!key) return null;
  return {
    period_key: key,
    group_id: text(period.group_id ?? period.group) ?? "ML",
    document_type: text(period.document_type) ?? "BILL",
    date_from: dateOnlyText(info.date_from ?? period.date_from),
    date_to: dateOnlyText(info.date_to ?? period.date_to),
    expiration_date: dateOnlyText(info.expiration_date ?? period.expiration_date),
    debt_expiration_date: dateOnlyText(period.debt_expiration_date ?? period.debt?.expiration_date),
    amount: num(period.amount ?? period.total_amount ?? period.bill_amount),
    unpaid_amount: num(period.unpaid_amount ?? period.total_debt ?? period.debt_amount),
    period_status: text(period.status ?? period.period_status),
    raw_json: period,
    synced_at: new Date().toISOString(),
  };
}

function billingDocumentRow(periodKey: string, document: any, index: number) {
  const documentId = text(document.document_id ?? document.id ?? document.number ?? document.legal_document_number)
    ?? `${periodKey}:${md5(JSON.stringify({ index, document }))}`;
  return {
    document_id: documentId,
    period_key: periodKey,
    group_id: text(document.group_id ?? document.group) ?? "ML",
    document_type: text(document.document_type ?? document.type),
    expiration_date: dateOnlyText(document.expiration_date),
    amount: num(document.amount ?? document.total_amount),
    unpaid_amount: num(document.unpaid_amount ?? document.total_debt),
    document_status: text(document.status ?? document.document_status),
    site_id: text(document.site_id),
    currency_id: text(document.currency_id ?? document.currency),
    count_details: intValue(document.count_details ?? document.details_count),
    files: document.files ?? null,
    raw_json: document,
    synced_at: new Date().toISOString(),
  };
}

function billingSummaryRow(periodKey: string, summary: any) {
  const periodInfo = summary.period ?? summary.billing_period ?? {};
  const billIncludes = summary.bill_includes ?? summary.billIncludes ?? {};
  const paymentCollected = summary.payment_collected ?? summary.paymentCollected ?? {};
  return {
    period_key: periodKey,
    group_id: text(summary.group_id ?? summary.group) ?? "ML",
    document_type: text(summary.document_type) ?? "BILL",
    nickname: text(summary.nickname ?? summary.user?.nickname),
    date_from: dateOnlyText(periodInfo.date_from ?? summary.date_from),
    date_to: dateOnlyText(periodInfo.date_to ?? summary.date_to),
    expiration_date: dateOnlyText(periodInfo.expiration_date ?? summary.expiration_date),
    bill_total_amount: num(billIncludes.total_amount ?? summary.total_amount),
    total_perception: num(billIncludes.total_perception ?? billIncludes.total_perceptions),
    operation_discount: num(paymentCollected.operation_discount),
    total_payment: num(paymentCollected.total_payment),
    total_credit_note: num(paymentCollected.total_credit_note),
    total_collected: num(paymentCollected.total_collected),
    total_debt: num(paymentCollected.total_debt ?? summary.total_debt),
    raw_json: summary,
    synced_at: new Date().toISOString(),
  };
}

function summaryItemGroup(item: any) {
  const group = item.group ?? item.group_info ?? item.groupInfo ?? {};
  return {
    id: intValue(item.group_id ?? group.id),
    description: text(item.group_description ?? group.description ?? group.name),
  };
}

function billingSummaryItemRows(periodKey: string, summary: any) {
  const billIncludes = summary.bill_includes ?? summary.billIncludes ?? {};
  const charges = Array.isArray(billIncludes.charges) ? billIncludes.charges : [];
  const bonuses = Array.isArray(billIncludes.bonuses) ? billIncludes.bonuses : [];
  const seen = new Map<string, number>();

  return [
    ...charges.map((item: any) => ({ item, kind: "charge" as const })),
    ...bonuses.map((item: any) => ({ item, kind: "bonus" as const })),
  ].map(({ item, kind }) => {
    const group = summaryItemGroup(item);
    const label = text(item.label ?? item.description ?? item.name);
    const type = text(item.type ?? item.code ?? item.charge_type);
    const baseKey = [periodKey, kind, type ?? "", label ?? "", group.id ?? ""].join("|");
    const occurrence = (seen.get(baseKey) ?? 0) + 1;
    seen.set(baseKey, occurrence);
    return {
      id: md5(`${baseKey}|${occurrence}`),
      period_key: periodKey,
      kind,
      label,
      type,
      group_id: group.id,
      group_description: group.description,
      amount: num(item.amount ?? item.total_amount),
      raw_json: item,
      synced_at: new Date().toISOString(),
    };
  });
}

function billingPaymentRows(periodKey: string, body: any) {
  return listFromBody(body).map((payment: any, index: number) => {
    const paymentId = text(payment.payment_id ?? payment.id);
    const paymentDate = dateText(payment.payment_date ?? payment.date);
    const stableKey = [periodKey, paymentId ?? "", paymentDate ?? "", payment.payment_amount ?? "", index].join("|");
    return {
      id: md5(stableKey),
      period_key: periodKey,
      payment_id: paymentId,
      credit_note_number: text(payment.credit_note_number ?? payment.credit_note_id),
      payment_date: paymentDate,
      payment_type: text(payment.payment_type?.id ?? payment.payment_type),
      payment_type_description: text(payment.payment_type?.description ?? payment.payment_type_description),
      payment_method: text(payment.payment_method?.id ?? payment.payment_method),
      payment_method_description: text(payment.payment_method?.description ?? payment.payment_method_description),
      payment_status: text(payment.payment_status?.id ?? payment.payment_status),
      payment_status_description: text(payment.payment_status?.description ?? payment.payment_status_description),
      payment_amount: num(payment.payment_amount ?? payment.amount),
      amount_in_this_period: num(payment.amount_in_this_period),
      amount_in_other_period: num(payment.amount_in_other_period),
      remaining_amount: num(payment.remaining_amount),
      return_amount: num(payment.return_amount),
      raw_json: payment,
      synced_at: new Date().toISOString(),
    };
  });
}

function billingPeriodChargeRows(periodKey: string, body: any) {
  return listFromBody(body).map((detail: any, index: number) => {
    const charge = detail.charge_info ?? detail.chargeInfo ?? detail;
    const discount = detail.discount_info ?? detail.discountInfo ?? {};
    const sales = detail.sales_info ?? detail.salesInfo ?? {};
    const shipping = detail.shipping_info ?? detail.shippingInfo ?? {};
    const document = detail.document_info ?? detail.documentInfo ?? {};
    const item = detail.items_info ?? detail.item_info ?? detail.itemInfo ?? {};
    const marketplace = detail.marketplace_info ?? detail.marketplaceInfo ?? {};
    const currency = detail.currency_info ?? detail.currencyInfo ?? {};
    const detailId = text(charge.detail_id ?? charge.id);
    const stableKey = [
      periodKey,
      detailId ?? "",
      charge.creation_date_time ?? "",
      charge.detail_sub_type ?? "",
      charge.detail_amount ?? "",
      sales.order_id ?? "",
      sales.payment_id ?? "",
      index,
    ].join("|");

    return {
      id: detailId ? `${periodKey}:${detailId}` : `${periodKey}:${md5(stableKey)}`,
      period_key: periodKey,
      document_id: text(document.document_id ?? document.id),
      detail_id: detailId,
      legal_document_number: text(document.legal_document_number ?? document.number),
      creation_date_time: dateText(charge.creation_date_time),
      transaction_detail: text(charge.transaction_detail ?? charge.description),
      detail_type: text(charge.detail_type),
      detail_sub_type: text(charge.detail_sub_type),
      detail_amount: num(charge.detail_amount ?? charge.amount),
      debited_from_operation: text(charge.debited_from_operation),
      charge_amount_without_discount: num(charge.charge_amount_without_discount),
      discount_amount: num(discount.amount ?? charge.discount_amount),
      discount_reason: text(discount.reason ?? discount.description),
      rebate_amount: num(charge.rebate ?? charge.rebate_amount),
      order_id: text(sales.order_id ?? detail.order_id ?? charge.order_id),
      sale_id: text(sales.sale_id ?? sales.id),
      payment_id: text(sales.payment_id ?? charge.payment_id),
      shipping_id: text(shipping.shipping_id),
      pack_id: text(shipping.pack_id ?? sales.pack_id),
      item_id: text(item.item_id ?? item.id),
      marketplace: text(marketplace.marketplace ?? marketplace.name ?? detail.marketplace),
      currency_id: text(currency.currency_id ?? currency.id ?? detail.currency_id),
      raw_json: detail,
      synced_at: new Date().toISOString(),
    };
  });
}

function periodOverlaps(periodRow: any, from: string, to: string) {
  const dateFrom = dateOnlyText(periodRow.date_from ?? periodRow.period?.date_from);
  const dateTo = dateOnlyText(periodRow.date_to ?? periodRow.period?.date_to);
  if (!dateFrom || !dateTo) return true;
  return dateFrom <= to && dateTo >= from;
}

async function deletePeriodRows(table: string, periodKey: string) {
  const { error } = await getSupabase().from(table).delete().eq("period_key", periodKey);
  if (error) throw error;
}

async function loadBillingPeriods(body: Body) {
  const requestedKeys = text(body.invoice_period_key ?? body.period_key)
    ?.split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  if (requestedKeys?.length) {
    return requestedKeys.map((key) => ({ key, period: { key } }));
  }

  const { from, to } = period(body, 180);
  const limit = Math.min(60, positiveInt(body.invoice_limit, 8));
  const response = await mlBillingGet(`/billing/integration/monthly/periods?group=ML&document_type=BILL&limit=${limit}`);
  if (!response.ok) {
    throw new Error(`billing monthly periods failed: ${response.status}`);
  }

  const rows = listFromBody(response.body);
  const filtered = rows.filter((row) => periodOverlaps(row, from, to));
  return filtered.length > 0 ? filtered : rows.slice(0, limit);
}

async function syncBillingInvoiceDetails(periodKey: string, body: Body, startedAt: number, safeLimitMs: number) {
  if (!boolValue(body.invoice_details, false)) {
    return { detail_rows: 0, detail_pages: 0, skipped: true, failures: 0 };
  }

  const maxRows = positiveInt(body.invoice_detail_limit, 1000);
  const pageSize = Math.min(500, positiveInt(body.invoice_detail_page_size, 200));
  let detailRows = 0;
  let pages = 0;
  let failures = 0;

  for (let offset = 0; offset < maxRows; offset += pageSize) {
    if (isTimeLimitExceeded(startedAt, safeLimitMs)) break;
    const response = await mlBillingGet(`/billing/integration/periods/key/${encodeURIComponent(periodKey)}/group/ML/details?document_type=BILL&limit=${pageSize}&offset=${offset}`);
    if (!response.ok) {
      failures += 1;
      console.warn(`billing invoice details ${periodKey} offset ${offset} failed: ${response.status}`);
      break;
    }
    const rows = billingPeriodChargeRows(periodKey, response.body);
    pages += 1;
    detailRows += await upsert("mercadolivre_billing_period_charges", rows, "id");
    if (rows.length < pageSize) break;
  }

  return { detail_rows: detailRows, detail_pages: pages, skipped: false, failures };
}

async function syncBillingInvoices(body: Body, startedAt: number, safeLimitMs: number) {
  const periods = await loadBillingPeriods(body);
  let periodRows = 0;
  let documentRows = 0;
  let summaryRows = 0;
  let summaryItems = 0;
  let paymentRows = 0;
  let detailRows = 0;
  let failures = 0;
  const syncedPeriods: string[] = [];

  for (const periodInfo of periods) {
    if (isTimeLimitExceeded(startedAt, safeLimitMs)) break;
    const periodKey = billingPeriodKey(periodInfo);
    if (!periodKey) {
      failures += 1;
      continue;
    }
    syncedPeriods.push(periodKey);

    const periodRow = billingPeriodRow(periodInfo);
    if (periodRow) {
      periodRows += await upsert("mercadolivre_billing_periods", [periodRow], "period_key");
    }

    const documents = await mlBillingGet(`/billing/integration/periods/key/${encodeURIComponent(periodKey)}/documents?group=ML&document_type=BILL&limit=100`);
    if (documents.ok) {
      await deletePeriodRows("mercadolivre_billing_documents", periodKey);
      documentRows += await upsert(
        "mercadolivre_billing_documents",
        listFromBody(documents.body).map((document, index) => billingDocumentRow(periodKey, document, index)),
        "document_id",
      );
    } else {
      failures += 1;
      console.warn(`billing invoice documents ${periodKey} failed: ${documents.status}`);
    }

    const summary = await mlBillingGet(`/billing/integration/periods/key/${encodeURIComponent(periodKey)}/summary/details?group=ML&document_type=BILL`);
    if (summary.ok) {
      await deletePeriodRows("mercadolivre_billing_summary_items", periodKey);
      summaryRows += await upsert("mercadolivre_billing_period_summaries", [billingSummaryRow(periodKey, summary.body)], "period_key");
      summaryItems += await upsert("mercadolivre_billing_summary_items", billingSummaryItemRows(periodKey, summary.body), "id");
    } else {
      failures += 1;
      console.warn(`billing invoice summary ${periodKey} failed: ${summary.status}`);
    }

    const payments = await mlBillingGet(`/billing/integration/periods/key/${encodeURIComponent(periodKey)}/group/ML/payment/details?document_type=BILL&limit=200`);
    if (payments.ok) {
      await deletePeriodRows("mercadolivre_billing_period_payments", periodKey);
      paymentRows += await upsert("mercadolivre_billing_period_payments", billingPaymentRows(periodKey, payments.body), "id");
    } else if (payments.status !== 404) {
      failures += 1;
      console.warn(`billing invoice payments ${periodKey} failed: ${payments.status}`);
    }

    const details = await syncBillingInvoiceDetails(periodKey, body, startedAt, safeLimitMs);
    detailRows += details.detail_rows;
    failures += details.failures;
  }

  return {
    periods_seen: periods.length,
    periods_synced: periodRows,
    documents_synced: documentRows,
    summaries_synced: summaryRows,
    summary_items_synced: summaryItems,
    payments_synced: paymentRows,
    detail_rows_synced: detailRows,
    failures,
    period_keys: syncedPeriods,
    invoice_details: boolValue(body.invoice_details, false),
  };
}

function parseDelimited(textBody: string) {
  const firstLine = textBody.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes(";") ? ";" : ",";
  const rows: string[][] = [];
  let current = "";
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < textBody.length; i += 1) {
    const char = textBody[i];
    const next = textBody[i + 1];

    if (char === '"' && inQuotes && next === '"') {
      current += '"';
      i += 1;
      continue;
    }
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (char === delimiter && !inQuotes) {
      row.push(current);
      current = "";
      continue;
    }
    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i += 1;
      row.push(current);
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      current = "";
      continue;
    }
    current += char;
  }

  row.push(current);
  if (row.some((cell) => cell !== "")) rows.push(row);
  if (rows.length === 0) return [];

  const headers = rows[0].map((header) => header.replace(/^\uFEFF/, "").trim());
  return rows.slice(1).map((cells) => {
    const out: Record<string, string> = {};
    headers.forEach((header, index) => {
      out[header] = cells[index] ?? "";
    });
    return out;
  });
}

async function parseSettlementFile(fileName: string, contentType: string, body: Buffer) {
  const lowerName = fileName.toLowerCase();
  const lowerType = contentType.toLowerCase();
  if (lowerName.endsWith(".xlsx") || lowerType.includes("spreadsheet")) {
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(body, { type: "buffer", cellDates: false, raw: false });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) return [];
    const sheet = workbook.Sheets[sheetName];
    return XLSX.utils.sheet_to_json<Record<string, string>>(sheet, { defval: "", raw: false });
  }

  return parseDelimited(body.toString("utf8"));
}

function reportRow(report: any) {
  return {
    id: String(report.id),
    begin_date: dateText(report.begin_date),
    end_date: dateText(report.end_date),
    status: text(report.status),
    file_name: text(report.file_name),
    format: text(report.format),
    date_created: dateText(report.date_created ?? report.generation_date),
    raw_json: report,
    updated_at: new Date().toISOString(),
  };
}

function movementRow(report: any, fileName: string, raw: Record<string, string>, index: number) {
  const stableParts = [
    raw.SOURCE_ID,
    raw.ORDER_ID,
    raw.EXTERNAL_REFERENCE,
    raw.TRANSACTION_TYPE,
    raw.TRANSACTION_DATE,
    raw.SETTLEMENT_DATE,
    raw.TRANSACTION_AMOUNT,
    raw.SETTLEMENT_NET_AMOUNT,
    raw.REAL_AMOUNT,
  ].map((value) => value ?? "");
  const stableKey = stableParts.some(Boolean) ? stableParts.join("|") : `${fileName}:${index}:${JSON.stringify(raw)}`;
  const rowKey = md5(stableKey);
  return {
    id: rowKey,
    report_id: String(report.id),
    file_name: fileName,
    source_id: text(raw.SOURCE_ID),
    order_id: text(raw.ORDER_ID),
    external_reference: text(raw.EXTERNAL_REFERENCE),
    transaction_type: text(raw.TRANSACTION_TYPE),
    transaction_amount: num(raw.TRANSACTION_AMOUNT),
    fee_amount: num(raw.FEE_AMOUNT),
    mkp_fee_amount: num(raw.MKP_FEE_AMOUNT),
    financing_fee_amount: num(raw.FINANCING_FEE_AMOUNT),
    shipping_fee_amount: num(raw.SHIPPING_FEE_AMOUNT),
    taxes_amount: num(raw.TAXES_AMOUNT),
    coupon_amount: num(raw.COUPON_AMOUNT),
    settlement_net_amount: num(raw.SETTLEMENT_NET_AMOUNT),
    real_amount: num(raw.REAL_AMOUNT),
    payment_method: text(raw.PAYMENT_METHOD),
    payment_method_type: text(raw.PAYMENT_METHOD_TYPE),
    installments: intValue(raw.INSTALLMENTS),
    shipping_id: text(raw.SHIPPING_ID),
    pack_id: text(raw.PACK_ID),
    raw_row: raw,
    synced_at: new Date().toISOString(),
  };
}

function reportBounds(report: any) {
  const begin = text(report.begin_date)?.slice(0, 10) ?? null;
  const end = text(report.end_date)?.slice(0, 10) ?? null;
  return { begin, end };
}

function reportOverlaps(report: any, from: string, to: string) {
  const { begin, end } = reportBounds(report);
  if (!begin || !end) return false;
  return begin <= to && end >= from;
}

function reportCoversDay(report: any, day: string) {
  const { begin, end } = reportBounds(report);
  if (!begin || !end) return false;
  return begin <= day && end >= day;
}

async function refreshReportList() {
  const response = await mpGet("/v1/account/settlement_report/list");
  if (!response.ok || !Array.isArray(response.body)) {
    throw new Error(`settlement_report/list failed: ${response.status}`);
  }
  const rows = response.body.map(reportRow);
  await upsert("mercadopago_account_money_reports", rows, "id");
  return response.body;
}

async function importReport(report: any, force: boolean) {
  const fileName = text(report.file_name);
  if (!fileName) return { imported: 0, skipped: true, reason: "file_not_ready" };

  if (!force) {
    const { data, error } = await getSupabase()
      .from("mercadopago_account_money_reports")
      .select("downloaded_at")
      .eq("id", String(report.id))
      .maybeSingle();
    if (error) throw error;
    if (data?.downloaded_at) return { imported: 0, skipped: true, reason: "already_downloaded" };
  }

  const response = await authedBinaryRequest(MP_API, `/v1/account/settlement_report/${encodeURIComponent(fileName)}`, {
    headers: {
      accept: "text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream,*/*",
    },
  });
  if (!response.ok || !Buffer.isBuffer(response.body)) {
    throw new Error(`download report ${fileName} failed: ${response.status}`);
  }

  const parsed = await parseSettlementFile(fileName, response.headers.get("content-type") ?? "", response.body);
  const movements = parsed
    .map((raw, index) => movementRow(report, fileName, raw, index))
    .filter((row) => row.order_id || row.external_reference || row.source_id);
  const imported = await upsert("mercadopago_account_money_movements", movements, "id");

  const { error } = await getSupabase()
    .from("mercadopago_account_money_reports")
    .upsert({
      ...reportRow(report),
      downloaded_at: new Date().toISOString(),
      rows_imported: imported,
    }, { onConflict: "id" });
  if (error) throw error;

  return { imported, skipped: false, reason: null };
}

async function ensureReportForDay(date: string, reports: any[]) {
  const bounds = brtDayBounds(date);
  const existing = reports
    .filter((report) => report.begin_date === bounds.begin && report.end_date === bounds.end)
    .sort((a, b) => String(b.date_created ?? "").localeCompare(String(a.date_created ?? "")))[0];

  if (existing) return existing;

  const created = await mpPost("/v1/account/settlement_report", {
    begin_date: bounds.begin,
    end_date: bounds.end,
  });
  if (!created.ok) {
    throw new Error(`create settlement report ${date} failed: ${created.status}`);
  }
  await upsert("mercadopago_account_money_reports", [reportRow(created.body)], "id");
  return created.body;
}

async function syncSettlements(body: Body, startedAt: number, safeLimitMs: number) {
  const { from, to } = period(body, 1);
  const force = boolValue(body.force_reports, false);
  const createMissing = boolValue(body.create_missing_reports, true);
  let reports = await refreshReportList();
  let generatedOrFound = 0;
  let imported = 0;
  let skipped = 0;
  const days: string[] = [];
  const importedReports = new Set<string>();

  const overlappingReadyReports = reports
    .filter((report) => text(report.file_name) && reportOverlaps(report, from, to))
    .sort((a, b) => String(a.begin_date ?? "").localeCompare(String(b.begin_date ?? "")));

  for (const report of overlappingReadyReports) {
    if (isTimeLimitExceeded(startedAt, safeLimitMs)) break;
    const result = await importReport(report, force);
    imported += result.imported;
    if (result.skipped) skipped += 1;
    importedReports.add(String(report.id));
  }

  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (isTimeLimitExceeded(startedAt, safeLimitMs)) break;
    days.push(day);
    if (reports.some((report) => text(report.file_name) && reportCoversDay(report, day))) {
      skipped += 1;
      continue;
    }
    if (!createMissing) {
      skipped += 1;
      continue;
    }
    const report = await ensureReportForDay(day, reports);
    reports.push(report);
    generatedOrFound += 1;
    if (!report.file_name) {
      skipped += 1;
      continue;
    }
    if (importedReports.has(String(report.id))) {
      skipped += 1;
      continue;
    }
    const result = await importReport(report, force);
    imported += result.imported;
    if (result.skipped) skipped += 1;
    importedReports.add(String(report.id));
  }

  // Refresh once more so newly-created reports may move from pending to file-ready
  // on a later scheduled run without relying on the dashboard.
  reports = await refreshReportList();

  return {
    days,
    reports_seen: reports.length,
    ready_reports_overlapping: overlappingReadyReports.length,
    reports_generated_or_found: generatedOrFound,
    movement_rows_imported: imported,
    skipped,
    force_reports: force,
    create_missing_reports: createMissing,
  };
}

export async function run(body: Body = {}): Promise<void> {
  const startedAt = Date.now();
  const health = createSyncHealth("meli-sync-finance");
  const modes = parseModes(body.mode);
  const safeLimitMs = Number(body.safe_limit_ms ?? DEFAULT_SAFE_LIMIT_MS);

  tokens = await loadTokens();
  if (!tokens) throw new Error("ML tokens not found");

  try {
    const metadata: Record<string, any> = {
      mode: Array.from(modes),
      safe_limit_ms: safeLimitMs,
    };

    if (modes.has("orders")) {
      metadata.orders = await syncPayments(body, startedAt, safeLimitMs);
      health.synced += metadata.orders.payment_rows + metadata.orders.mp_payment_rows;
      health.failed += metadata.orders.failures;
    }

    if (modes.has("billing")) {
      metadata.billing = await syncBilling(body, startedAt, safeLimitMs);
      health.synced += metadata.billing.billing_found + metadata.billing.charge_rows;
      health.failed += metadata.billing.failures;
    }

    if (modes.has("invoices")) {
      metadata.invoices = await syncBillingInvoices(body, startedAt, safeLimitMs);
      health.synced += metadata.invoices.periods_synced
        + metadata.invoices.documents_synced
        + metadata.invoices.summaries_synced
        + metadata.invoices.summary_items_synced
        + metadata.invoices.payments_synced
        + metadata.invoices.detail_rows_synced;
      health.failed += metadata.invoices.failures;
    }

    if (modes.has("settlements")) {
      metadata.settlements = await syncSettlements(body, startedAt, safeLimitMs);
      health.synced += metadata.settlements.movement_rows_imported;
    }

    health.metadata = metadata;
    await logSyncHealth(health);
    console.log(JSON.stringify({ status: "ok", synced: health.synced, failed: health.failed, metadata }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    health.errors.push(message);
    await logSyncHealth(health);
    throw error;
  }
}
