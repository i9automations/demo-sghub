/**
 * VPS-only — deploy em /opt/sg-sync/src/syncs/fiscal-meli-full-returns.ts.
 *
 * Worker fiscal dedicado para Mercado Livre Full:
 * - consulta a NF original/devolucao na API fiscal do Mercado Livre;
 * - salva `mercadolivre_invoices` e `mercadolivre_invoice_lookups`;
 * - se o MELI ja emitiu devolucao, o radar resolve pela view;
 * - se nao ha devolucao do MELI, valida/deixa para rechecagem.
 *
 * A emissao pelo Bling e um caminho explicito de contingencia:
 * use `--emit-missing-return=true` somente quando houver decisao operacional de
 * que o MELI nao vai emitir a NF de retorno daquele caso.
 */

import "dotenv/config";
import { pathToFileURL } from "node:url";
import { getSupabase } from "../shared/supabase.js";
import { loadTokens, safeRefreshTokens, type Tokens } from "../shared/ml-tokens.js";
import { createSyncHealth, logSyncHealth } from "../shared/sync-health.js";

const ML_API = "https://api.mercadolibre.com";
const SELLER_ID = process.env.ML_SELLER_ID || "747884827";
const BLING_API_BASE_URL = (process.env.BLING_API_BASE_URL || "https://api.bling.com.br/Api/v3").replace(/\/$/, "");
const BLING_AUTH_BASE_URL = (process.env.BLING_AUTH_BASE_URL || "https://www.bling.com.br/Api/v3").replace(/\/$/, "");
const BLING_BASIC_AUTH = process.env.BLING_BASIC_AUTH || "";
const BLING_CLIENT_ID = process.env.BLING_CLIENT_ID || "";
const BLING_CLIENT_SECRET = process.env.BLING_CLIENT_SECRET || "";
const FISCAL_RETURN_NFE_EMISSION_ENABLED = process.env.FISCAL_RETURN_NFE_EMISSION_ENABLED === "true";
const BLING_RETURN_NFE_ENABLED = process.env.BLING_RETURN_NFE_ENABLED === "true";
const BLING_RETURN_SEND_TO_SEFAZ_ENABLED = process.env.BLING_RETURN_SEND_TO_SEFAZ_ENABLED === "true";
const RETURN_NFE_CREATE_ENABLED = FISCAL_RETURN_NFE_EMISSION_ENABLED && BLING_RETURN_NFE_ENABLED;
const RETURN_NFE_SEND_TO_SEFAZ_ENABLED = FISCAL_RETURN_NFE_EMISSION_ENABLED && BLING_RETURN_SEND_TO_SEFAZ_ENABLED;
const BLING_RETURN_STOCK_LAUNCH_ENABLED = process.env.BLING_RETURN_STOCK_LAUNCH_ENABLED !== "false";
const BLING_RETURN_ESTORNOS_DEPOSIT_ID = positiveInt(process.env.BLING_RETURN_ESTORNOS_DEPOSIT_ID, 14886811790);
const BLING_RETURN_ESTORNOS_DEPOSIT_NAME = process.env.BLING_RETURN_ESTORNOS_DEPOSIT_NAME || "Estornos";
const BLING_RETURN_SERIES = process.env.BLING_RETURN_SERIES || "";
const BLING_RETURN_NATURE_OPERATION_ID = process.env.BLING_RETURN_NATURE_OPERATION_ID || "";
const BLING_RETURN_NATURE_OPERATION_ID_PF = process.env.BLING_RETURN_NATURE_OPERATION_ID_PF || "";
const BLING_RETURN_NATURE_OPERATION_ID_PJ = process.env.BLING_RETURN_NATURE_OPERATION_ID_PJ || "";
const BLING_RETURN_SEFAZ_POLL_ATTEMPTS = positiveInt(process.env.BLING_RETURN_SEFAZ_POLL_ATTEMPTS, 10);
const BLING_RETURN_SEFAZ_POLL_GAP_MS = positiveInt(process.env.BLING_RETURN_SEFAZ_POLL_GAP_MS, 3000);
const BLING_REQUEST_GAP_MS = Math.max(1000, positiveInt(process.env.BLING_REQUEST_GAP_MS, 2500));
const BLING_RATE_LIMIT_MAX_RETRIES = positiveInt(process.env.BLING_RATE_LIMIT_MAX_RETRIES, 8);
const BLING_RATE_LIMIT_RETRY_BASE_MS = positiveInt(process.env.BLING_RATE_LIMIT_RETRY_BASE_MS, 10000);
const ML_FULL_EMIT_MISSING_RETURN_ENABLED = process.env.ML_FULL_EMIT_MISSING_RETURN_ENABLED === "true";
const ML_REQUEST_GAP_MS = Math.max(100, positiveInt(process.env.ML_INVOICE_REQUEST_GAP_MS, 250));
const ML_MAX_RETRIES = positiveInt(process.env.ML_INVOICE_MAX_RETRIES, 4);
const DEFAULT_REFRESH_TOKEN_TTL_MS = 29 * 24 * 60 * 60 * 1000;
const ACCESS_TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;

type Body = {
  limit?: number;
  from?: string;
  to?: string;
  case_key?: string;
  dry_run?: boolean;
  emit_missing_return?: boolean;
};

type QueueRow = {
  case_key: string;
  marketplace_order_id: string;
  event_at: string | null;
  amount: number | null;
  decision_status: string | null;
  return_invoice_id: string | null;
  return_invoice_key: string | null;
  worker_priority?: number | null;
};

type MlOrder = {
  id: string | number;
  shipment_id: string | number | null;
  shipping_type: string | null;
  shipping_status: string | null;
  status: string | null;
  status_detail: string | null;
};

type MlResponse = {
  ok: boolean;
  status: number;
  path: string;
  body: any;
};

type MeliReturnSignals = {
  classification: string;
  reason: string;
  order: any | null;
  shipment: any | null;
  shipment_history: any | null;
  claims: any | null;
  api_statuses: Record<string, number | null>;
};

let mlTokens: Tokens | null = null;
let nextMlRequestAt = 0;
let nextBlingRequestAt = 0;

function positiveInt(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function boolValue(value: unknown, fallback: boolean) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  return String(value).toLowerCase() === "true";
}

function text(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  return String(value);
}

