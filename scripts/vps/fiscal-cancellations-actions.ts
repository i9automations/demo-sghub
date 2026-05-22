import { getSupabase } from "../shared/supabase.js";
import { createSyncHealth, logSyncHealth } from "../shared/sync-health.js";
import { run as runFiscalCancellationsAudit } from "./fiscal-cancellations-audit.js";

const BLING_API_BASE_URL = (process.env.BLING_API_BASE_URL || "https://api.bling.com.br/Api/v3").replace(/\/$/, "");
const BLING_AUTH_BASE_URL = (process.env.BLING_AUTH_BASE_URL || "https://www.bling.com.br/Api/v3").replace(/\/$/, "");
const BLING_CLIENT_ID = process.env.BLING_CLIENT_ID || "";
const BLING_CLIENT_SECRET = process.env.BLING_CLIENT_SECRET || "";
const BLING_BASIC_AUTH = process.env.BLING_BASIC_AUTH || "";
const BLING_CANCEL_NFE_ENABLED = process.env.BLING_CANCEL_NFE_ENABLED === "true";
const BLING_CANCEL_NFE_TRANSPORT = (process.env.BLING_CANCEL_NFE_TRANSPORT || "api").toLowerCase();
const BLING_CANCEL_NFE_PATH_TEMPLATE = process.env.BLING_CANCEL_NFE_PATH_TEMPLATE || "/nfe/{id}/cancelar";
const BLING_CANCEL_NFE_METHOD = (process.env.BLING_CANCEL_NFE_METHOD || "PATCH").toUpperCase();
const BLING_WEB_BASE_URL = (process.env.BLING_WEB_BASE_URL || "https://www.bling.com.br").replace(/\/$/, "");
const BLING_WEB_COOKIE = process.env.BLING_WEB_COOKIE || "";
const BLING_RETURN_NFE_ENABLED = process.env.BLING_RETURN_NFE_ENABLED === "true";
const BLING_RETURN_SEND_TO_SEFAZ_ENABLED = process.env.BLING_RETURN_SEND_TO_SEFAZ_ENABLED === "true";
const FISCAL_RETURN_NFE_EMISSION_ENABLED = process.env.FISCAL_RETURN_NFE_EMISSION_ENABLED === "true";
const RETURN_NFE_CREATE_ENABLED = FISCAL_RETURN_NFE_EMISSION_ENABLED && BLING_RETURN_NFE_ENABLED;
const RETURN_NFE_SEND_TO_SEFAZ_ENABLED = FISCAL_RETURN_NFE_EMISSION_ENABLED && BLING_RETURN_SEND_TO_SEFAZ_ENABLED;
const BLING_RETURN_NATURE_OPERATION_ID = process.env.BLING_RETURN_NATURE_OPERATION_ID || "";
const BLING_RETURN_NATURE_OPERATION_ID_PF = process.env.BLING_RETURN_NATURE_OPERATION_ID_PF || "";
const BLING_RETURN_NATURE_OPERATION_ID_PJ = process.env.BLING_RETURN_NATURE_OPERATION_ID_PJ || "";
const BLING_RETURN_SERIES = process.env.BLING_RETURN_SERIES || "";
const BLING_RETURN_SEFAZ_POLL_ATTEMPTS = positiveInt(process.env.BLING_RETURN_SEFAZ_POLL_ATTEMPTS, 10);
const BLING_RETURN_SEFAZ_POLL_GAP_MS = positiveInt(process.env.BLING_RETURN_SEFAZ_POLL_GAP_MS, 3000);
const BLING_RETURN_STOCK_LAUNCH_ENABLED = process.env.BLING_RETURN_STOCK_LAUNCH_ENABLED !== "false";
const BLING_RETURN_NICHOS_DEPOSIT_ID = positiveInt(process.env.BLING_RETURN_NICHOS_DEPOSIT_ID, 9211640704);
const BLING_RETURN_NICHOS_DEPOSIT_NAME = process.env.BLING_RETURN_NICHOS_DEPOSIT_NAME || "NICHOS";
const BLING_RETURN_ESTORNOS_DEPOSIT_ID = positiveInt(process.env.BLING_RETURN_ESTORNOS_DEPOSIT_ID, 14886811790);
const BLING_RETURN_ESTORNOS_DEPOSIT_NAME = process.env.BLING_RETURN_ESTORNOS_DEPOSIT_NAME || "Estornos";
const ACCESS_TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_REFRESH_TOKEN_TTL_MS = 29 * 24 * 60 * 60 * 1000;
const BLING_REQUEST_GAP_MS = Math.max(1000, positiveInt(process.env.BLING_REQUEST_GAP_MS, 1200));
const BLING_RATE_LIMIT_MAX_RETRIES = positiveInt(process.env.BLING_RATE_LIMIT_MAX_RETRIES, 8);
const BLING_RATE_LIMIT_RETRY_BASE_MS = positiveInt(process.env.BLING_RATE_LIMIT_RETRY_BASE_MS, 3000);
const FISCAL_RETURN_LOOKUP_RETRY_MINUTES = positiveInt(process.env.FISCAL_RETURN_LOOKUP_RETRY_MINUTES, 5);
const FISCAL_ACTION_PROCESSING_STALE_MINUTES = positiveInt(process.env.FISCAL_ACTION_PROCESSING_STALE_MINUTES, 120);

let nextBlingRequestAt = 0;

type ActionBody = {
  limit?: number;
  request_id?: string;
  dry_run?: boolean;
};

type BlingTokenRow = {
  access_token?: string | null;
  refresh_token: string;
  access_token_expires_at?: string | null;
};

type FiscalActionRequest = {
  id: string;
  case_key: string;
  marketplace: string;
  marketplace_order_id: string;
  action: string;
  status: string;
  justification?: string | null;
  request_payload?: any;
};

type FiscalAudit = {
  case_key: string;
  marketplace: string;
  marketplace_order_id: string;
  decision_status: string;
  return_invoice_id?: string | null;
  return_invoice_number?: string | null;
  return_invoice_series?: string | null;
  return_invoice_key?: string | null;
  return_invoice_status?: string | null;
  return_invoice_amount?: number | null;
  return_nature_operation_id?: string | null;
  return_observation?: string | null;
  emission_attempts?: number | null;
  last_emit_error?: string | null;
  bling_lookup_payload?: any;
  original_invoice_id?: string | null;
  original_invoice_number?: string | null;
  original_invoice_series?: string | null;
  original_invoice_key?: string | null;
  original_invoice_status?: string | null;
  original_invoice_amount?: number | null;
  original_invoice_can_cancel?: boolean | null;
  original_invoice_raw?: any;
  return_invoice_raw?: any;
};

type FiscalCandidate = {
  case_key: string;
  marketplace: string;
  marketplace_order_id: string;
  case_type?: string | null;
  return_status?: string | null;
  return_type?: string | null;
  event_at?: string | null;
  paid_at?: string | null;
  amount?: number | null;
  customer_name?: string | null;
  marketplace_status?: string | null;
  marketplace_substatus?: string | null;
  return_reason?: string | null;
  within_24h_from_payment?: boolean | null;
  marketplace_context?: any;
};

type TikTokReturnItem = {
  order_id: string;
  return_id?: string | null;
  order_line_item_id?: string | null;
  line_item_id?: string | null;
  sku_id?: string | null;
  seller_sku?: string | null;
  product_id?: string | null;
  product_name?: string | null;
  sku_name?: string | null;
  quantity?: number | null;
  raw_json?: any;
};