function num(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

function onlyDigits(value: unknown) {
  return String(value ?? "").replace(/\D/g, "");
}

function normalizeText(value: unknown) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function dateText(value: unknown) {
  const raw = text(value);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseBlingDate(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.startsWith("0000-00-00")) return null;
  const date = new Date(raw.includes("T") ? raw : `${raw.replace(" ", "T")}-03:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseJson(raw: string) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw.slice(0, 1000);
  }
}

function compactErrorBody(data: any, fallback: string) {
  if (!data) return fallback;
  if (typeof data === "string") return data.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || fallback;
  return String(data?.message ?? data?.error?.message ?? data?.error?.description ?? data?.error ?? fallback);
}

async function waitMlTurn() {
  const waitMs = Math.max(0, nextMlRequestAt - Date.now());
  if (waitMs > 0) await sleep(waitMs);
  nextMlRequestAt = Date.now() + ML_REQUEST_GAP_MS;
}

async function mlGet(path: string): Promise<MlResponse> {
  if (!mlTokens) throw new Error("ML tokens not loaded");

  for (let attempt = 0; attempt <= ML_MAX_RETRIES; attempt += 1) {
    await waitMlTurn();
    const response = await fetch(`${ML_API}${path}`, {
      headers: {
        authorization: `Bearer ${mlTokens.access_token}`,
        accept: "application/json",
      },
    });
    const body = parseJson(await response.text());

    if (response.status === 401 && attempt === 0) {
      const refreshed = await safeRefreshTokens(mlTokens);
      if (!refreshed) return { ok: false, status: response.status, path, body };
      mlTokens = refreshed;
      continue;
    }

    if (response.status === 429 && attempt < ML_MAX_RETRIES) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const waitMs = Number.isFinite(retryAfter) ? retryAfter * 1000 : 2000 * (attempt + 1);
      nextMlRequestAt = Math.max(nextMlRequestAt, Date.now() + waitMs);
      await sleep(waitMs);
      continue;
    }

    if (!response.ok && response.status >= 500 && attempt < ML_MAX_RETRIES) {
      await sleep(1000 * (attempt + 1));
      continue;
    }

    return { ok: response.ok, status: response.status, path, body };
  }

  return { ok: false, status: 429, path, body: { message: "max retries exceeded" } };
}

function basicAuthHeader() {
  if (BLING_BASIC_AUTH) return `Basic ${BLING_BASIC_AUTH}`;
  if (BLING_CLIENT_ID && BLING_CLIENT_SECRET) {
    return `Basic ${Buffer.from(`${BLING_CLIENT_ID}:${BLING_CLIENT_SECRET}`, "utf8").toString("base64")}`;
  }
  throw new Error("Missing BLING_BASIC_AUTH or BLING_CLIENT_ID/BLING_CLIENT_SECRET");
}

function tokenDates(data: any) {
  const now = Date.now();
  const accessSeconds = Number(data?.expires_in);
  const refreshSeconds = Number(data?.refresh_expires_in);
  return {
    access_token_expires_at: new Date(now + (Number.isFinite(accessSeconds) ? accessSeconds : 21600) * 1000).toISOString(),
    refresh_token_expires_at: new Date(now + (Number.isFinite(refreshSeconds) ? refreshSeconds * 1000 : DEFAULT_REFRESH_TOKEN_TTL_MS)).toISOString(),
  };
}

async function loadBlingToken() {
  const { data, error } = await getSupabase()
    .from("bling_tokens")
    .select("*")
    .eq("id", "default")
    .maybeSingle();
  if (error) throw new Error(`Unable to load Bling token: ${error.message}`);
  if (!data?.refresh_token) throw new Error("Bling refresh token not found");
  return data as { access_token?: string | null; refresh_token: string; access_token_expires_at?: string | null };
}

async function saveBlingToken(data: any) {
  const dates = tokenDates(data);
  const row = {
    id: "default",
    access_token: String(data.access_token),
    refresh_token: String(data.refresh_token),
    token_type: data.token_type ? String(data.token_type) : "Bearer",
    scope: data.scope ? String(data.scope) : null,
    access_token_expires_at: dates.access_token_expires_at,
    refresh_token_expires_at: dates.refresh_token_expires_at,
    raw_json: data,
    updated_at: new Date().toISOString(),
  };
  const { error } = await getSupabase().from("bling_tokens").upsert(row, { onConflict: "id" });
  if (error) throw new Error(`Unable to save Bling token: ${error.message}`);
  return row;
}

async function refreshBlingToken(refreshToken: string) {
  const body = new URLSearchParams();
  body.set("grant_type", "refresh_token");
  body.set("refresh_token", refreshToken);
  const response = await fetch(`${BLING_AUTH_BASE_URL}/oauth/token`, {
    method: "POST",
    headers: {
      authorization: basicAuthHeader(),
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      "enable-jwt": "1",
    },
    body,
  });
  const raw = await response.text();
  const data = raw ? JSON.parse(raw) : {};
  if (!response.ok) throw new Error(`Bling OAuth error ${response.status}: ${compactErrorBody(data, response.statusText)}`);
  return saveBlingToken(data);
}

async function getBlingAccessToken() {
  const row = await loadBlingToken();
  const expiresAt = row.access_token_expires_at ? new Date(row.access_token_expires_at).getTime() : 0;
  if (row.access_token && Number.isFinite(expiresAt) && expiresAt > Date.now() + ACCESS_TOKEN_REFRESH_SKEW_MS) {
    return row.access_token;
  }
  const refreshed = await refreshBlingToken(row.refresh_token);
  return refreshed.access_token;
}

async function waitBlingTurn() {
  const waitMs = Math.max(0, nextBlingRequestAt - Date.now());
  if (waitMs > 0) await sleep(waitMs);
  nextBlingRequestAt = Date.now() + BLING_REQUEST_GAP_MS;
}

function retryAfterMs(response: Response, data: any, attempt: number) {
  const header = response.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(1000, seconds * 1000);
  }
  const period = String(data?.error?.period ?? "").toLowerCase();
  return Math.max(period.includes("second") ? 1000 : 0, BLING_RATE_LIMIT_RETRY_BASE_MS * (attempt + 1));
}

async function blingRequest<T>(path: string, options: { method?: string; body?: any } = {}): Promise<T> {
  let token = await getBlingAccessToken();
  let refreshedAfterUnauthorized = false;

  for (let attempt = 0; attempt <= BLING_RATE_LIMIT_MAX_RETRIES; attempt += 1) {
    await waitBlingTurn();
    const response = await fetch(`${BLING_API_BASE_URL}${path}`, {
      method: options.method || "GET",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        "content-type": "application/json",
        "enable-jwt": "1",
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });

    if (response.status === 401 && !refreshedAfterUnauthorized) {
      const row = await loadBlingToken();
      const refreshed = await refreshBlingToken(row.refresh_token);
      token = refreshed.access_token;
      refreshedAfterUnauthorized = true;
      continue;
    }

    const raw = await response.text();
    const data = parseJson(raw);
    if (response.status === 429 && attempt < BLING_RATE_LIMIT_MAX_RETRIES) {
      const waitMs = retryAfterMs(response, data, attempt);
      nextBlingRequestAt = Math.max(nextBlingRequestAt, Date.now() + waitMs);
      await sleep(waitMs);
      continue;
    }
    if (!response.ok) throw new Error(`Bling API error ${response.status} on ${path}: ${compactErrorBody(data, response.statusText)}`);
    return data as T;
  }

  throw new Error("Bling API error 429: limite de requisicoes atingido");
}

function invoiceArray(body: any): any[] {
  if (!body) return [];
  if (Array.isArray(body)) return body;
  if (Array.isArray(body.results)) return body.results;
  if (Array.isArray(body.data)) return body.data;
  return [body];
}

function documentFromIdentifications(value: any) {
  if (!value || typeof value !== "object") return null;
  return text(value.cnpj ?? value.cpf ?? value.CNPJ ?? value.CPF);
}

function invoiceRow(invoice: any, order: MlOrder, endpoint: string) {
  const attributes = invoice?.attributes ?? {};
  const issuer = invoice?.issuer ?? {};
  const recipient = invoice?.recipient ?? {};
  const invoiceId = text(invoice?.id);
  if (!invoiceId) throw new Error("invoice_without_id");

  return {
    id: invoiceId,
    seller_id: SELLER_ID,
    order_id: String(order.id),
    shipment_id: order.shipment_id == null ? null : String(order.shipment_id),
    site_id: text(invoice?.site_id),
    status: text(invoice?.status),
    invoice_number: text(invoice?.invoice_number ?? invoice?.number ?? attributes.invoice_number),
    invoice_key: text(attributes.invoice_key ?? invoice?.invoice_key),
    invoice_source: text(attributes.invoice_source),
    order_source: text(attributes.order_source),
    invoice_type: text(attributes.invoice_type),
    status_code: num(attributes.status_code),
    status_description: text(attributes.status_description),
    authorization_date: dateText(attributes.authorization_date),
    invoice_creation_date: dateText(attributes.invoice_creation_date),
    cancellation_date: dateText(attributes.cancellation_date),
    cancellation_reason: text(attributes.cancellation_reason),
    external_id: text(attributes.external_id),
    danfe_location: text(attributes.danfe_location),
    xml_location: text(attributes.xml_location),
    issuer_name: text(issuer.name),
    issuer_document: documentFromIdentifications(issuer.identifications),
    recipient_name: text(recipient.name),
    recipient_document: documentFromIdentifications(recipient.identifications),
    total_amount: num(invoice?.total_amount ?? invoice?.amount ?? attributes.total_amount),
    reference_invoices: Array.isArray(attributes.reference_invoices) ? attributes.reference_invoices : [],
    raw_json: { ...invoice, _synced_from_endpoint: endpoint },
    synced_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function lookupRow(order: MlOrder, status: string, endpoint: string | null, httpStatus: number | null, invoice: any | null, error: any | null) {
  const attributes = invoice?.attributes ?? {};
  return {
    order_id: String(order.id),
    seller_id: SELLER_ID,
    shipment_id: order.shipment_id == null ? null : String(order.shipment_id),
    shipping_type: order.shipping_type,
    order_status: order.status,
    lookup_status: status,
    lookup_endpoint: endpoint,
    http_status: httpStatus,
    invoice_id: invoice?.id == null ? null : String(invoice.id),
    invoice_status: text(invoice?.status),
    invoice_number: text(invoice?.invoice_number ?? invoice?.number ?? attributes.invoice_number),
    invoice_key: text(attributes.invoice_key ?? invoice?.invoice_key),
    invoice_source: text(attributes.invoice_source),
    invoice_authorization_date: dateText(attributes.authorization_date),
    last_checked_at: new Date().toISOString(),
    last_error: error ? compactErrorBody(error, "Erro ao consultar NF Meli") : null,
    raw_error: error,
    synced_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function isMeliInvoiceAuthorized(invoice: any) {
  return (
    normalizeText(invoice?.status) === "authorized"
    || Number(invoice?.attributes?.status_code) === 100
    || normalizeText(invoice?.attributes?.status_description).includes("autoriz")
  ) && !invoice?.attributes?.cancellation_date;
}

function isMeliInvoiceCancelled(invoice: any) {
  return normalizeText(invoice?.status).includes("cancel") || Boolean(invoice?.attributes?.cancellation_date);
}

function meliTransactionType(invoice: any) {
  return normalizeText(invoice?.fiscal_data?.transaction_type ?? invoice?.attributes?.invoice_type ?? invoice?.attributes?.external_id);
}

function isCustomerReturnInvoice(invoice: any) {
  const type = meliTransactionType(invoice);
  const externalId = normalizeText(invoice?.attributes?.external_id);
  return (
    type === "sale_return"
    || externalId.includes("sale_return")
    || externalId.includes("devolution")
  ) && !type.includes("symbolic_inbound_return");
}

function isSaleInvoice(invoice: any) {
  return meliTransactionType(invoice) === "sale" || normalizeText(invoice?.attributes?.external_id).startsWith("sale-sale");
}

function pickBestInvoices(invoices: any[]) {
  const authorized = invoices.filter((invoice) => isMeliInvoiceAuthorized(invoice) && !isMeliInvoiceCancelled(invoice));
  return {
    returnInvoice: authorized.find(isCustomerReturnInvoice) ?? null,
    saleInvoice: authorized.find(isSaleInvoice) ?? authorized.find((invoice) => !isCustomerReturnInvoice(invoice)) ?? null,
  };
}

async function saveInvoice(order: MlOrder, endpoint: string, invoice: any) {
  const row = invoiceRow(invoice, order, endpoint);
  const { error } = await getSupabase().from("mercadolivre_invoices").upsert(row, { onConflict: "id" });
  if (error) throw error;
  return row;
}

async function saveLookup(order: MlOrder, status: string, response: MlResponse | null, invoice: any | null, errorBody: any | null) {
  const { error } = await getSupabase()
    .from("mercadolivre_invoice_lookups")
    .upsert(lookupRow(order, status, response?.path ?? null, response?.status ?? null, invoice, errorBody), { onConflict: "order_id" });
  if (error) throw error;
}

async function fetchInvoiceById(order: MlOrder, invoiceId: string, seen: Set<string>) {
  if (seen.has(invoiceId)) return null;
  seen.add(invoiceId);
  const response = await mlGet(`/users/${SELLER_ID}/invoices/${encodeURIComponent(invoiceId)}`);
  if (!response.ok) return null;
  const invoice = invoiceArray(response.body).find((item) => item?.id) ?? response.body;
  if (!invoice?.id) return null;
  await saveInvoice(order, response.path, invoice);
  return invoice;
}

async function syncMeliInvoicesForOrder(order: MlOrder) {
  const attempts: MlResponse[] = [];
  const invoices: any[] = [];
  const seen = new Set<string>();
  const shipmentId = order.shipment_id == null ? "" : String(order.shipment_id);

  for (const path of [
    shipmentId && shipmentId !== "0" ? `/users/${SELLER_ID}/invoices/shipments/${encodeURIComponent(shipmentId)}` : null,
    `/users/${SELLER_ID}/invoices/orders/${encodeURIComponent(String(order.id))}`,
  ].filter(Boolean) as string[]) {
    const response = await mlGet(path);
    attempts.push(response);
    if (!response.ok) continue;

    for (const invoice of invoiceArray(response.body)) {
      if (!invoice?.id) continue;
      const invoiceId = String(invoice.id);
      if (seen.has(invoiceId)) continue;
      seen.add(invoiceId);
      invoices.push(invoice);
      await saveInvoice(order, response.path, invoice);
    }
  }

  const referenceIds = invoices.flatMap((invoice) => {
    const references = invoice?.attributes?.reference_invoices;
    return Array.isArray(references) ? references.map((ref) => text(ref?.id)).filter(Boolean) : [];
  }) as string[];

  for (const id of referenceIds) {
    const referenced = await fetchInvoiceById(order, id, seen);
    if (referenced) invoices.push(referenced);
  }

  const best = pickBestInvoices(invoices);
  const last = attempts[attempts.length - 1] ?? null;
  let lookupStatus = "found";

  if (best.returnInvoice) {
    await saveLookup(order, "found", last, best.returnInvoice, null);
  } else if (best.saleInvoice) {
    await saveLookup(order, "found", last, best.saleInvoice, null);
  } else {
    const notFound = attempts.length > 0 && attempts.every((attempt) => attempt.status === 404);
    lookupStatus = notFound ? "not_found" : "error";
    await saveLookup(order, lookupStatus, last, null, last?.body ?? { message: "invoice_not_found" });
  }

  return { ...best, invoices, lookupStatus, lastAttempt: last };
}

function compactMeliOrderSignal(body: any) {
  if (!body || typeof body !== "object") return null;
  return {
    id: body.id == null ? null : String(body.id),
    status: text(body.status),
    status_detail: text(body.status_detail),
    tags: Array.isArray(body.tags) ? body.tags : [],
    mediations: Array.isArray(body.mediations) ? body.mediations : [],
    cancel_detail: body.cancel_detail
      ? {
          group: text(body.cancel_detail.group),
          code: text(body.cancel_detail.code),
          description: text(body.cancel_detail.description),
          requested_by: text(body.cancel_detail.requested_by),
          date: dateText(body.cancel_detail.date),
        }
      : null,
    shipping: body.shipping
      ? {
          id: body.shipping.id == null ? null : String(body.shipping.id),
          status: text(body.shipping.status),
          substatus: text(body.shipping.substatus),
          logistic_type: text(body.shipping.logistic_type),
          mode: text(body.shipping.mode),
        }
      : null,
    order_request_return: body.order_request?.return ?? null,
    payments: Array.isArray(body.payments)
      ? body.payments.map((payment: any) => ({
          status: text(payment.status),
          status_detail: text(payment.status_detail),
          transaction_amount: num(payment.transaction_amount),
          transaction_amount_refunded: num(payment.transaction_amount_refunded),
          date_approved: dateText(payment.date_approved),
        }))
      : [],
  };
}

function compactMeliShipmentSignal(body: any) {
  if (!body || typeof body !== "object") return null;
  return {
    id: body.id == null ? null : String(body.id),
    status: text(body.status),
    substatus: text(body.substatus),
    logistic_type: text(body.logistic_type),
    mode: text(body.mode),
    date_created: dateText(body.date_created),
    last_updated: dateText(body.last_updated),
    status_history: body.status_history
      ? {
          date_shipped: dateText(body.status_history.date_shipped),
          date_delivered: dateText(body.status_history.date_delivered),
          date_not_delivered: dateText(body.status_history.date_not_delivered),
          date_returned: dateText(body.status_history.date_returned),
          date_cancelled: dateText(body.status_history.date_cancelled),
        }
      : null,
    return_details: body.return_details ?? null,
    return_tracking_number: text(body.return_tracking_number),
  };
}

function compactMeliShipmentHistorySignal(body: any) {
  if (!body || typeof body !== "object") return null;
  const history = Array.isArray(body) ? body : Array.isArray(body.history) ? body.history : Array.isArray(body.status_history) ? body.status_history : [];
  return history.slice(0, 20).map((item: any) => ({
    status: text(item.status),
    substatus: text(item.substatus),
    date: dateText(item.date ?? item.created_at),
  }));
}

function compactMeliClaimsSignal(body: any) {
  if (!body || typeof body !== "object") return null;
  const claims = Array.isArray(body.data) ? body.data : Array.isArray(body.results) ? body.results : Array.isArray(body) ? body : [];
  return {
    total: num(body.paging?.total ?? body.total) ?? claims.length,
    claims: claims.slice(0, 10).map((claim: any) => ({
      id: claim.id == null ? null : String(claim.id),
      type: text(claim.type),
      stage: text(claim.stage),
      status: text(claim.status),
      resource: text(claim.resource),
      reason_id: text(claim.reason_id),
      date_created: dateText(claim.date_created),
      last_updated: dateText(claim.last_updated),
      resolution: claim.resolution
        ? {
            reason: text(claim.resolution.reason),
            benefited: text(claim.resolution.benefited),
            closed_by: text(claim.resolution.closed_by),
            date_created: dateText(claim.resolution.date_created),
          }
        : null,
      players: Array.isArray(claim.players)
        ? claim.players.map((player: any) => ({
            role: text(player.role),
            type: text(player.type),
            available_actions: Array.isArray(player.available_actions) ? player.available_actions : [],
          }))
        : [],
    })),
  };
}

function classifyMeliReturnSignals(order: any | null, shipment: any | null, claims: any | null) {
  const shipmentStatus = normalizeText(shipment?.status ?? order?.shipping?.status);
  const shipmentSubstatus = normalizeText(shipment?.substatus ?? order?.shipping?.substatus);
  const logisticType = normalizeText(shipment?.logistic_type ?? order?.shipping?.logistic_type);
  const hasClaim = Number(claims?.total ?? 0) > 0 || (Array.isArray(order?.mediations) && order.mediations.length > 0);

  if (logisticType === "fulfillment" && shipmentStatus === "not_delivered" && shipmentSubstatus.includes("returning_to_warehouse")) {
    return {
      classification: "returning_to_full_warehouse",
      reason: "Envio Full esta voltando para o warehouse do MELI; aguardar NF de retorno do MELI.",
    };
  }
  if (logisticType === "fulfillment" && shipmentStatus === "not_delivered") {
    return {
      classification: "not_delivered_full_flow",
      reason: "Envio Full nao foi entregue; validar novamente a emissao fiscal do MELI antes de qualquer contingencia.",
    };
  }
  if (shipmentStatus === "delivered" && hasClaim) {
    return {
      classification: "delivered_with_claim_or_mediation",
      reason: "Pedido entregue possui mediacao/claim; manter validacao no MELI ate confirmar destino fiscal do retorno.",
    };
  }
  if (shipmentStatus === "delivered") {
    return {
      classification: "delivered_without_return_signal",
      reason: "Pedido entregue sem sinal local suficiente de retorno para emissao automatica pelo Bling.",
    };
  }
  return {
    classification: "unknown_return_path",
    reason: "Sem indicador confiavel de que o retorno voltou para o seller; manter em validacao.",
  };
}

async function loadMeliReturnSignals(order: MlOrder): Promise<MeliReturnSignals> {
  const apiStatuses: Record<string, number | null> = {};
  let remoteOrder: any | null = null;
  let shipment: any | null = null;
  let shipmentHistory: any | null = null;
  let claims: any | null = null;
  const shipmentId = order.shipment_id == null ? "" : String(order.shipment_id);

  const orderResponse = await mlGet(`/orders/${encodeURIComponent(String(order.id))}`);
  apiStatuses.order = orderResponse.status;
  if (orderResponse.ok) remoteOrder = compactMeliOrderSignal(orderResponse.body);

  if (shipmentId && shipmentId !== "0") {
    const shipmentResponse = await mlGet(`/shipments/${encodeURIComponent(shipmentId)}`);
    apiStatuses.shipment = shipmentResponse.status;
    if (shipmentResponse.ok) shipment = compactMeliShipmentSignal(shipmentResponse.body);

    const historyResponse = await mlGet(`/shipments/${encodeURIComponent(shipmentId)}/history`);
    apiStatuses.shipment_history = historyResponse.status;
    if (historyResponse.ok) shipmentHistory = compactMeliShipmentHistorySignal(historyResponse.body);
  }

  const claimsResponse = await mlGet(`/post-purchase/v1/claims/search?order_id=${encodeURIComponent(String(order.id))}`);
  apiStatuses.claims = claimsResponse.status;
  if (claimsResponse.ok) claims = compactMeliClaimsSignal(claimsResponse.body);

  const fallbackOrder = remoteOrder ?? {
    id: String(order.id),
    status: order.status,
    status_detail: order.status_detail,
    shipping: {
      id: order.shipment_id == null ? null : String(order.shipment_id),
      status: order.shipping_status,
      logistic_type: order.shipping_type,
    },
  };
  const classification = classifyMeliReturnSignals(fallbackOrder, shipment, claims);

  return {
    ...classification,
    order: fallbackOrder,
    shipment,
    shipment_history: shipmentHistory,
    claims,
    api_statuses: apiStatuses,
  };
}

function blingNfeStatusLabel(value: unknown) {
  const labels: Record<number, string> = {
    1: "Pendente",
    2: "Cancelada",
    3: "Aguardando recibo",
    4: "Rejeitada",
    5: "Autorizada",
    6: "Emitida DANFE",
    7: "Registrada",
    8: "Aguardando protocolo",
    9: "Denegada",
    10: "Consulta situacao",
    11: "Bloqueada",
  };
  const n = Number(value);
  return labels[n] ?? (Number.isFinite(n) ? String(n) : null);
}

function isBlingNfeCancelled(nfe: any) {
  return Number(nfe?.situacao) === 2;
}

function isBlingNfeAuthorized(nfe: any) {
  return [5, 6, 7].includes(Number(nfe?.situacao));
}

function isBlingNfeFinalFailure(nfe: any) {
  return [4, 9, 11].includes(Number(nfe?.situacao));
}

function decisionForReturnInvoiceNfe(nfe: any) {
  if (isBlingNfeCancelled(nfe)) return "return_invoice_cancelled";
  if (isBlingNfeAuthorized(nfe)) return "return_invoice_authorized";
  if (isBlingNfeFinalFailure(nfe)) return "return_invoice_emit_error";
  return "return_invoice_created";
}

function returnInvoiceNfeError(nfe: any, sendResponse?: any) {
  if (isBlingNfeCancelled(nfe)) return "NF de devolucao esta cancelada";
  if (!isBlingNfeFinalFailure(nfe)) return null;
  const sefazMessage = sendResponse ? sefazRejectionMessage(sendResponse) : null;
  if (sefazMessage) return sefazMessage;
  return `NF de devolucao retornou status ${blingNfeStatusLabel(nfe?.situacao) ?? nfe?.situacao}`;
}

function invoiceSummaryFromNfe(nfe: any) {
  return {
    id: nfe?.id ? String(nfe.id) : null,
    number: nfe?.numero ? String(nfe.numero) : null,
    series: nfe?.serie ? String(nfe.serie) : null,
    key: nfe?.chaveAcesso ? String(nfe.chaveAcesso) : null,
    status: blingNfeStatusLabel(nfe?.situacao),
    issuedAt: parseBlingDate(nfe?.dataEmissao),
    amount: num(nfe?.valorNota),
  };
}

function isBlingNfeWaitingForSefazResult(nfe: any) {
  return !isBlingNfeAuthorized(nfe) && !isBlingNfeCancelled(nfe) && !isBlingNfeFinalFailure(nfe);
}

async function fetchBlingNfeById(id: string) {
  const detail = await blingRequest<{ data?: any }>(`/nfe/${encodeURIComponent(id)}`);
  return detail?.data ?? null;
}

async function sendBlingNfeToSefaz(id: string) {
  return blingRequest<{ data?: { xml?: string } }>(`/nfe/${encodeURIComponent(id)}/enviar`, { method: "POST" });
}

function extractXmlTexts(xml: string | null | undefined, tag: string) {
  const value = String(xml ?? "");
  return [...value.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((match) => match[1]);
}

function compactNfeSendResponse(response: any) {
  const xml = typeof response?.data?.xml === "string" ? response.data.xml : "";
  const cStat = extractXmlTexts(xml, "cStat");
  const xMotivo = extractXmlTexts(xml, "xMotivo");
  return {
    has_xml: Boolean(xml),
    xml_length: xml.length,
    cStat,
    xMotivo,
    final_cStat: cStat[cStat.length - 1] ?? null,
    final_xMotivo: xMotivo[xMotivo.length - 1] ?? null,
  };
}

function sefazRejectionMessage(sendResponse: any) {
  return compactNfeSendResponse(sendResponse).final_xMotivo;
}

async function waitForBlingNfeSefazResult(id: string) {
  let current = await fetchBlingNfeById(id);
  let attempts = 1;
  while (attempts < BLING_RETURN_SEFAZ_POLL_ATTEMPTS && isBlingNfeWaitingForSefazResult(current)) {
    await sleep(BLING_RETURN_SEFAZ_POLL_GAP_MS);
    current = await fetchBlingNfeById(id);
    attempts += 1;
  }
  return { nfe: current, attempts, settled: !isBlingNfeWaitingForSefazResult(current) };
}

async function launchReturnInvoiceStock(invoiceId: string) {
  const reversePath = `/nfe/${encodeURIComponent(invoiceId)}/estornar-estoque`;
  const launchPath = `/nfe/${encodeURIComponent(invoiceId)}/lancar-estoque/${encodeURIComponent(String(BLING_RETURN_ESTORNOS_DEPOSIT_ID))}`;
  if (!BLING_RETURN_STOCK_LAUNCH_ENABLED) return { status: "disabled", invoice_id: invoiceId, path: launchPath };

  let reversedAuto = false;
  try {
    await blingRequest<any>(reversePath, { method: "POST" });
    reversedAuto = true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/n.?o.+lan.?ad|j.?.+estornad|n.?o.+estoque/i.test(message)) throw error;
  }

  try {
    await blingRequest<any>(launchPath, { method: "POST" });
    return { status: "succeeded", invoice_id: invoiceId, path: launchPath, deposit_id: BLING_RETURN_ESTORNOS_DEPOSIT_ID, deposit_name: BLING_RETURN_ESTORNOS_DEPOSIT_NAME, reversed_auto_launch: reversedAuto };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (normalizeText(message).includes("estoque") && normalizeText(message).includes("lanc")) {
      return { status: "already_launched", message, reversed_auto_launch: reversedAuto };
    }
    throw error;
  }
}

function compactForBling(value: any): any {
  if (Array.isArray(value)) {
    return value
      .map((item) => compactForBling(item))
      .filter((item) => {
        if (item === null || item === undefined || item === "") return false;
        if (Array.isArray(item)) return item.length > 0;
        if (typeof item === "object") return Object.keys(item).length > 0;
        return true;
      });
  }
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value)) {
      const clean = compactForBling(item);
      if (clean === null || clean === undefined || clean === "") continue;
      if (Array.isArray(clean) && clean.length === 0) continue;
      if (clean && typeof clean === "object" && !Array.isArray(clean) && Object.keys(clean).length === 0) continue;
      out[key] = clean;
    }
    return out;
  }
  return value;
}

function formatBlingDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  const hour = pick("hour") === "24" ? "00" : pick("hour");
  return `${pick("year")}-${pick("month")}-${pick("day")} ${hour}:${pick("minute")}:${pick("second")}`;
}

function meliDocument(invoice: any) {
  return onlyDigits(invoice?.recipient?.identifications?.cnpj ?? invoice?.recipient?.identifications?.cpf);
}

function buildBlingContactFromMeliRecipient(invoice: any) {
  const recipient = invoice?.recipient ?? {};
  const address = recipient.address ?? {};
  const document = meliDocument(invoice);
  return compactForBling({
    nome: recipient.name,
    tipoPessoa: document.length === 14 ? "J" : "F",
    numeroDocumento: document,
    ie: recipient.identifications?.ie,
    contribuinte: recipient.identifications?.ie ? 1 : 9,
    telefone: recipient.phone?.number,
    endereco: {
      endereco: address.street_name,
      numero: address.street_number,
      complemento: address.complement,
      bairro: address.neighborhood,
      cep: onlyDigits(address.zip_code) || address.zip_code,
      municipio: address.city,
      uf: address.state,
    },
  });
}

function documentRefDateAamm(value: unknown) {
  const issuedAt = dateText(value);
  if (!issuedAt) return null;
  const date = new Date(issuedAt);
  return `${String(date.getFullYear()).slice(-2)}${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function originalInvoiceReference(invoice: any) {
  const attributes = invoice?.attributes ?? {};
  return compactForBling({
    modelo: "55",
    data: documentRefDateAamm(attributes.authorization_date ?? invoice?.issued_date),
    numero: invoice?.invoice_number ? String(invoice.invoice_number) : null,
    serie: invoice?.invoice_series ? String(invoice.invoice_series) : null,
    chaveAcesso: attributes.invoice_key,
  });
}

function meliItemUnitValue(item: any) {
  const quantity = num(item?.quantity) ?? 1;
  const total = meliItemLineTotal(item);
  return total !== null && quantity > 0 ? Math.round((total / quantity) * 100) / 100 : null;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function meliItemDiscountAmount(item: any) {
  const discount = item?.discount_amount;
  if (discount === null || discount === undefined) return 0;
  if (typeof discount === "number" || typeof discount === "string") return num(discount) ?? 0;
  if (typeof discount !== "object") return 0;
  return ["unconditional", "conditional", "amount", "value"].reduce((sum, key) => sum + (num(discount[key]) ?? 0), 0);
}

function meliItemGrossTotal(item: any) {
  const quantity = num(item?.quantity) ?? 1;
  const unit = num(item?.unit_amount) ?? num(item?.price);
  return num(item?.total_amount) ?? num(item?.gross_product_value) ?? (unit !== null ? unit * quantity : null);
}

function meliItemLineTotal(item: any) {
  const gross = meliItemGrossTotal(item);
  if (gross === null) return null;
  const otherAmount = num(item?.other_amount) ?? 0;
  return roundMoney(Math.max(0, gross - meliItemDiscountAmount(item) + otherAmount));
}

function buildBlingItemsFromMeli(invoice: any) {
  const items = Array.isArray(invoice?.items) ? invoice.items : [];
  const lineTotals = items.map((item: any) => meliItemLineTotal(item));
  const baseTotal = roundMoney(lineTotals.reduce((sum: number, value: number | null) => sum + (value ?? 0), 0));
  const targetTotal = num(invoice?.amount ?? invoice?.total_amount);
  const shouldScaleToInvoiceTotal = targetTotal !== null && baseTotal > 0 && Math.abs(baseTotal - targetTotal) >= 0.01;
  let accumulated = 0;

  return items.map((item: any, index: number) => {
    const fiscal = item.fiscal_data ?? {};
    const attrs = item.attributes ?? {};
    const quantity = num(item.quantity) ?? 1;
    const baseLineTotal = lineTotals[index];
    let unitValue = meliItemUnitValue(item);

    if (shouldScaleToInvoiceTotal && baseLineTotal !== null && quantity > 0) {
      const isLast = index === items.length - 1;
      const lineTotal = isLast
        ? roundMoney(Number(targetTotal) - accumulated)
        : roundMoney((baseLineTotal / baseTotal) * Number(targetTotal));
      accumulated = roundMoney(accumulated + lineTotal);
      unitValue = roundMoney(lineTotal / quantity);
    }

    return compactForBling({
      codigo: attrs.sku ?? item.external_product_id ?? item.id,
      descricao: item.product_name,
      unidade: fiscal.attributes?.measurement_unit ?? "UN",
      quantidade: quantity,
      valor: unitValue,
      tipo: "P",
      classificacaoFiscal: fiscal.attributes?.ncm,
      cest: fiscal.attributes?.cest,
      origem: fiscal.attributes?.origin_detail,
    });
  });
}

function blingPayloadItemsTotal(payload: any) {
  const items = Array.isArray(payload?.itens) ? payload.itens : [];
  return roundMoney(items.reduce((sum: number, item: any) => sum + (num(item?.quantidade) ?? 0) * (num(item?.valor) ?? 0), 0));
}

let returnNatureCache: { expiresAt: number; rows: any[] } | null = null;

async function loadBlingReturnNatureRows() {
  if (returnNatureCache && returnNatureCache.expiresAt > Date.now()) return returnNatureCache.rows;
  const response = await blingRequest<{ data?: any[] }>("/naturezas-operacoes?pagina=1&limite=100&situacao=1");
  const rows = response.data ?? [];
  returnNatureCache = { expiresAt: Date.now() + 10 * 60 * 1000, rows };
  return rows;
}

async function resolveReturnNatureOperationId(invoice: any) {
  const document = meliDocument(invoice);
  const envByDoc = document.length === 14 ? BLING_RETURN_NATURE_OPERATION_ID_PJ : BLING_RETURN_NATURE_OPERATION_ID_PF;
  if (envByDoc) return { id: envByDoc, source: "env_doc_type" };
  if (BLING_RETURN_NATURE_OPERATION_ID) return { id: BLING_RETURN_NATURE_OPERATION_ID, source: "env_default" };

  const rows = await loadBlingReturnNatureRows();
  const isCompany = document.length === 14;
  const matching =
    rows.find((row) => {
      const description = normalizeText(row?.descricao);
      if (!description.includes("devol")) return false;
      if (isCompany) return description.includes("pj");
      return description.includes("nao contribuinte") || Number(row?.padrao) === 8;
    }) ??
    rows.find((row) => Number(row?.padrao) === 8) ??
    rows.find((row) => normalizeText(row?.descricao).includes("devol"));

  return { id: matching?.id ? String(matching.id) : null, source: matching ? "bling_default" : "missing" };
}

function buildReturnObservation(orderId: string, invoice: any) {
  return [
    `NF de entrada/devolucao referente ao pedido Mercado Livre Full ${orderId}.`,
    `NF original emitida pelo Mercado Livre: ${invoice?.invoice_number ?? invoice?.id}.`,
    "Documento fiscal preparado automaticamente pelo SG Hub.",
  ].join(" ");
}

async function buildReturnInvoicePayload(orderId: string, invoice: any) {
  if (!isMeliInvoiceAuthorized(invoice)) throw new Error("NF original do Mercado Livre nao esta autorizada");
  const items = buildBlingItemsFromMeli(invoice);
  if (items.length === 0) throw new Error("NF Meli sem itens para emitir devolucao");
  const nature = await resolveReturnNatureOperationId(invoice);
  if (!nature.id) throw new Error("Natureza de operacao de devolucao nao configurada no Bling");

  const payload = compactForBling({
    tipo: 0,
    finalidade: 4,
    serie: BLING_RETURN_SERIES || invoice?.invoice_series,
    dataOperacao: formatBlingDateTime(),
    contato: buildBlingContactFromMeliRecipient(invoice),
    naturezaOperacao: { id: Number(nature.id) },
    observacoes: buildReturnObservation(orderId, invoice),
    documentosReferenciados: [originalInvoiceReference(invoice)],
    itens: items,
    transporte: { fretePorConta: 9 },
  });

  return { payload, nature };
}

async function loadQueue(body: Body) {
  const limit = Math.min(Math.max(Number(body.limit ?? 25), 1), 100);
  let query = getSupabase()
    .from("fiscal_meli_full_return_queue")
    .select("case_key,marketplace_order_id,event_at,amount,decision_status,return_invoice_id,return_invoice_key,worker_priority")
    .order("worker_priority", { ascending: true })
    .order("event_at", { ascending: true })
    .limit(limit);
  if (body.case_key) query = query.eq("case_key", body.case_key);
  if (body.from) query = query.gte("event_at", `${body.from}T00:00:00-03:00`);
  if (body.to) query = query.lte("event_at", `${body.to}T23:59:59-03:00`);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as QueueRow[];
}

async function loadMlOrder(orderId: string) {
  const { data, error } = await getSupabase()
    .from("mercadolivre_orders")
    .select("id,shipment_id,shipping_type,shipping_status,status,status_detail")
    .eq("id", orderId)
    .single();
  if (error) throw error;
  return data as MlOrder;
}

async function ensureAuditRow(row: QueueRow) {
  const { data } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .select("case_key,return_invoice_id,return_invoice_key,return_invoice_status,bling_lookup_payload")
    .eq("case_key", row.case_key)
    .maybeSingle();
  if (data) return data;
  const { data: inserted, error } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .insert({
      case_key: row.case_key,
      marketplace: "ml",
      marketplace_order_id: row.marketplace_order_id,
      decision_status: "needs_return_invoice",
      bling_lookup_status: "checked",
      automation_enabled: true,
    })
    .select("case_key,return_invoice_id,return_invoice_key,return_invoice_status,bling_lookup_payload")
    .single();
  if (error) throw error;
  return inserted;
}

function mergeAuditPayload(audit: any, patch: Record<string, any>) {
  const current = audit?.bling_lookup_payload && typeof audit.bling_lookup_payload === "object" ? audit.bling_lookup_payload : {};
  return { ...current, ...patch };
}

async function saveAudit(row: QueueRow, patch: Record<string, any>) {
  const { data, error } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("case_key", row.case_key)
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

async function insertActionLog(row: QueueRow, status: string, payload: any) {
  const { error } = await getSupabase().from("fiscal_action_logs").insert({
    case_key: row.case_key,
    marketplace: "ml",
    marketplace_order_id: row.marketplace_order_id,
    action: "create_return_nfe",
    status,
    request_payload: payload.request_payload ?? null,
    response_payload: payload.response_payload ?? null,
    error_message: payload.error_message ?? null,
    idempotency_key: payload.idempotency_key,
    created_by: "sg-sync:fiscal-meli-full-returns",
  });
  if (error && !String(error.message).includes("duplicate key")) throw error;
}

async function markMeliReturnFound(row: QueueRow, audit: any, saleInvoice: any | null, returnInvoice: any) {
  const payload = mergeAuditPayload(audit, {
    meli_full_return_worker_checked_at: new Date().toISOString(),
    meli_full_return_source: "mercadolivre_api",
    meli_full_sale_invoice_id: saleInvoice?.id ?? null,
    meli_full_return_invoice_id: returnInvoice.id,
  });
  await saveAudit(row, {
    decision_status: "return_invoice_authorized",
    bling_lookup_status: "checked",
    needs_manual_review: false,
    original_invoice_id: saleInvoice?.id ? String(saleInvoice.id) : null,
    original_invoice_number: saleInvoice?.invoice_number ? String(saleInvoice.invoice_number) : null,
    original_invoice_key: saleInvoice?.attributes?.invoice_key ?? null,
    original_invoice_status: saleInvoice?.attributes?.status_description ?? saleInvoice?.status ?? null,
    original_invoice_issued_at: dateText(saleInvoice?.attributes?.authorization_date ?? saleInvoice?.issued_date),
    original_invoice_amount: num(saleInvoice?.amount ?? saleInvoice?.total_amount),
    original_invoice_raw: saleInvoice ?? null,
    return_invoice_id: String(returnInvoice.id),
    return_invoice_number: returnInvoice?.invoice_number ? String(returnInvoice.invoice_number) : null,
    return_invoice_key: returnInvoice?.attributes?.invoice_key ?? null,
    return_invoice_status: returnInvoice?.attributes?.status_description ?? returnInvoice?.status ?? null,
    return_invoice_issued_at: dateText(returnInvoice?.attributes?.authorization_date ?? returnInvoice?.issued_date),
    return_invoice_amount: num(returnInvoice?.amount ?? returnInvoice?.total_amount),
    return_invoice_raw: returnInvoice,
    last_checked_at: new Date().toISOString(),
    last_emit_error: null,
    bling_lookup_payload: payload,
  });
  await insertActionLog(row, "succeeded", {
    idempotency_key: `${row.case_key}:meli-full-return-found:${returnInvoice.id}`,
    response_payload: { source: "mercadolivre_api", return_invoice_id: returnInvoice.id, return_invoice_number: returnInvoice.invoice_number },
  });
}

async function deferMissingMeliReturn(row: QueueRow, audit: any, saleInvoice: any, dryRun: boolean, signals: MeliReturnSignals) {
  const nowIso = new Date().toISOString();
  const responsePayload = {
    dry_run: dryRun,
    source: "mercadolivre_api_validator",
    deferred: true,
    reason: "NF de retorno ainda nao localizada no MELI; emissao Bling desabilitada por padrao para ML Full.",
    meli_original_invoice_id: saleInvoice.id,
    meli_return_invoice_found: false,
    emit_missing_return_enabled: false,
    return_signal: {
      classification: signals.classification,
      reason: signals.reason,
    },
  };

  if (!dryRun) {
    await saveAudit(row, {
      decision_status: "meli_full_sale_invoice_authorized",
      bling_lookup_status: "checked",
      needs_manual_review: false,
      original_invoice_id: String(saleInvoice.id),
      original_invoice_number: saleInvoice?.invoice_number ? String(saleInvoice.invoice_number) : null,
      original_invoice_key: saleInvoice?.attributes?.invoice_key ?? null,
      original_invoice_status: saleInvoice?.attributes?.status_description ?? saleInvoice?.status ?? null,
      original_invoice_issued_at: dateText(saleInvoice?.attributes?.authorization_date ?? saleInvoice?.issued_date),
      original_invoice_amount: num(saleInvoice?.amount ?? saleInvoice?.total_amount),
      original_invoice_raw: saleInvoice,
      original_invoice_can_cancel: false,
      last_checked_at: nowIso,
      last_emit_error: null,
      bling_lookup_payload: mergeAuditPayload(audit, {
        meli_full_return_worker_checked_at: nowIso,
        meli_full_return_source: "mercadolivre_api_validator",
        meli_full_sale_invoice_id: saleInvoice.id,
        meli_full_return_invoice_found: false,
        meli_full_emit_missing_return_enabled: false,
        meli_full_return_validation_status: "deferred_waiting_meli_return_invoice",
        meli_full_return_signal: {
          classification: signals.classification,
          reason: signals.reason,
        },
        meli_full_return_signals: signals,
      }),
    });
  }

  await insertActionLog(row, dryRun ? "dry_run" : "deferred", {
    idempotency_key: `${row.case_key}:meli-full-return-deferred:${Date.now()}`,
    response_payload: responsePayload,
  });

  return dryRun ? "dry_run" : "meli_return_not_found_deferred";
}

async function emitBlingReturn(row: QueueRow, audit: any, saleInvoice: any, dryRun: boolean) {
  const { payload, nature } = await buildReturnInvoicePayload(row.marketplace_order_id, saleInvoice);
  const requestPayload = {
    case_key: row.case_key,
    marketplace_order_id: row.marketplace_order_id,
    source: "fiscal_meli_full_return_worker",
    meli_original_invoice_id: saleInvoice.id,
    dry_run: dryRun,
    return_nfe_enabled: RETURN_NFE_CREATE_ENABLED,
    send_to_sefaz_enabled: RETURN_NFE_SEND_TO_SEFAZ_ENABLED,
    stock_destination: "Estornos",
    bling_deposit_id: BLING_RETURN_ESTORNOS_DEPOSIT_ID,
  };
  const nowIso = new Date().toISOString();

  if (dryRun || !RETURN_NFE_CREATE_ENABLED) {
    await insertActionLog(row, "dry_run", {
      idempotency_key: `${row.case_key}:meli-full-return-dry-run:${Date.now()}`,
      request_payload: requestPayload,
      response_payload: {
        dry_run: true,
        emission_enabled: RETURN_NFE_CREATE_ENABLED,
        would_call: "POST /nfe",
        items_count: payload.itens?.length ?? 0,
        original_invoice_amount: num(saleInvoice?.amount ?? saleInvoice?.total_amount),
        payload_items_total: blingPayloadItemsTotal(payload),
        nature,
        meli_original_invoice_id: saleInvoice.id,
      },
    });
    return "dry_run";
  }

  await saveAudit(row, {
    decision_status: "return_invoice_emitting",
    bling_lookup_status: "checked",
    needs_manual_review: false,
    original_invoice_id: String(saleInvoice.id),
    original_invoice_number: saleInvoice?.invoice_number ? String(saleInvoice.invoice_number) : null,
    original_invoice_key: saleInvoice?.attributes?.invoice_key ?? null,
    original_invoice_status: saleInvoice?.attributes?.status_description ?? saleInvoice?.status ?? null,
    original_invoice_issued_at: dateText(saleInvoice?.attributes?.authorization_date ?? saleInvoice?.issued_date),
    original_invoice_amount: num(saleInvoice?.amount ?? saleInvoice?.total_amount),
    original_invoice_raw: saleInvoice,
    original_invoice_can_cancel: false,
    last_checked_at: nowIso,
    last_emit_attempt_at: nowIso,
    last_emit_error: null,
    emission_attempts: 1,
    return_nature_operation_id: nature.id,
    bling_lookup_payload: mergeAuditPayload(audit, {
      meli_full_return_worker_checked_at: nowIso,
      meli_full_return_source: "bling_emission_after_meli_lookup",
      return_invoice_payload: payload,
      return_nature_operation_id: nature.id,
      return_nature_operation_source: nature.source,
    }),
  });

  try {
    const created = await blingRequest<{ data?: any }>("/nfe", { method: "POST", body: payload });
    const createdId = created?.data?.id ? String(created.data.id) : null;
    if (!createdId) throw new Error("Bling nao retornou o ID da NF de devolucao criada");

    let currentNfe = await fetchBlingNfeById(createdId);
    let sendResponse: { data?: { xml?: string } } | null = null;
    let sefazSent = false;
    let sefazPolling: { attempts: number; settled: boolean } | null = null;
    let stockLaunch: any = null;

    if (RETURN_NFE_SEND_TO_SEFAZ_ENABLED) {
      sendResponse = await sendBlingNfeToSefaz(createdId);
      sefazSent = true;
      const polling = await waitForBlingNfeSefazResult(createdId);
      currentNfe = polling.nfe;
      sefazPolling = { attempts: polling.attempts, settled: polling.settled };
    }

    const summary = invoiceSummaryFromNfe(currentNfe);
    const decisionStatus = decisionForReturnInvoiceNfe(currentNfe);
    const errorMessage = returnInvoiceNfeError(currentNfe, sendResponse);
    if (!isBlingNfeCancelled(currentNfe) && !isBlingNfeFinalFailure(currentNfe)) {
      stockLaunch = await launchReturnInvoiceStock(createdId);
    }

    const saved = await saveAudit(row, {
      decision_status: decisionStatus,
      needs_manual_review: decisionStatus === "return_invoice_emit_error",
      return_invoice_id: summary.id ?? createdId,
      return_invoice_number: summary.number ?? created?.data?.numero ?? null,
      return_invoice_series: summary.series ?? created?.data?.serie ?? null,
      return_invoice_key: summary.key,
      return_invoice_status: summary.status,
      return_invoice_issued_at: summary.issuedAt,
      return_invoice_amount: summary.amount,
      return_invoice_raw: currentNfe ?? created?.data ?? null,
      last_emit_error: errorMessage,
      bling_lookup_payload: mergeAuditPayload(audit, {
        meli_full_return_worker_checked_at: nowIso,
        meli_full_return_source: "bling_emission_after_meli_lookup",
        return_invoice_create_response: created,
        return_invoice_created_at: new Date().toISOString(),
        return_invoice_send_response: sendResponse ? compactNfeSendResponse(sendResponse) : null,
        sefaz_sent: sefazSent,
        return_invoice_sefaz_polling: sefazPolling,
        return_stock_launch: stockLaunch,
        bling_deposit_id: BLING_RETURN_ESTORNOS_DEPOSIT_ID,
      }),
    });

    const requestStatus = decisionStatus === "return_invoice_emit_error" ? "failed" : "succeeded";
    await insertActionLog(row, requestStatus, {
      idempotency_key: `${row.case_key}:meli-full-create-return:${createdId}`,
      request_payload: requestPayload,
      response_payload: {
        decision_status: saved.decision_status,
        return_invoice_id: saved.return_invoice_id,
        return_invoice_number: saved.return_invoice_number,
        sefaz_sent: sefazSent,
        sefaz_polling: sefazPolling,
        stock_launch: stockLaunch,
      },
      error_message: errorMessage,
    });
    return requestStatus;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await saveAudit(row, {
      decision_status: "return_invoice_emit_error",
      needs_manual_review: true,
      last_emit_attempt_at: new Date().toISOString(),
      last_emit_error: message,
    });
    await insertActionLog(row, "failed", {
      idempotency_key: `${row.case_key}:meli-full-create-return-failed:${Date.now()}`,
      request_payload: requestPayload,
      error_message: message,
    });
    throw error;
  }
}

async function processRow(row: QueueRow, dryRun: boolean, emitMissingReturn: boolean) {
  const audit = await ensureAuditRow(row);
  if (audit?.return_invoice_id || audit?.return_invoice_key) return "already_has_bling_return";

  const order = await loadMlOrder(row.marketplace_order_id);
  const { saleInvoice, returnInvoice, lookupStatus, lastAttempt } = await syncMeliInvoicesForOrder(order);

  if (returnInvoice) {
    await markMeliReturnFound(row, audit, saleInvoice, returnInvoice);
    return "meli_return_found";
  }

  if (!saleInvoice) {
    const errorMessage = "NF original do Mercado Livre Full nao localizada pela API fiscal do MELI";
    if (!dryRun) {
      const noOriginal = lookupStatus === "not_found";
      await saveAudit(row, {
        decision_status: noOriginal ? "no_original_invoice_do_not_emit" : "meli_full_invoice_lookup_error",
        bling_lookup_status: "checked",
        needs_manual_review: !noOriginal,
        last_checked_at: new Date().toISOString(),
        last_emit_error: noOriginal ? null : errorMessage,
        bling_lookup_payload: mergeAuditPayload(audit, {
          meli_full_return_worker_checked_at: new Date().toISOString(),
          meli_full_return_source: "mercadolivre_api",
          meli_full_sale_invoice_lookup_status: lookupStatus,
          meli_full_sale_invoice_lookup_http_status: lastAttempt?.status ?? null,
          meli_full_sale_invoice_not_found: noOriginal,
        }),
      });
    }
    await insertActionLog(row, dryRun ? "dry_run" : lookupStatus === "not_found" ? "succeeded" : "failed", {
      idempotency_key: `${row.case_key}:meli-full-sale-not-found:${Date.now()}`,
      response_payload: {
        dry_run: dryRun,
        skipped: !dryRun && lookupStatus === "not_found",
        lookup_status: lookupStatus,
        lookup_http_status: lastAttempt?.status ?? null,
        reason: errorMessage,
      },
      error_message: dryRun || lookupStatus === "not_found" ? null : errorMessage,
    });
    return "meli_sale_not_found";
  }

  const signals = await loadMeliReturnSignals(order);
  if (!emitMissingReturn) {
    return deferMissingMeliReturn(row, audit, saleInvoice, dryRun, signals);
  }

  return emitBlingReturn(row, audit, saleInvoice, dryRun);
}

function parseCliArgs(argv: string[]) {
  const body: Record<string, any> = {};
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq > 0) {
      const key = arg.slice(2, eq).replace(/-/g, "_");
      const val = arg.slice(eq + 1);
      if (val === "true") body[key] = true;
      else if (val === "false") body[key] = false;
      else if (!Number.isNaN(Number(val))) body[key] = Number(val);
      else body[key] = val;
    } else {
      body[arg.slice(2).replace(/-/g, "_")] = true;
    }
  }
  return body;
}

export async function run(body: Body = {}): Promise<void> {
  const health = createSyncHealth("fiscal-meli-full-returns");
  const dryRun = boolValue(body.dry_run, false);
  const emitMissingReturn = boolValue(body.emit_missing_return, ML_FULL_EMIT_MISSING_RETURN_ENABLED);
  mlTokens = await loadTokens();
  if (!mlTokens) throw new Error("ML tokens not found");

  try {
    const rows = await loadQueue(body);
    health.expected = rows.length;
    const counts: Record<string, number> = {};
    console.log(`Fiscal ML Full returns: ${rows.length} caso(s), dryRun=${dryRun}, emitMissingReturn=${emitMissingReturn}`);

    for (const row of rows) {
      try {
        const status = await processRow(row, dryRun, emitMissingReturn);
        counts[status] = (counts[status] ?? 0) + 1;
        health.synced += 1;
        console.log(`  OK ${row.case_key} -> ${status}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        health.failed += 1;
        health.errors.push(`${row.case_key}: ${message}`);
        console.error(`  ERRO ${row.case_key}: ${message}`);
      }
    }

    health.metadata = { ...body, dry_run: dryRun, emit_missing_return: emitMissingReturn, counts };
    await logSyncHealth(health);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    health.errors.push(message);
    await logSyncHealth(health);
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(parseCliArgs(process.argv.slice(2))).catch((error) => {
    console.error("[fiscal-meli-full-returns] erro fatal", error);
    process.exit(1);
  });
}