function positiveInt(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitBlingTurn() {
  const waitMs = Math.max(0, nextBlingRequestAt - Date.now());
  if (waitMs > 0) await sleep(waitMs);
  nextBlingRequestAt = Date.now() + BLING_REQUEST_GAP_MS;
}

function basicAuthHeader() {
  if (BLING_BASIC_AUTH) return `Basic ${BLING_BASIC_AUTH}`;
  if (BLING_CLIENT_ID && BLING_CLIENT_SECRET) {
    return `Basic ${Buffer.from(`${BLING_CLIENT_ID}:${BLING_CLIENT_SECRET}`, "utf8").toString("base64")}`;
  }
  throw new Error("Missing BLING_BASIC_AUTH or BLING_CLIENT_ID/BLING_CLIENT_SECRET");
}

function compactErrorBody(data: any, fallback: string) {
  if (!data) return fallback;
  if (typeof data === "string") {
    return data.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || fallback;
  }
  return String(data?.message ?? data?.error?.message ?? data?.error?.description ?? data?.error ?? fallback);
}

function parseResponseBody(text: string) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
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
  return data as BlingTokenRow;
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
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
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

    const text = await response.text();
    const data = parseResponseBody(text);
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

function cancelPath(invoiceId: string) {
  return BLING_CANCEL_NFE_PATH_TEMPLATE.replace("{id}", encodeURIComponent(invoiceId));
}

function xajaxBody(functionName: string, args: Array<string | number | boolean>) {
  const body = new URLSearchParams();
  body.set("xajax", functionName);
  body.set("xajaxr", String(Date.now()));
  for (const arg of args) body.append("xajaxargs[]", String(arg));
  return body;
}

function readSingleQuotedJsString(source: string, quoteIndex: number) {
  if (source[quoteIndex] !== "'") throw new Error("Resposta Bling sem string JS esperada");
  let value = "";
  for (let index = quoteIndex + 1; index < source.length; index += 1) {
    const char = source[index];
    if (char === "'") return { value, endIndex: index + 1 };
    if (char !== "\\") {
      value += char;
      continue;
    }

    index += 1;
    const escaped = source[index];
    if (escaped === "n") value += "\n";
    else if (escaped === "r") value += "\r";
    else if (escaped === "t") value += "\t";
    else if (escaped === "u" && index + 4 < source.length) {
      const hex = source.slice(index + 1, index + 5);
      value += String.fromCharCode(parseInt(hex, 16));
      index += 4;
    } else {
      value += escaped ?? "";
    }
  }
  throw new Error("Resposta Bling com string JS incompleta");
}

function extractSignedCancelEnvelope(responseText: string, invoiceId: string) {
  const marker = `callbackJaAssinadoCancelamento(${invoiceId},`;
  const start = responseText.indexOf(marker);
  if (start < 0) {
    const compact = compactErrorBody(responseText, "Resposta do envelope nao contem callback de cancelamento");
    throw new Error(`Envelope de cancelamento nao encontrado: ${compact.slice(0, 300)}`);
  }

  let quoteIndex = start + marker.length;
  while (quoteIndex < responseText.length && /\s/.test(responseText[quoteIndex])) quoteIndex += 1;
  const parsed = readSingleQuotedJsString(responseText, quoteIndex);
  if (!parsed.value.includes("<evento") || !parsed.value.includes("<Signature")) {
    throw new Error("Envelope de cancelamento retornou sem XML assinado");
  }
  return parsed.value;
}

function extractXmlAttr(xml: string, element: string, attr: string) {
  const match = xml.match(new RegExp(`<${element}\\b[^>]*\\b${attr}="([^"]+)"`));
  return match?.[1] ?? null;
}

function extractXmlText(xml: string, tag: string) {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return match?.[1] ?? null;
}

function compactWebResponse(responseText: string) {
  return responseText
    .replace(/<Signature[\s\S]*?<\/Signature>/g, "<Signature>...</Signature>")
    .replace(/<X509Certificate>[\s\S]*?<\/X509Certificate>/g, "<X509Certificate>...</X509Certificate>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000);
}

function parseBlingWebCancelResult(responseText: string) {
  let parsed: any = null;
  try {
    parsed = JSON.parse(responseText);
  } catch {
    return {
      parsed: false,
      success: false,
      excerpt: compactWebResponse(responseText),
    };
  }

  const xml = typeof parsed?.xml === "string" ? parsed.xml : "";
  const result = {
    parsed: true,
    success: parsed?.sucesso === true,
    errors: Array.isArray(parsed?.erros) ? parsed.erros : [],
    data: parsed?.data ?? null,
    event: {
      cStat: extractXmlText(xml, "cStat"),
      xMotivo: extractXmlText(xml, "xMotivo"),
      chNFe: extractXmlText(xml, "chNFe"),
      tpEvento: extractXmlText(xml, "tpEvento"),
      nSeqEvento: extractXmlText(xml, "nSeqEvento"),
      dhRegEvento: extractXmlText(xml, "dhRegEvento"),
      nProt: extractXmlText(xml, "nProt"),
    },
  };

  return result;
}

function isBlingWebCancelResultSuccessful(result: any) {
  return result.parsed === true && result.success === true && result.event?.cStat === "135" && result.event?.tpEvento === "110111";
}

async function blingWebXajax(functionName: string, args: Array<string | number | boolean>) {
  if (!BLING_WEB_COOKIE) throw new Error("Missing BLING_WEB_COOKIE for Bling web cancellation flow");

  await waitBlingTurn();
  const response = await fetch(`${BLING_WEB_BASE_URL}/services/notas.fiscais.server.php?f=${encodeURIComponent(functionName)}`, {
    method: "POST",
    headers: {
      accept: "*/*",
      "content-type": "application/x-www-form-urlencoded",
      cookie: BLING_WEB_COOKIE,
      origin: BLING_WEB_BASE_URL,
      referer: `${BLING_WEB_BASE_URL}/notas.fiscais.php`,
    },
    body: xajaxBody(functionName, args),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Bling web error ${response.status} on ${functionName}: ${compactErrorBody(text, response.statusText)}`);
  }
  if (/\/b\/login|login/i.test(text) && !/callback/i.test(text)) {
    throw new Error(`Bling web session appears expired on ${functionName}`);
  }
  return text;
}

async function cancelNfeViaBlingWeb(invoiceId: string, justification: string) {
  const envelopeResponse = await blingWebXajax("getEnvelopeCancelamento", [invoiceId, justification]);
  const envelopeXml = extractSignedCancelEnvelope(envelopeResponse, invoiceId);
  const eventId = extractXmlAttr(envelopeXml, "infEvento", "Id");
  const invoiceKey = extractXmlText(envelopeXml, "chNFe");
  const protocol = extractXmlText(envelopeXml, "nProt");
  const envelopeBase64 = Buffer.from(envelopeXml, "utf8").toString("base64");
  const cancelResponse = await blingWebXajax("cancelarNFe", [invoiceId, envelopeBase64, false]);
  const cancelResult = parseBlingWebCancelResult(cancelResponse);

  if (!isBlingWebCancelResultSuccessful(cancelResult)) {
    const resultForError = cancelResult as { event?: { xMotivo?: string | null }; excerpt?: string; parsed?: boolean };
    const eventReason = resultForError.parsed ? resultForError.event?.xMotivo : null;
    throw new Error(`Bling web nao confirmou o registro do evento de cancelamento (${eventReason ?? (cancelResult as { excerpt?: string }).excerpt ?? "sem detalhe"})`);
  }

  return {
    transport: "bling_web_xajax",
    envelope: {
      event_id: eventId,
      invoice_key: invoiceKey,
      protocol,
      length: envelopeXml.length,
    },
    cancel_result: cancelResult,
  };
}

async function cancelNfeViaPublicApi(invoiceId: string, justification: string) {
  try {
    return await blingRequest<any>(cancelPath(invoiceId), {
      method: BLING_CANCEL_NFE_METHOD,
      body: { motivo: justification },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("404") && message.includes("/nfe/") && message.includes("/cancelar")) {
      throw new Error(`${message} A OpenAPI publica do Bling v3 nao lista endpoint de cancelamento de NFe; apenas NFSe expoe /cancelar.`);
    }
    throw error;
  }
}

async function executeBlingNfeCancellation(invoiceId: string, justification: string) {
  if (BLING_CANCEL_NFE_TRANSPORT === "web") {
    return cancelNfeViaBlingWeb(invoiceId, justification);
  }
  if (BLING_CANCEL_NFE_TRANSPORT === "api_then_web") {
    try {
      return await cancelNfeViaPublicApi(invoiceId, justification);
    } catch (error) {
      if (!BLING_WEB_COOKIE) throw error;
      return cancelNfeViaBlingWeb(invoiceId, justification);
    }
  }
  return cancelNfeViaPublicApi(invoiceId, justification);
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

function operationStatusForReturnInvoiceNfe(nfe: any) {
  if (isBlingNfeCancelled(nfe)) return "cancelled";
  if (isBlingNfeAuthorized(nfe)) return "authorized";
  if (isBlingNfeFinalFailure(nfe)) return "error";
  return "created";
}

function returnInvoiceNfeError(nfe: any) {
  if (isBlingNfeCancelled(nfe)) return "NF de devolucao esta cancelada";
  if (!isBlingNfeFinalFailure(nfe)) return null;
  return `NF de devolucao retornou status ${blingNfeStatusLabel(nfe?.situacao) ?? nfe?.situacao}`;
}

function num(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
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

function compactText(value: unknown) {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : null;
}

function contextValue(context: any, ...keys: string[]) {
  for (const key of keys) {
    const value = compactText(context?.[key]);
    if (value) return value;
  }
  return null;
}

function isReturnOrRefundCase(candidate: FiscalCandidate) {
  const caseType = normalizeText(candidate.case_type);
  const returnStatus = normalizeText(candidate.return_status);
  return (
    caseType === "return_or_refund" ||
    caseType === "return_completed" ||
    caseType === "logistics_reimbursement" ||
    ["return_or_refund_request_complete", "return_or_refund_request_success", "accepted", "completed", "closed"].includes(returnStatus)
  );
}

type ShipmentClassification = "not_shipped" | "shipped" | "unknown";
type ReturnStockDestination = "available_stock" | "fictitious_stock" | "manual_review";

type ReturnStockLaunchPlan = {
  shipment_classification: ShipmentClassification;
  stock_destination: ReturnStockDestination;
  deposit_id: number | null;
  deposit_name: string | null;
  endpoint: string;
  stock_destination_label: string;
};

function classifyShipmentFromCandidate(candidate: FiscalCandidate): ShipmentClassification {
  const context = candidate.marketplace_context ?? {};
  const shipmentId = contextValue(context, "shipment_id");
  const trackingCode = contextValue(context, "return_tracking_number", "tracking_number");
  const shippingStatus = contextValue(context, "shipping_status");
  const shippingSubstatus = contextValue(context, "shipping_substatus");
  return shipmentId || trackingCode || shippingStatus || shippingSubstatus || isReturnOrRefundCase(candidate)
    ? "shipped"
    : "not_shipped";
}

function stockDestinationForShipment(shipment: ShipmentClassification): ReturnStockDestination {
  // All return invoices emitted by this sync go to Estornos, regardless of
  // shipment classification. Unknown shipment still blocks emission.
  if (shipment === "unknown") return "manual_review";
  return "fictitious_stock";
}

function requestLogisticsPayload(locked: FiscalActionRequest) {
  const payload = locked.request_payload && typeof locked.request_payload === "object" ? locked.request_payload : {};
  const logistics = payload.logistics && typeof payload.logistics === "object" ? payload.logistics : {};
  return { ...payload, ...logistics };
}

function resolveReturnStockLaunchPlan(locked: FiscalActionRequest, candidate: FiscalCandidate): ReturnStockLaunchPlan {
  const logistics = requestLogisticsPayload(locked);
  let shipment = String(logistics.shipment_classification ?? "").trim() as ShipmentClassification;
  let stockDestination = String(logistics.stock_destination ?? "").trim() as ReturnStockDestination;

  if (!shipment || shipment === "unknown" || !stockDestination || stockDestination === "manual_review") {
    shipment = classifyShipmentFromCandidate(candidate);
    stockDestination = stockDestinationForShipment(shipment);
  }

  if (shipment === "unknown" || stockDestination === "manual_review") {
    throw new Error("Destino de estoque indeterminado; revisar envio antes de lancar estoque da NF de devolucao");
  }

  const payloadDepositId = Number(logistics.bling_deposit_id);
  const usePayloadDepositId = Number.isFinite(payloadDepositId) && payloadDepositId > 0;

  if (stockDestination === "fictitious_stock") {
    const depositId = usePayloadDepositId ? Math.floor(payloadDepositId) : BLING_RETURN_ESTORNOS_DEPOSIT_ID;
    const depositName = compactText(logistics.bling_deposit_name) ?? BLING_RETURN_ESTORNOS_DEPOSIT_NAME;
    return {
      shipment_classification: shipment,
      stock_destination: stockDestination,
      deposit_id: depositId,
      deposit_name: depositName,
      endpoint: `/nfe/{idNotaFiscal}/lancar-estoque/${depositId}`,
      stock_destination_label: depositName,
    };
  }

  const depositId = usePayloadDepositId ? Math.floor(payloadDepositId) : BLING_RETURN_NICHOS_DEPOSIT_ID;
  const depositName = compactText(logistics.bling_deposit_name) ?? BLING_RETURN_NICHOS_DEPOSIT_NAME;
  return {
    shipment_classification: shipment,
    stock_destination: "available_stock",
    deposit_id: depositId,
    deposit_name: depositName,
    endpoint: `/nfe/{idNotaFiscal}/lancar-estoque/${depositId}`,
    stock_destination_label: depositName,
  };
}

function stockLaunchPath(invoiceId: string, plan: ReturnStockLaunchPlan) {
  const encodedInvoiceId = encodeURIComponent(invoiceId);
  if (plan.deposit_id) return `/nfe/${encodedInvoiceId}/lancar-estoque/${encodeURIComponent(String(plan.deposit_id))}`;
  return `/nfe/${encodedInvoiceId}/lancar-estoque`;
}

function isStockAlreadyLaunchedMessage(message: string) {
  const normalized = normalizeText(message);
  return normalized.includes("estoque") && normalized.includes("lanc") && (normalized.includes("ja") || normalized.includes("exist"));
}

async function launchReturnInvoiceStock(invoiceId: string, plan: ReturnStockLaunchPlan) {
  const path = stockLaunchPath(invoiceId, plan);
  const payload = {
    enabled: BLING_RETURN_STOCK_LAUNCH_ENABLED,
    invoice_id: invoiceId,
    path,
    plan,
    launched_at: new Date().toISOString(),
  };

  if (!BLING_RETURN_STOCK_LAUNCH_ENABLED) {
    return { ...payload, status: "disabled" };
  }

  // Bling auto-launches stock to the default deposit when the NF is authorized.
  // Reverse the auto-launch first, then re-launch to the target deposit.
  const reversePath = `/nfe/${encodeURIComponent(invoiceId)}/estornar-estoque`;
  let reversedAuto = false;
  try {
    await blingRequest<any>(reversePath, { method: "POST" });
    reversedAuto = true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/n.?o.+lan.?ad|j.?.+estornad|n.?o.+estoque/i.test(message)) {
      throw error;
    }
  }

  try {
    await blingRequest<any>(path, { method: "POST" });
    return { ...payload, status: "succeeded", reversed_auto_launch: reversedAuto };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isStockAlreadyLaunchedMessage(message)) {
      return { ...payload, status: "already_launched", message, reversed_auto_launch: reversedAuto };
    }
    throw error;
  }
}

function parseBlingDate(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.startsWith("0000-00-00")) return null;
  const date = new Date(raw.includes("T") ? raw : `${raw.replace(" ", "T")}-03:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isBlank(value: unknown) {
  return value === null || value === undefined || value === "";
}

function compactForBling(value: any): any {
  if (Array.isArray(value)) {
    return value
      .map((item) => compactForBling(item))
      .filter((item) => {
        if (isBlank(item)) return false;
        if (Array.isArray(item)) return item.length > 0;
        if (typeof item === "object") return Object.keys(item).length > 0;
        return true;
      });
  }
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value)) {
      const clean = compactForBling(item);
      if (isBlank(clean)) continue;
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

function documentRefDateAamm(value: unknown) {
  const issuedAt = parseBlingDate(value);
  if (!issuedAt) return null;
  const date = new Date(issuedAt);
  return `${String(date.getFullYear()).slice(-2)}${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function originalInvoiceReference(nfe: any) {
  return compactForBling({
    modelo: "55",
    data: documentRefDateAamm(nfe?.dataEmissao ?? nfe?.dataOperacao),
    numero: nfe?.numero ? String(nfe.numero) : null,
    serie: nfe?.serie ? String(nfe.serie) : null,
    chaveAcesso: nfe?.chaveAcesso ? String(nfe.chaveAcesso) : null,
  });
}

function buildWritableBlingContact(contact: any) {
  const document = onlyDigits(contact?.numeroDocumento);
  const isCompany = document.length === 14;
  return compactForBling({
    id: contact?.id ? Number(contact.id) : undefined,
    nome: contact?.nome,
    tipoPessoa: isCompany ? "J" : "F",
    numeroDocumento: document || contact?.numeroDocumento,
    ie: contact?.ie,
    rg: contact?.rg,
    contribuinte: contact?.ie ? 1 : 9,
    telefone: contact?.telefone,
    email: contact?.email,
    endereco: contact?.endereco
      ? {
          endereco: contact.endereco.endereco,
          numero: contact.endereco.numero,
          complemento: contact.endereco.complemento,
          bairro: contact.endereco.bairro,
          cep: onlyDigits(contact.endereco.cep) || contact.endereco.cep,
          municipio: contact.endereco.municipio,
          uf: contact.endereco.uf,
        }
      : undefined,
  });
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function buildWritableBlingItem(item: any, unitValueOverride?: number | null, quantityOverride?: number | null) {
  const quantity = quantityOverride ?? num(item?.quantidade) ?? 1;
  const total = num(item?.valorTotal);
  const unitValue =
    unitValueOverride !== null && unitValueOverride !== undefined
      ? unitValueOverride
      : num(item?.valor) ?? (quantity > 0 && total !== null ? total / quantity : null);
  return compactForBling({
    codigo: item?.codigo,
    descricao: item?.descricao,
    unidade: item?.unidade,
    quantidade: quantity,
    valor: unitValue,
    tipo: item?.tipo ?? "P",
    pesoBruto: item?.pesoBruto,
    pesoLiquido: item?.pesoLiquido,
    numeroPedidoCompra: item?.numeroPedidoCompra,
    classificacaoFiscal: item?.classificacaoFiscal,
    cest: item?.cest,
    codigoServico: item?.codigoServico,
    origem: item?.origem,
    informacoesAdicionais: item?.informacoesAdicionais,
  });
}

function originalItemQuantity(item: any) {
  return num(item?.quantidade) ?? num(item?.qtde) ?? num(item?.qtd) ?? 1;
}

function originalItemUnitValue(item: any) {
  const quantity = originalItemQuantity(item);
  const total = num(item?.valorTotal);
  return num(item?.valor) ?? (quantity > 0 && total !== null ? total / quantity : null);
}

function stableReturnItemQuantity(item: TikTokReturnItem) {
  return (
    num(item.quantity) ??
    num(item.raw_json?.return_quantity) ??
    num(item.raw_json?.refund_quantity) ??
    num(item.raw_json?.quantity) ??
    0
  );
}

function normalizedIdentifier(value: unknown) {
  return normalizeText(value).replace(/\s+/g, " ").trim();
}

function originalExactIdentifiers(item: any) {
  const product = item?.produto && typeof item.produto === "object" ? item.produto : {};
  return [
    item?.codigo,
    item?.seller_sku,
    item?.sku,
    item?.sku_id,
    item?.produtoId,
    product?.codigo,
    product?.id,
    product?.sku,
  ]
    .map(normalizedIdentifier)
    .filter(Boolean);
}

function originalSearchText(item: any) {
  const product = item?.produto && typeof item.produto === "object" ? item.produto : {};
  return normalizedIdentifier([
    item?.codigo,
    item?.descricao,
    item?.nome,
    product?.codigo,
    product?.descricao,
    product?.nome,
  ].filter(Boolean).join(" "));
}

function returnExactIdentifiers(item: TikTokReturnItem) {
  return [item.seller_sku, item.sku_id, item.product_id, item.line_item_id, item.order_line_item_id]
    .map(normalizedIdentifier)
    .filter(Boolean);
}

function returnTextIdentifiers(item: TikTokReturnItem) {
  return [item.product_name, item.sku_name]
    .map(normalizedIdentifier)
    .filter((value) => value.length >= 4);
}

function returnItemMatchesOriginalItem(returnItem: TikTokReturnItem, originalItem: any) {
  const exact = new Set(originalExactIdentifiers(originalItem));
  if (returnExactIdentifiers(returnItem).some((identifier) => exact.has(identifier))) return true;

  const sourceText = originalSearchText(originalItem);
  return returnTextIdentifiers(returnItem).some((identifier) => {
    return sourceText.includes(identifier) || identifier.includes(sourceText);
  });
}

function matchReturnItemIndex(returnItem: TikTokReturnItem, sourceItems: any[], allowSingleItemFallback: boolean) {
  const matches = sourceItems
    .map((item, index) => (returnItemMatchesOriginalItem(returnItem, item) ? index : -1))
    .filter((index) => index >= 0);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(`Item devolvido TikTok possui match ambiguo (${returnItem.seller_sku ?? returnItem.product_name ?? returnItem.sku_id ?? "sem identificador"})`);
  }
  if (allowSingleItemFallback && sourceItems.length === 1) return 0;
  throw new Error(`Nao foi possivel mapear item devolvido TikTok (${returnItem.seller_sku ?? returnItem.product_name ?? returnItem.sku_id ?? "sem identificador"}) para a NF original`);
}

function isFinalTikTokReturn(candidate: FiscalCandidate) {
  return ["RETURN_OR_REFUND_REQUEST_COMPLETE", "RETURN_OR_REFUND_REQUEST_SUCCESS"].includes(String(candidate.return_status ?? ""));
}

function canUseFullOriginalWithoutReturnItems(candidate: FiscalCandidate, sourceItems: any[]) {
  if (candidate.marketplace !== "tiktok") return true;
  if (candidate.case_type === "logistics_reimbursement") return true;
  if (!isFinalTikTokReturn(candidate)) return true;
  if (sourceItems.length === 1 && originalItemQuantity(sourceItems[0]) <= 1) return true;
  return false;
}

function sourceItemsTotal(sourceItems: any[]) {
  return sourceItems.reduce((sum: number, item: any) => {
    const quantity = originalItemQuantity(item);
    const unitValue = originalItemUnitValue(item) ?? 0;
    return sum + quantity * unitValue;
  }, 0);
}

function buildPartialWritableBlingItems(sourceItems: any[], returnItems: TikTokReturnItem[], targetTotal: number | null) {
  const quantitiesByIndex = new Map<number, number>();
  const allowSingleItemFallback = sourceItems.length === 1 && returnItems.length === 1;

  for (const returnItem of returnItems) {
    const quantity = stableReturnItemQuantity(returnItem);
    if (!quantity || quantity <= 0) {
      throw new Error("Quantidade devolvida pela TikTok ausente ou invalida");
    }
    const index = matchReturnItemIndex(returnItem, sourceItems, allowSingleItemFallback);
    quantitiesByIndex.set(index, (quantitiesByIndex.get(index) ?? 0) + quantity);
  }

  const entries = [...quantitiesByIndex.entries()];
  const sourceTotal = sourceItemsTotal(sourceItems);
  const shouldScaleToInvoiceTotal = sourceTotal > 0 && Boolean(targetTotal) && Math.abs(sourceTotal - Number(targetTotal)) >= 0.01;
  const scale = shouldScaleToInvoiceTotal ? Number(targetTotal) / sourceTotal : 1;
  const selectedBaseTotal = entries.reduce((sum, [index, quantity]) => {
    return sum + quantity * (originalItemUnitValue(sourceItems[index]) ?? 0);
  }, 0);
  const selectedTargetTotal = shouldScaleToInvoiceTotal ? roundMoney(selectedBaseTotal * scale) : null;
  let accumulated = 0;

  return entries.map(([index, quantity], itemIndex) => {
    const source = sourceItems[index];
    const originalQuantity = originalItemQuantity(source);
    if (quantity > originalQuantity) {
      throw new Error(`Quantidade devolvida (${quantity}) maior que a quantidade original (${originalQuantity})`);
    }
    const baseUnitValue = originalItemUnitValue(source);
    let unitValue = baseUnitValue;
    if (selectedTargetTotal !== null && baseUnitValue !== null) {
      const isLast = itemIndex === entries.length - 1;
      const lineTarget = isLast
        ? roundMoney(selectedTargetTotal - accumulated)
        : roundMoney(quantity * baseUnitValue * scale);
      accumulated = roundMoney(accumulated + lineTarget);
      unitValue = roundMoney(lineTarget / quantity);
    }
    return buildWritableBlingItem(source, unitValue, quantity);
  });
}

function buildWritableBlingItems(original: any, candidate: FiscalCandidate, returnItems: TikTokReturnItem[]) {
  const sourceItems = Array.isArray(original?.itens) ? original.itens : [];
  if (returnItems.length > 0) return buildPartialWritableBlingItems(sourceItems, returnItems, num(original?.valorNota));
  if (!canUseFullOriginalWithoutReturnItems(candidate, sourceItems)) {
    throw new Error("Dados de itens devolvidos da TikTok nao encontrados; revisao manual necessaria antes de emitir devolucao parcial");
  }

  const sourceTotal = sourceItemsTotal(sourceItems);
  const targetTotal = num(original?.valorNota);

  if (sourceTotal <= 0 || !targetTotal || Math.abs(sourceTotal - targetTotal) < 0.01) {
    return sourceItems.map((item: any) => buildWritableBlingItem(item));
  }

  let accumulated = 0;
  return sourceItems.map((item: any, index: number) => {
    const quantity = originalItemQuantity(item);
    const total = num(item?.valorTotal);
    const baseUnit = num(item?.valor) ?? (quantity > 0 && total !== null ? total / quantity : 0);
    const lineBase = quantity * baseUnit;
    const isLast = index === sourceItems.length - 1;
    const lineTarget = isLast
      ? roundMoney(targetTotal - accumulated)
      : roundMoney((lineBase / sourceTotal) * targetTotal);
    accumulated = roundMoney(accumulated + lineTarget);
    return buildWritableBlingItem(item, roundMoney(lineTarget / quantity));
  });
}

type ReturnNatureChoice = {
  id: string | null;
  source: string;
};

let returnNatureCache: { expiresAt: number; rows: any[] } | null = null;

async function loadBlingReturnNatureRows() {
  if (returnNatureCache && returnNatureCache.expiresAt > Date.now()) return returnNatureCache.rows;
  const response = await blingRequest<{ data?: any[] }>("/naturezas-operacoes?pagina=1&limite=100&situacao=1");
  const rows = response.data ?? [];
  returnNatureCache = { expiresAt: Date.now() + 10 * 60 * 1000, rows };
  return rows;
}

async function resolveReturnNatureOperationId(audit: FiscalAudit, original: any): Promise<ReturnNatureChoice> {
  const fromAudit = String(audit.return_nature_operation_id ?? "").trim();
  if (fromAudit) return { id: fromAudit, source: "audit" };

  const document = onlyDigits(original?.contato?.numeroDocumento);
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

function buildReturnObservation(orderId: string, candidate: FiscalCandidate, audit: FiscalAudit) {
  const reason =
    String(audit.return_observation ?? "").trim() ||
    String(candidate.return_reason ?? candidate.marketplace_substatus ?? "").trim() ||
    "Cancelamento/reembolso do marketplace";
  return [
    `NF de entrada/devolucao referente ao pedido ${orderId}.`,
    `Motivo: ${reason}.`,
    "Documento fiscal preparado automaticamente pelo SG Hub.",
  ].join(" ");
}

async function loadTikTokReturnItems(orderId: string): Promise<TikTokReturnItem[]> {
  const { data, error } = await getSupabase()
    .from("tiktok_order_return_items")
    .select("order_id,return_id,order_line_item_id,line_item_id,sku_id,seller_sku,product_id,product_name,sku_name,quantity,raw_json")
    .eq("order_id", orderId);
  if (error) {
    if (String(error.message).includes("tiktok_order_return_items")) return [];
    throw error;
  }
  return (data ?? []) as TikTokReturnItem[];
}

// Meli Full sale NFs aren't in Bling — Meli emits them in seller's name via
// its own fiscal stack. To emit the matching NF de entrada de devolucao via
// Bling we synthesize a Bling-shaped "original" from the data we already
// pulled into mercadolivre_invoices / fiscal_cancellation_audits.original_invoice_raw.
// Items map: ML attributes.sku -> codigo, product_name -> descricao,
// quantity, total_amount -> valor/valorTotal, fiscal_data.attributes.ncm/cest
// -> classificacaoFiscal/cest. Customer comes from ML recipient block.
function meliInvoiceToBlingOriginalShape(audit: FiscalAudit, candidate: FiscalCandidate): any | null {
  const meli = audit.original_invoice_raw as any;
  if (!meli || typeof meli !== "object") return null;

  const items = Array.isArray(meli.items) ? meli.items : [];
  const blingItens = items.map((mi: any) => {
    const fa = mi?.fiscal_data?.attributes ?? {};
    const attrs = mi?.attributes ?? {};
    const qty = Number(mi?.quantity) || 1;
    const total = Number(mi?.total_amount);
    const unit = Number.isFinite(total) && qty > 0 ? total / qty : null;
    return {
      codigo: attrs.sku ? String(attrs.sku) : (mi?.external_product_id ? String(mi.external_product_id) : null),
      descricao: mi?.product_name ? String(mi.product_name) : null,
      unidade: "UN",
      quantidade: qty,
      valor: unit,
      valorTotal: Number.isFinite(total) ? total : null,
      tipo: "P",
      pesoBruto: Number(attrs.gross_weight) || undefined,
      pesoLiquido: Number(attrs.net_weight) || undefined,
      classificacaoFiscal: fa.ncm ? String(fa.ncm) : undefined,
      cest: fa.cest ? String(fa.cest) : undefined,
      origem: fa.origin_detail ? String(fa.origin_detail) : undefined,
    };
  });

  const recipient = meli.recipient ?? {};
  const addr = recipient.address ?? {};
  const ids = recipient.identifications ?? {};
  const docDigits = String(ids.cpf ?? ids.cnpj ?? "").replace(/\D/g, "");

  return {
    id: meli.id ? String(meli.id) : null,
    numero: audit.original_invoice_number ?? meli.invoice_number ?? null,
    serie: audit.original_invoice_series ?? meli.serie ?? null,
    chaveAcesso: audit.original_invoice_key ?? null,
    valorNota: Number(meli.total_amount) || (audit.original_invoice_amount ? Number(audit.original_invoice_amount) : null),
    dataEmissao: (audit as any).original_invoice_issued_at ?? null,
    // Synthesized as saida-authorized so the existing gate (tipo=1 + authorized)
    // doesn't reject the case. The Meli API verification step already proved
    // these are saida NFs with no matching devolution.
    tipo: 1,
    situacao: 5,
    contato: {
      nome: recipient.name ? String(recipient.name) : null,
      numeroDocumento: docDigits || null,
      tipoPessoa: docDigits.length === 14 ? "J" : "F",
      endereco: addr && addr.street_name
        ? {
            endereco: addr.street_name ? String(addr.street_name) : null,
            numero: addr.street_number ? String(addr.street_number) : null,
            complemento: addr.complement ? String(addr.complement) : null,
            bairro: addr.neighborhood ? String(addr.neighborhood) : null,
            cep: addr.zip_code ? String(addr.zip_code).replace(/\D/g, "") : null,
            municipio: addr.city ? String(addr.city) : null,
            uf: addr.state ? String(addr.state) : null,
          }
        : undefined,
    },
    itens: blingItens,
    _synthesized_from_meli: true,
    _meli_full_order_id: candidate.marketplace_order_id ?? null,
  };
}

function isMeliFullSynthesisEligible(audit: FiscalAudit, candidate: FiscalCandidate): boolean {
  if (!(candidate as any)?.is_full) return false;
  if (!(audit as any)?.meli_full_devolution_verified_at) return false;
  const checked: any = (audit as any).meli_full_devolution_check_payload;
  if (checked && checked.devolution_found === true) return false;
  if (!audit.original_invoice_key) return false;
  return true;
}

async function buildReturnInvoicePayload(orderId: string, candidate: FiscalCandidate, audit: FiscalAudit, original: any) {
  if (!original) throw new Error("NF original nao localizada no Bling");
  if (Number(original?.tipo) !== 1) throw new Error("NF original nao e nota de saida");
  if (!isBlingNfeAuthorized(original)) throw new Error("NF original nao esta autorizada");
  if (!original?.chaveAcesso) throw new Error("NF original sem chave de acesso");

  const returnItems = candidate.marketplace === "tiktok" ? await loadTikTokReturnItems(orderId) : [];
  const items = buildWritableBlingItems(original, candidate, returnItems);
  if (items.length === 0) throw new Error("NF original sem itens para clonar");

  const nature = await resolveReturnNatureOperationId(audit, original);
  if (!nature.id) throw new Error("Natureza de operacao de devolucao nao configurada no Bling");

  const payload = compactForBling({
    tipo: 0,
    finalidade: 4,
    serie: BLING_RETURN_SERIES || original?.serie,
    dataOperacao: formatBlingDateTime(),
    contato: buildWritableBlingContact(original?.contato ?? {}),
    naturezaOperacao: { id: Number(nature.id) },
    loja: original?.loja?.id ? { id: Number(original.loja.id), numero: orderId } : undefined,
    observacoes: buildReturnObservation(orderId, candidate, audit),
    documentosReferenciados: [originalInvoiceReference(original)],
    itens: items,
    transporte: { fretePorConta: 9 },
  });

  return { payload, nature, returnItemsCount: returnItems.length };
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

function nfeConfirmationPayload(nfe: any) {
  return nfe
    ? {
        id: nfe?.id ? String(nfe.id) : null,
        numero: nfe?.numero ? String(nfe.numero) : null,
        serie: nfe?.serie ? String(nfe.serie) : null,
        situacao: nfe?.situacao ?? null,
        status: blingNfeStatusLabel(nfe?.situacao),
        chaveAcesso: nfe?.chaveAcesso ? String(nfe.chaveAcesso) : null,
      }
    : null;
}

async function fetchBlingNfeById(id: string) {
  const detail = await blingRequest<{ data?: any }>(`/nfe/${encodeURIComponent(id)}`);
  return detail?.data ?? null;
}

function compactNfeSendResponse(response: any) {
  const xml = typeof response?.data?.xml === "string" ? response.data.xml : null;
  return {
    has_xml: Boolean(xml),
    xml_length: xml?.length ?? 0,
  };
}

async function sendBlingNfeToSefaz(id: string) {
  return blingRequest<{ data?: { xml?: string } }>(`/nfe/${encodeURIComponent(id)}/enviar`, {
    method: "POST",
  });
}

function isBlingNfeWaitingForSefazResult(nfe: any) {
  return !isBlingNfeAuthorized(nfe) && !isBlingNfeCancelled(nfe) && !isBlingNfeFinalFailure(nfe);
}

async function waitForBlingNfeSefazResult(id: string) {
  let current = await fetchBlingNfeById(id);
  let attempts = 1;

  while (attempts < BLING_RETURN_SEFAZ_POLL_ATTEMPTS && isBlingNfeWaitingForSefazResult(current)) {
    await sleep(BLING_RETURN_SEFAZ_POLL_GAP_MS);
    current = await fetchBlingNfeById(id);
    attempts += 1;
  }

  return {
    nfe: current,
    attempts,
    settled: !isBlingNfeWaitingForSefazResult(current),
  };
}

async function loadCandidate(caseKey: string) {
  const { data, error } = await getSupabase()
    .from("fiscal_cancellation_candidates")
    .select("*")
    .eq("case_key", caseKey)
    .single();
  if (error) throw error;
  return data as FiscalCandidate;
}

async function loadQueuedRequests(body: ActionBody) {
  const limit = Math.min(Math.max(Number(body.limit ?? 10), 1), 50);
  let query = getSupabase()
    .from("fiscal_action_requests")
    .select("*")
    .eq("status", "queued")
    .lte("created_at", new Date().toISOString())
    .order("action", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(limit);
  if (body.request_id) query = query.eq("id", body.request_id);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as FiscalActionRequest[];
}

async function lockRequest(requestId: string) {
  const { data, error } = await getSupabase()
    .from("fiscal_action_requests")
    .update({ status: "processing", processed_by: "sg-sync:fiscal-cancellations-actions", updated_at: new Date().toISOString() })
    .eq("id", requestId)
    .eq("status", "queued")
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data as FiscalActionRequest | null;
}

async function loadAudit(caseKey: string) {
  const { data, error } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .select("*")
    .eq("case_key", caseKey)
    .single();
  if (error) throw error;
  return data as FiscalAudit;
}

async function ensureAuditRow(caseKey: string) {
  const { data: existing } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .select("case_key")
    .eq("case_key", caseKey)
    .maybeSingle();
  if (existing) return;
  // Audit cron skips view-only cases (e.g. meli_full_sale_invoice_authorized).
  // Seed a minimal row from the candidate so the audit pass has something to update
  // and downstream tables with FK on case_key can record logs.
  const candidate = await loadCandidate(caseKey);
  const { error } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .insert({
      case_key: caseKey,
      marketplace: candidate.marketplace,
      marketplace_order_id: candidate.marketplace_order_id,
      decision_status: "needs_bling_lookup",
    });
  if (error && error.code !== "23505") throw error;
}

// Statuses where the audit cron parks ML Full cases that ML itself never
// produced a devolution for. When the user explicitly requests emission from
// the UI, we override the parked status so the standard emit flow can proceed.
const FORCE_EMISSION_OVERRIDE_STATUSES = new Set([
  "meli_full_sale_invoice_authorized",
  "needs_bling_lookup",
]);

async function reAuditCase(caseKey: string) {
  await ensureAuditRow(caseKey);
  await runFiscalCancellationsAudit({ case_key: caseKey, limit: 1, deep_return_lookup: true });
  let audit = await loadAudit(caseKey);
  if (FORCE_EMISSION_OVERRIDE_STATUSES.has(String(audit.decision_status ?? "")) && audit.original_invoice_id) {
    audit = await saveAuditUpdate(caseKey, {
      decision_status: "needs_return_invoice",
      needs_manual_review: false,
      last_emit_error: null,
    });
  }
  return audit;
}

function mergeBlingLookupPayload(audit: FiscalAudit, patch: Record<string, any>) {
  const current = audit.bling_lookup_payload && typeof audit.bling_lookup_payload === "object" ? audit.bling_lookup_payload : {};
  return { ...current, ...patch };
}

async function saveAuditUpdate(caseKey: string, row: Record<string, any>) {
  const { data, error } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .update({
      ...row,
      updated_at: new Date().toISOString(),
    })
    .eq("case_key", caseKey)
    .select("*")
    .single();
  if (error) throw error;
  return data as FiscalAudit;
}

async function acquireReturnInvoiceEmissionLock(caseKey: string, nowIso: string, attempts: number) {
  const { data, error } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .update({
      decision_status: "return_invoice_emitting",
      last_emit_attempt_at: nowIso,
      last_emit_error: null,
      emission_attempts: attempts,
      updated_at: nowIso,
    })
    .eq("case_key", caseKey)
    .in("decision_status", ["needs_return_invoice", "within_24h_cancel_original", "return_invoice_emit_error", "return_invoice_cancelled"])
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data as FiscalAudit | null;
}

function validateCancelOriginal(request: FiscalActionRequest, audit: FiscalAudit) {
  if (!["cancel_original_nfe", "resolve_fiscal_case"].includes(request.action)) {
    throw new Error(`Unsupported action: ${request.action}`);
  }
  if (audit.decision_status !== "within_24h_cancel_original") {
    throw new Error(`Invalid fiscal status for cancellation: ${audit.decision_status}`);
  }
  if (!audit.original_invoice_id) throw new Error("Missing original_invoice_id");
  if (audit.original_invoice_can_cancel !== true) throw new Error("Original invoice is not marked as cancelable");
  const justification = String(request.justification ?? "").trim();
  if (justification.length < 15) throw new Error("Justification must have at least 15 characters");
  return justification;
}

async function insertActionLog(request: FiscalActionRequest, status: string, payload: any) {
  const { error } = await getSupabase().from("fiscal_action_logs").insert({
    case_key: request.case_key,
    marketplace: request.marketplace,
    marketplace_order_id: request.marketplace_order_id,
    action: request.action,
    status,
    request_payload: payload.request_payload ?? null,
    response_payload: payload.response_payload ?? null,
    error_message: payload.error_message ?? null,
    idempotency_key: payload.idempotency_key,
    created_by: "sg-sync:fiscal-cancellations-actions",
  });
  if (error && !String(error.message).includes("duplicate key")) throw error;
}

async function completeRequest(requestId: string, status: string, patch: Record<string, any>) {
  const { error } = await getSupabase()
    .from("fiscal_action_requests")
    .update({
      status,
      ...patch,
      processed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", requestId);
  if (error) throw error;
}

async function requeueRequest(requestId: string, patch: Record<string, any>) {
  const { error } = await getSupabase()
    .from("fiscal_action_requests")
    .update({
      status: "queued",
      ...patch,
      error_message: null,
      processed_at: null,
      processed_by: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", requestId);
  if (error) throw error;
}

async function requeueStaleProcessingRequests() {
  const cutoff = new Date(Date.now() - FISCAL_ACTION_PROCESSING_STALE_MINUTES * 60 * 1000).toISOString();
  const now = new Date().toISOString();
  const { data, error } = await getSupabase()
    .from("fiscal_action_requests")
    .update({
      status: "queued",
      processed_at: null,
      processed_by: null,
      error_message: null,
      updated_at: now,
    })
    .eq("status", "processing")
    .in("action", ["resolve_fiscal_case", "create_return_nfe", "cancel_original_nfe"])
    .lt("updated_at", cutoff)
    .select("id");
  if (error) throw error;
  if (data?.length) console.log(`Fiscal actions: ${data.length} solicitacao(oes) antigas em processing reabertas.`);
}

function auditHasReturnInvoiceNotCancelled(audit: FiscalAudit) {
  if (!audit.return_invoice_id) return false;
  if (audit.decision_status === "return_invoice_cancelled") return false;
  return !normalizeText(audit.return_invoice_status).includes("cancel");
}

function validateReturnInvoiceAction(request: FiscalActionRequest) {
  if (!["create_return_nfe", "resolve_fiscal_case", "cancel_original_nfe"].includes(request.action)) {
    throw new Error(`Unsupported action: ${request.action}`);
  }
}

function returnInvoiceActionEligible(audit: FiscalAudit) {
  return ["needs_return_invoice", "within_24h_cancel_original", "return_invoice_emit_error", "return_invoice_cancelled"].includes(String(audit.decision_status ?? ""));
}

function nonAuthorizedOriginalBlock(original: any) {
  if (!original) {
    return {
      decision_status: "no_original_invoice_do_not_emit",
      reason: "NF original nao localizada no Bling; devolucao automatica bloqueada",
    };
  }
  if (Number(original?.tipo) !== 1) {
    return {
      decision_status: "no_original_invoice_do_not_emit",
      reason: "Documento fiscal original nao e NF de saida; devolucao automatica bloqueada",
    };
  }
  if (isBlingNfeCancelled(original)) {
    return {
      decision_status: "original_invoice_cancelled",
      reason: "NF original esta cancelada; devolucao automatica bloqueada",
    };
  }
  if (!isBlingNfeAuthorized(original)) {
    return {
      decision_status: "no_original_invoice_do_not_emit",
      reason: "NF original esta pendente ou nao autorizada; tratar como nota nao emitida, sem devolucao",
    };
  }
  return null;
}

function nonEmissionResolutionReason(audit: FiscalAudit) {
  if (audit.decision_status === "no_original_invoice_do_not_emit") {
    return "NF de saida/original nao localizada, pendente ou nao autorizada; caso resolvido sem emissao de devolucao";
  }
  if (audit.decision_status === "no_payment_do_not_emit") {
    return "Pedido sem pagamento confirmado; sem necessidade de cancelamento ou NF de devolucao";
  }
  if (audit.decision_status === "original_invoice_cancelled") {
    return "NF de saida/original ja esta cancelada; sem necessidade de NF de devolucao";
  }
  return null;
}

function returnLookupIncompleteWithoutActiveInvoice(audit: FiscalAudit) {
  const lookup = audit.bling_lookup_payload?.referenced_return_lookup;
  return Boolean(
    lookup &&
      lookup.exhausted === false &&
      Number(lookup.found ?? 0) <= 0 &&
      !auditHasReturnInvoiceNotCancelled(audit),
  );
}

function auditReadyForCreateReturnFlow(audit: FiscalAudit) {
  return Boolean(
    auditHasReturnInvoiceNotCancelled(audit) ||
      nonEmissionResolutionReason(audit) ||
      (returnInvoiceActionEligible(audit) && !returnLookupIncompleteWithoutActiveInvoice(audit)),
  );
}

async function loadAuditForCreateReturnInvoice(locked: FiscalActionRequest, audited?: FiscalAudit) {
  if (audited) return audited;

  const existing = await loadAudit(locked.case_key).catch(() => null);
  if (existing && auditReadyForCreateReturnFlow(existing)) {
    return existing;
  }

  return reAuditCase(locked.case_key);
}

function returnInvoiceRequestPayload(locked: FiscalActionRequest, audit: FiscalAudit, effectiveDryRun: boolean) {
  return {
    case_key: locked.case_key,
    marketplace: locked.marketplace,
    marketplace_order_id: locked.marketplace_order_id,
    action: locked.action,
    original_invoice_id: audit.original_invoice_id,
    original_invoice_number: audit.original_invoice_number,
    return_invoice_id: audit.return_invoice_id,
    dry_run: effectiveDryRun,
    return_nfe_enabled: RETURN_NFE_CREATE_ENABLED,
    send_to_sefaz_enabled: RETURN_NFE_SEND_TO_SEFAZ_ENABLED,
    fiscal_return_nfe_emission_enabled: FISCAL_RETURN_NFE_EMISSION_ENABLED,
  };
}

function returnInvoiceResponseSummary(row: FiscalAudit, extra: Record<string, any> = {}) {
  return {
    decision_status: row.decision_status,
    original_invoice_id: row.original_invoice_id ?? null,
    original_invoice_number: row.original_invoice_number ?? null,
    return_invoice_id: row.return_invoice_id ?? null,
    return_invoice_number: row.return_invoice_number ?? null,
    return_invoice_status: row.return_invoice_status ?? null,
    return_invoice_amount: row.return_invoice_amount ?? null,
    ...extra,
  };
}

function mergedRequestPayload(base: any, extra: Record<string, any>) {
  return { ...(base && typeof base === "object" ? base : {}), ...extra };
}

async function completeExistingReturnInvoiceRequest(locked: FiscalActionRequest, audit: FiscalAudit, requestPayload: any) {
  if (audit.return_invoice_id) {
    const candidate = await loadCandidate(locked.case_key);
    const stockLaunchPlan = resolveReturnStockLaunchPlan(locked, candidate);
    requestPayload = mergedRequestPayload(requestPayload, { return_stock_launch_plan: stockLaunchPlan });

    const currentNfe = await fetchBlingNfeById(String(audit.return_invoice_id)).catch(() => audit.return_invoice_raw ?? null);
    if (currentNfe) {
      let finalNfe = currentNfe;
      let sendResponse: { data?: { xml?: string } } | null = null;
      let sefazSent = false;
      let sefazPolling: { attempts: number; settled: boolean } | null = null;
      let stockLaunch: any = null;

      if (RETURN_NFE_SEND_TO_SEFAZ_ENABLED && isBlingNfeWaitingForSefazResult(currentNfe)) {
        sendResponse = await sendBlingNfeToSefaz(String(audit.return_invoice_id));
        sefazSent = true;
        const polling = await waitForBlingNfeSefazResult(String(audit.return_invoice_id));
        finalNfe = polling.nfe;
        sefazPolling = {
          attempts: polling.attempts,
          settled: polling.settled,
        };
      }

      const returnSummary = invoiceSummaryFromNfe(finalNfe);
      const decisionStatus = decisionForReturnInvoiceNfe(finalNfe);
      const operationStatus = operationStatusForReturnInvoiceNfe(finalNfe);
      const errorMessage = returnInvoiceNfeError(finalNfe);

      if (!isBlingNfeCancelled(finalNfe) && !isBlingNfeFinalFailure(finalNfe)) {
        stockLaunch = await launchReturnInvoiceStock(String(audit.return_invoice_id), stockLaunchPlan);
      }

      const saved = await saveAuditUpdate(locked.case_key, {
        decision_status: decisionStatus,
        needs_manual_review: decisionStatus === "return_invoice_emit_error",
        return_invoice_id: returnSummary.id ?? audit.return_invoice_id,
        return_invoice_number: returnSummary.number ?? audit.return_invoice_number ?? null,
        return_invoice_series: returnSummary.series ?? audit.return_invoice_series ?? null,
        return_invoice_key: returnSummary.key,
        return_invoice_status: returnSummary.status,
        return_invoice_issued_at: returnSummary.issuedAt,
        return_invoice_amount: returnSummary.amount ?? audit.return_invoice_amount ?? null,
        return_invoice_raw: finalNfe,
        bling_lookup_payload: mergeBlingLookupPayload(audit, {
          existing_return_invoice_checked_at: new Date().toISOString(),
          existing_return_invoice_send_response: sendResponse ? compactNfeSendResponse(sendResponse) : null,
          existing_return_invoice_sefaz_polling: sefazPolling,
          existing_return_invoice_sefaz_sent: sefazSent,
          existing_return_invoice_stock_launch_plan: stockLaunchPlan,
          existing_return_invoice_stock_launch: stockLaunch,
        }),
        last_emit_error: errorMessage,
      });

      const responsePayload = returnInvoiceResponseSummary(saved, {
        existing: true,
        status: operationStatus,
        sefaz_sent: sefazSent,
        sefaz_polling: sefazPolling,
        send_response: sendResponse ? compactNfeSendResponse(sendResponse) : null,
        stock_launch: stockLaunch,
      });
      const requestStatus = decisionStatus === "return_invoice_emit_error" ? "failed" : "succeeded";
      await insertActionLog(locked, requestStatus, {
        idempotency_key: `${locked.id}:existing-return-nfe:${audit.return_invoice_id}`,
        request_payload: requestPayload,
        response_payload: responsePayload,
        error_message: errorMessage,
      });
      await completeRequest(locked.id, requestStatus, { response_payload: responsePayload, error_message: errorMessage });
      return { request: locked, status: requestStatus, error: errorMessage ?? undefined };
    }
  }

  const responsePayload = returnInvoiceResponseSummary(audit, {
    skipped: true,
    reason: "NF de entrada/devolucao ja vinculada na auditoria",
  });
  await insertActionLog(locked, "succeeded", {
    idempotency_key: `${locked.case_key}:create_return_nfe:existing:${audit.return_invoice_id}`,
    request_payload: requestPayload,
    response_payload: responsePayload,
  });
  await completeRequest(locked.id, "succeeded", { response_payload: responsePayload, error_message: null });
  return { request: locked, status: "succeeded" };
}

async function recoverReturnInvoiceAfterCreateError(locked: FiscalActionRequest, message: string) {
  try {
    const audit = await reAuditCase(locked.case_key);
    if (auditHasReturnInvoiceNotCancelled(audit)) {
      return audit;
    }
  } catch (error) {
    console.error(`  ERRO ${locked.case_key}: recuperacao de devolucao falhou: ${error instanceof Error ? error.message : String(error)}`);
  }
  await saveAuditUpdate(locked.case_key, {
    decision_status: "return_invoice_emit_error",
    needs_manual_review: true,
    last_emit_attempt_at: new Date().toISOString(),
    last_emit_error: message,
  });
  return null;
}

async function processCreateReturnInvoiceRequest(locked: FiscalActionRequest, dryRun: boolean, audited?: FiscalAudit) {
  validateReturnInvoiceAction(locked);

  let audit = await loadAuditForCreateReturnInvoice(locked, audited);
  const effectiveDryRun = dryRun || !RETURN_NFE_CREATE_ENABLED;
  let requestPayload = returnInvoiceRequestPayload(locked, audit, effectiveDryRun);

  if (auditHasReturnInvoiceNotCancelled(audit)) {
    return completeExistingReturnInvoiceRequest(locked, audit, requestPayload);
  }

  const nonEmissionReason = nonEmissionResolutionReason(audit);
  if (nonEmissionReason) {
    const responsePayload = returnInvoiceResponseSummary(audit, {
      skipped: true,
      reason: nonEmissionReason,
    });
    await insertActionLog(locked, "succeeded", {
      idempotency_key: `${locked.id}:emit-skipped:${audit.decision_status}`,
      request_payload: requestPayload,
      response_payload: responsePayload,
    });
    await completeRequest(locked.id, "succeeded", { response_payload: responsePayload, error_message: null });
    return { request: locked, status: "succeeded" };
  }

  if (!FISCAL_RETURN_NFE_EMISSION_ENABLED && returnInvoiceActionEligible(audit)) {
    const responsePayload = returnInvoiceResponseSummary(audit, {
      cancelled: true,
      emission_disabled: true,
      reason: "Emissao automatica de NF de entrada/devolucao desativada; worker limitado a reauditoria e evidencias.",
    });
    await insertActionLog(locked, "cancelled", {
      idempotency_key: `${locked.id}:return-nfe-emission-disabled`,
      request_payload: requestPayload,
      response_payload: responsePayload,
    });
    await completeRequest(locked.id, "cancelled", { response_payload: responsePayload, error_message: null });
    return { request: locked, status: "cancelled" };
  }

  if (returnLookupIncompleteWithoutActiveInvoice(audit)) {
    const lookup = audit.bling_lookup_payload?.referenced_return_lookup ?? null;
    const message = "Busca profunda de NF de entrada/devolucao ainda em andamento; a solicitacao continuara no proximo ciclo";
    const saved = await saveAuditUpdate(locked.case_key, {
      decision_status: "needs_return_invoice",
      needs_manual_review: false,
      last_emit_attempt_at: new Date().toISOString(),
      last_emit_error: null,
    });
    const responsePayload = returnInvoiceResponseSummary(saved, {
      deferred: true,
      reason: message,
      referenced_return_lookup: lookup,
    });
    await insertActionLog(locked, "deferred", {
      idempotency_key: `${locked.id}:return-lookup-progress:${lookup?.scanned ?? 0}:${lookup?.reason ?? "incomplete"}`,
      request_payload: requestPayload,
      response_payload: responsePayload,
    });
    await requeueRequest(locked.id, {
      response_payload: responsePayload,
      created_at: delayedRetryCreatedAt(FISCAL_RETURN_LOOKUP_RETRY_MINUTES),
    });
    return { request: locked, status: "queued" };
  }

  if (!returnInvoiceActionEligible(audit)) {
    throw new Error(`Pedido nao esta elegivel para NF de devolucao no status fiscal ${audit.decision_status}`);
  }

  const candidate = await loadCandidate(locked.case_key);
  let original: any;
  let usedMeliSynthesis = false;
  if (isMeliFullSynthesisEligible(audit, candidate)) {
    // ML Full path: Meli emitted the sale NF outside Bling. We verified via
    // ML API there's no return invoice, so build a synthetic Bling-shaped
    // original from the ML data we cached, then proceed through the normal
    // return-NF emission flow.
    original = meliInvoiceToBlingOriginalShape(audit, candidate);
    usedMeliSynthesis = !!original;
  } else {
    original = audit.original_invoice_raw ?? (audit.original_invoice_id ? await fetchBlingNfeById(String(audit.original_invoice_id)) : null);
  }
  const nowIso = new Date().toISOString();
  const originalBlock = usedMeliSynthesis ? null : nonAuthorizedOriginalBlock(original);
  if (originalBlock) {
    const summary = original
      ? invoiceSummaryFromNfe(original)
      : { id: null, number: null, series: null, key: null, status: null, issuedAt: null, amount: null };
    const saved = await saveAuditUpdate(locked.case_key, {
      decision_status: originalBlock.decision_status,
      needs_manual_review: false,
      original_invoice_id: summary.id ?? audit.original_invoice_id ?? null,
      original_invoice_number: summary.number ?? audit.original_invoice_number ?? null,
      original_invoice_series: summary.series ?? audit.original_invoice_series ?? null,
      original_invoice_key: summary.key ?? audit.original_invoice_key ?? null,
      original_invoice_status: summary.status ?? audit.original_invoice_status ?? null,
      original_invoice_issued_at: summary.issuedAt ?? null,
      original_invoice_amount: summary.amount ?? audit.original_invoice_amount ?? null,
      original_invoice_raw: original ?? audit.original_invoice_raw ?? null,
      original_invoice_can_cancel: false,
      last_emit_attempt_at: nowIso,
      last_emit_error: null,
      bling_lookup_payload: mergeBlingLookupPayload(audit, {
        original_invoice_not_authorized_blocked_at: nowIso,
        original_invoice_not_authorized_reason: originalBlock.reason,
      }),
    });
    const responsePayload = returnInvoiceResponseSummary(saved, {
      skipped: true,
      reason: originalBlock.reason,
    });
    await insertActionLog(locked, "succeeded", {
      idempotency_key: `${locked.id}:emit-skipped:${originalBlock.decision_status}`,
      request_payload: requestPayload,
      response_payload: responsePayload,
    });
    await completeRequest(locked.id, "succeeded", { response_payload: responsePayload, error_message: null });
    return { request: locked, status: "succeeded" };
  }

  const attempts = Number(audit.emission_attempts ?? 0) + 1;
  const { payload, nature, returnItemsCount } = await buildReturnInvoicePayload(locked.marketplace_order_id, candidate, audit, original);
  const stockLaunchPlan = resolveReturnStockLaunchPlan(locked, candidate);
  const lookupPayload = mergeBlingLookupPayload(audit, {
    return_invoice_payload: payload,
    return_nature_operation_id: nature.id,
    return_nature_operation_source: nature.source,
    return_items_count: returnItemsCount,
    return_stock_launch_plan: stockLaunchPlan,
    return_payload_prepared_at: nowIso,
  });

  audit = await saveAuditUpdate(locked.case_key, {
    return_nature_operation_id: nature.id,
    bling_lookup_payload: lookupPayload,
    last_emit_attempt_at: nowIso,
    last_emit_error: null,
    emission_attempts: attempts,
  });
  requestPayload = mergedRequestPayload(returnInvoiceRequestPayload(locked, audit, effectiveDryRun), { return_stock_launch_plan: stockLaunchPlan });

  if (effectiveDryRun) {
    const responsePayload = returnInvoiceResponseSummary(audit, {
      dry_run: true,
      reason: RETURN_NFE_CREATE_ENABLED ? "dry_run solicitado" : "Emissao de NF de entrada/devolucao esta desligada",
      would_call: "POST /nfe",
      would_launch_stock: BLING_RETURN_STOCK_LAUNCH_ENABLED,
      stock_launch_plan: stockLaunchPlan,
      nature,
      items_count: Array.isArray(payload.itens) ? payload.itens.length : 0,
      return_items_count: returnItemsCount,
      series: payload.serie ?? null,
    });
    await insertActionLog(locked, "dry_run", {
      idempotency_key: `${locked.id}:create-return-dry-run`,
      request_payload: requestPayload,
      response_payload: responsePayload,
    });
    await completeRequest(locked.id, "dry_run", { response_payload: responsePayload, error_message: null });
    return { request: locked, status: "dry_run" };
  }

  const lockedAudit = await acquireReturnInvoiceEmissionLock(locked.case_key, nowIso, attempts);
  if (!lockedAudit) {
    const currentAudit = await loadAudit(locked.case_key);
    if (auditHasReturnInvoiceNotCancelled(currentAudit)) {
      return completeExistingReturnInvoiceRequest(locked, currentAudit, requestPayload);
    }
    throw new Error(`Pedido nao esta mais elegivel para emissao no status fiscal ${currentAudit.decision_status}`);
  }

  let created: { data?: any } | null = null;
  let createdId: string | null = null;

  try {
    created = await blingRequest<{ data?: any }>("/nfe", { method: "POST", body: payload });
    createdId = created?.data?.id ? String(created.data.id) : null;
    if (!createdId) throw new Error("Bling nao retornou o ID da NF de devolucao criada");

    await saveAuditUpdate(locked.case_key, {
      decision_status: "return_invoice_created",
      needs_manual_review: false,
      return_invoice_id: createdId,
      return_invoice_number: created?.data?.numero ? String(created.data.numero) : null,
      return_invoice_series: created?.data?.serie ? String(created.data.serie) : null,
      return_nature_operation_id: nature.id,
      return_invoice_raw: created?.data ?? null,
      bling_lookup_payload: mergeBlingLookupPayload(lockedAudit, {
        ...lookupPayload,
        return_invoice_create_response: created,
        return_invoice_created_at: new Date().toISOString(),
      }),
      last_emit_attempt_at: nowIso,
      last_emit_error: null,
      emission_attempts: attempts,
    });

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
      sefazPolling = {
        attempts: polling.attempts,
        settled: polling.settled,
      };
    }

    const returnSummary = invoiceSummaryFromNfe(currentNfe);
    const decisionStatus = decisionForReturnInvoiceNfe(currentNfe);
    const operationStatus = operationStatusForReturnInvoiceNfe(currentNfe);
    const errorMessage = returnInvoiceNfeError(currentNfe);

    if (!isBlingNfeCancelled(currentNfe) && !isBlingNfeFinalFailure(currentNfe)) {
      stockLaunch = await launchReturnInvoiceStock(createdId, stockLaunchPlan);
    }

    const saved = await saveAuditUpdate(locked.case_key, {
      decision_status: decisionStatus,
      needs_manual_review: decisionStatus === "return_invoice_emit_error",
      return_invoice_id: returnSummary.id ?? createdId,
      return_invoice_number: returnSummary.number ?? created?.data?.numero ?? null,
      return_invoice_series: returnSummary.series ?? created?.data?.serie ?? null,
      return_invoice_key: returnSummary.key,
      return_invoice_status: returnSummary.status,
      return_invoice_issued_at: returnSummary.issuedAt,
      return_invoice_amount: returnSummary.amount,
      return_nature_operation_id: nature.id,
      return_invoice_raw: currentNfe ?? created?.data ?? null,
      bling_lookup_payload: mergeBlingLookupPayload(lockedAudit, {
        ...lookupPayload,
        return_invoice_create_response: created,
        return_invoice_created_at: new Date().toISOString(),
        return_invoice_send_response: sendResponse ? compactNfeSendResponse(sendResponse) : null,
        return_invoice_sent_at: sefazSent ? new Date().toISOString() : null,
        return_invoice_sefaz_polling: sefazPolling,
        sefaz_sent: sefazSent,
        sefaz_ignored_current_phase: !sefazSent,
        return_stock_launch_plan: stockLaunchPlan,
        return_stock_launch: stockLaunch,
      }),
      last_emit_attempt_at: nowIso,
      last_emit_error: errorMessage,
      emission_attempts: attempts,
    });

    const responsePayload = returnInvoiceResponseSummary(saved, {
      status: operationStatus,
      sefaz_sent: sefazSent,
      sefaz_ignored_current_phase: !sefazSent,
      sefaz_polling: sefazPolling,
      create_response_id: createdId,
      send_response: sendResponse ? compactNfeSendResponse(sendResponse) : null,
      stock_launch: stockLaunch,
    });
    const requestStatus = decisionStatus === "return_invoice_emit_error" ? "failed" : "succeeded";
    await insertActionLog(locked, requestStatus, {
      idempotency_key: `${locked.case_key}:create_return_nfe:${createdId}`,
      request_payload: requestPayload,
      response_payload: responsePayload,
      error_message: errorMessage,
    });
    await completeRequest(locked.id, requestStatus, { response_payload: responsePayload, error_message: errorMessage });
    return { request: locked, status: requestStatus, error: errorMessage ?? undefined };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (createdId) {
      const stockLaunchFailed = message.includes("/lancar-estoque");
      const currentNfe = await fetchBlingNfeById(createdId).catch(() => created?.data ?? null);
      const summary = invoiceSummaryFromNfe(currentNfe);
      const saved = await saveAuditUpdate(locked.case_key, {
        decision_status: "return_invoice_created",
        needs_manual_review: false,
        return_invoice_id: createdId,
        return_invoice_number: summary.number ?? created?.data?.numero ?? null,
        return_invoice_series: summary.series ?? created?.data?.serie ?? null,
        return_invoice_key: summary.key,
        return_invoice_status: summary.status,
        return_invoice_issued_at: summary.issuedAt,
        return_invoice_amount: summary.amount,
        return_invoice_raw: currentNfe ?? created?.data ?? null,
        bling_lookup_payload: mergeBlingLookupPayload(lockedAudit, {
          ...lookupPayload,
          return_stock_launch_plan: stockLaunchPlan,
          return_stock_launch_error: stockLaunchFailed ? message : null,
        }),
        last_emit_attempt_at: nowIso,
        last_emit_error: message,
        emission_attempts: attempts,
      });
      const responsePayload = returnInvoiceResponseSummary(saved, {
        status: "created",
        warning: message,
        create_response_id: createdId,
      });
      const requestStatus = stockLaunchFailed ? "failed" : "succeeded";
      await insertActionLog(locked, requestStatus, {
        idempotency_key: `${locked.case_key}:create_return_nfe:${createdId}`,
        request_payload: requestPayload,
        response_payload: responsePayload,
        error_message: message,
      });
      await completeRequest(locked.id, requestStatus, { response_payload: responsePayload, error_message: message });
      return { request: locked, status: requestStatus, error: stockLaunchFailed ? message : undefined };
    }

    const recovered = await recoverReturnInvoiceAfterCreateError(locked, message);
    if (recovered) {
      const responsePayload = returnInvoiceResponseSummary(recovered, {
        recovered_after_error: true,
        recovery_error: message,
      });
      await insertActionLog(locked, "succeeded", {
        idempotency_key: `${locked.case_key}:create_return_nfe:recovered:${recovered.return_invoice_id}`,
        request_payload: requestPayload,
        response_payload: responsePayload,
      });
      await completeRequest(locked.id, "succeeded", { response_payload: responsePayload, error_message: null });
      return { request: locked, status: "succeeded" };
    }

    throw error;
  }
}

async function processCancelOriginalNfeRequest(locked: FiscalActionRequest, dryRun: boolean) {
  const audit = await loadAudit(locked.case_key);
  const justification = validateCancelOriginal(locked, audit);
  const idempotencyKey = dryRun
    ? `${locked.id}:dry-run`
    : `${locked.case_key}:cancel_original_nfe:${audit.original_invoice_id}`;
  const requestPayload = {
    case_key: locked.case_key,
    original_invoice_id: audit.original_invoice_id,
    original_invoice_number: audit.original_invoice_number,
    justification,
    dry_run: dryRun,
  };

  if (dryRun) {
    const responsePayload = {
      dry_run: true,
      transport: BLING_CANCEL_NFE_TRANSPORT,
      would_call:
        BLING_CANCEL_NFE_TRANSPORT === "web"
          ? `${BLING_WEB_BASE_URL}/services/notas.fiscais.server.php?f=getEnvelopeCancelamento -> cancelarNFe`
          : cancelPath(String(audit.original_invoice_id)),
      method: BLING_CANCEL_NFE_TRANSPORT === "web" ? "POST" : BLING_CANCEL_NFE_METHOD,
    };
    await insertActionLog(locked, "dry_run", { idempotency_key: idempotencyKey, request_payload: requestPayload, response_payload: responsePayload });
    await completeRequest(locked.id, "dry_run", { response_payload: responsePayload, error_message: null });
    return { request: locked, status: "dry_run" };
  }

  if (!BLING_CANCEL_NFE_ENABLED) {
    throw new Error("BLING_CANCEL_NFE_ENABLED must be true to execute cancellation");
  }

  const cancelResponsePayload = await executeBlingNfeCancellation(String(audit.original_invoice_id), justification);

  await sleep(BLING_REQUEST_GAP_MS);
  const currentNfe = await fetchBlingNfeById(String(audit.original_invoice_id));
  const responsePayload = {
    cancel_response: cancelResponsePayload,
    final_validation: {
      source: "bling_api_v3_nfe_by_id",
      checked_at: new Date().toISOString(),
      confirmation: nfeConfirmationPayload(currentNfe),
    },
  };

  if (!isBlingNfeCancelled(currentNfe)) {
    const status = blingNfeStatusLabel(currentNfe?.situacao) ?? "desconhecido";
    const errorMessage = `Bling nao confirmou o cancelamento da NF original (status atual: ${status})`;
    await insertActionLog(locked, "failed", {
      idempotency_key: `${locked.id}:not-confirmed`,
      request_payload: requestPayload,
      response_payload: responsePayload,
      error_message: errorMessage,
    });
    await completeRequest(locked.id, "failed", { response_payload: responsePayload, error_message: errorMessage });
    return { request: locked, status: "failed", error: errorMessage };
  }

  await insertActionLog(locked, "succeeded", { idempotency_key: idempotencyKey, request_payload: requestPayload, response_payload: responsePayload });
  await completeRequest(locked.id, "succeeded", { response_payload: responsePayload, error_message: null });
  await getSupabase()
    .from("fiscal_cancellation_audits")
    .update({
      decision_status: "original_invoice_cancelled",
      original_invoice_status: blingNfeStatusLabel(currentNfe?.situacao) ?? "Cancelada",
      original_invoice_can_cancel: false,
      last_emit_attempt_at: new Date().toISOString(),
      last_emit_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("case_key", locked.case_key);
  return { request: locked, status: "succeeded" };
}

async function processResolveFiscalCaseRequest(locked: FiscalActionRequest, dryRun: boolean) {
  const audit = await reAuditCase(locked.case_key);

  if (auditHasReturnInvoiceNotCancelled(audit)) {
    const responsePayload = returnInvoiceResponseSummary(audit, {
      audited: true,
      dry_run: dryRun,
      emission_disabled: !FISCAL_RETURN_NFE_EMISSION_ENABLED,
      has_active_return_invoice: true,
      reason: "NF de entrada/devolucao ja localizada na auditoria",
    });
    await insertActionLog(locked, "succeeded", {
      idempotency_key: `${locked.id}:resolve-audit:${audit.decision_status}:${audit.return_invoice_id ?? "no-return"}`,
      request_payload: locked.request_payload,
      response_payload: responsePayload,
    });
    await completeRequest(locked.id, "succeeded", { response_payload: responsePayload, error_message: null });
    return { request: locked, status: "succeeded" };
  }

  if (returnInvoiceActionEligible(audit)) {
    const responsePayload = returnInvoiceResponseSummary(audit, {
      audited: true,
      dry_run: dryRun,
      continuing_to_emission: true,
      reason: "Caso auditado e elegivel; seguindo para emissao fiscal automatica",
    });
    await insertActionLog(locked, "succeeded", {
      idempotency_key: `${locked.id}:resolve-audit-ready:${audit.decision_status}:${audit.return_invoice_id ?? "no-return"}`,
      request_payload: locked.request_payload,
      response_payload: responsePayload,
    });
    return processCreateReturnInvoiceRequest(locked, dryRun, audit);
  }

  const responsePayload = returnInvoiceResponseSummary(audit, {
    audited: true,
    dry_run: dryRun,
    emission_disabled: !FISCAL_RETURN_NFE_EMISSION_ENABLED,
    has_active_return_invoice: false,
    needs_follow_up: false,
    reason: `Status fiscal ${audit.decision_status} nao requer emissao automatica apos auditoria`,
  });
  await insertActionLog(locked, "succeeded", {
    idempotency_key: `${locked.id}:resolve-audit:${audit.decision_status}:${audit.return_invoice_id ?? "no-return"}`,
    request_payload: locked.request_payload,
    response_payload: responsePayload,
  });
  await completeRequest(locked.id, "succeeded", { response_payload: responsePayload, error_message: null });
  return { request: locked, status: "succeeded" };
}

function isTransientBlingFiscalError(message: string) {
  const normalized = normalizeText(message);
  return (
    message.includes("Bling API error 429") ||
    message.includes("Bling API error 500") ||
    message.includes("Bling API error 504") ||
    normalized.includes("gateway timeout") ||
    normalized.includes("limite de requisicoes atingido") ||
    normalized.includes("bling_rate_limited_recheck_pending") ||
    normalized.includes("status fiscal error")
  );
}

function delayedRetryCreatedAt(minutes = 10) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

async function processRequest(request: FiscalActionRequest, dryRun: boolean) {
  const locked = await lockRequest(request.id);
  if (!locked) return null;

  if (locked.action === "resolve_fiscal_case") {
    return processResolveFiscalCaseRequest(locked, dryRun);
  }

  if (locked.action === "create_return_nfe") {
    return processCreateReturnInvoiceRequest(locked, dryRun);
  }

  return processCreateReturnInvoiceRequest({ ...locked, action: "create_return_nfe" }, dryRun);
}

export async function run(body: ActionBody = {}): Promise<void> {
  const health = createSyncHealth("fiscal-cancellations-actions");
  const dryRun = body.dry_run !== false;

  try {
    if (!body.request_id) await requeueStaleProcessingRequests();
    const requests = await loadQueuedRequests(body);
    health.expected = requests.length;
    console.log(`Fiscal actions: ${requests.length} solicitacao(oes), dryRun=${dryRun}`);

    for (const request of requests) {
      try {
        const result = await processRequest(request, dryRun);
        if (result) {
          if (result.status === "failed") {
            const error = (result as { error?: string }).error ?? result.status;
            health.failed += 1;
            health.errors.push(`${request.id}: ${error}`);
            console.error(`  ERRO ${request.case_key} -> ${result.status}`);
          } else {
            health.synced += 1;
            console.log(`  OK ${request.case_key} -> ${result.status}`);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (isTransientBlingFiscalError(message)) {
          const retryAfterMinutes = 30;
          const responsePayload = {
            deferred: true,
            reason: "Erro temporario/limite do Bling durante auditoria fiscal; solicitacao reagendada",
            retry_after_minutes: retryAfterMinutes,
            error_message: message,
          };
          health.synced += 1;
          console.warn(`  ADIADO ${request.id}: ${message}`);
          await insertActionLog(request, "deferred", {
            idempotency_key: `${request.id}:deferred:${Date.now()}`,
            request_payload: request.request_payload,
            response_payload: responsePayload,
            error_message: message,
          });
          await requeueRequest(request.id, {
            response_payload: responsePayload,
            created_at: delayedRetryCreatedAt(retryAfterMinutes),
          });
          continue;
        }

        health.failed += 1;
        health.errors.push(`${request.id}: ${message}`);
        console.error(`  ERRO ${request.id}: ${message}`);
        await insertActionLog(request, "failed", {
          idempotency_key: `${request.id}:failed`,
          request_payload: request.request_payload,
          error_message: message,
        });
        await completeRequest(request.id, "failed", { error_message: message });
      }
    }

    health.metadata = { limit: body.limit ?? 10, request_id: body.request_id ?? null, dry_run: dryRun };
    await logSyncHealth(health);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    health.errors.push(message);
    await logSyncHealth(health);
    throw error;
  }
}
