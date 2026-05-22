import { getSupabase } from "../shared/supabase.js";
import { createSyncHealth, logSyncHealth, isTimeLimitExceeded } from "../shared/sync-health.js";

const BLING_API_BASE_URL = (process.env.BLING_API_BASE_URL || "https://api.bling.com.br/Api/v3").replace(/\/$/, "");
const BLING_AUTH_BASE_URL = (process.env.BLING_AUTH_BASE_URL || "https://www.bling.com.br/Api/v3").replace(/\/$/, "");
const BLING_CLIENT_ID = process.env.BLING_CLIENT_ID || "";
const BLING_CLIENT_SECRET = process.env.BLING_CLIENT_SECRET || "";
const BLING_BASIC_AUTH = process.env.BLING_BASIC_AUTH || "";
const ACCESS_TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_REFRESH_TOKEN_TTL_MS = 29 * 24 * 60 * 60 * 1000;

function positiveInt(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

const BLING_REQUEST_GAP_MS = Math.max(1000, positiveInt(process.env.BLING_REQUEST_GAP_MS, 1200));
const BLING_RATE_LIMIT_MAX_RETRIES = positiveInt(process.env.BLING_RATE_LIMIT_MAX_RETRIES, 8);
const BLING_RATE_LIMIT_RETRY_BASE_MS = positiveInt(process.env.BLING_RATE_LIMIT_RETRY_BASE_MS, 3000);
const BLING_RETURN_LOOKUP_MAX_PAGES = positiveInt(process.env.BLING_RETURN_LOOKUP_MAX_PAGES, 10);
const BLING_RETURN_LOOKUP_MAX_DAYS = positiveInt(process.env.BLING_RETURN_LOOKUP_MAX_DAYS, 45);
const BLING_RETURN_LOOKUP_TIMEOUT_MS = positiveInt(process.env.BLING_RETURN_LOOKUP_TIMEOUT_MS, 25000);
const BLING_RETURN_LOOKUP_CACHE_TTL_HOURS = positiveInt(process.env.BLING_RETURN_LOOKUP_CACHE_TTL_HOURS, 72);
const BLING_NFE_CANCEL_DEADLINE_HOURS = positiveInt(process.env.BLING_NFE_CANCEL_DEADLINE_HOURS, 24);

let nextBlingRequestAt = 0;

type BlingTokenRow = {
  id: string;
  access_token?: string | null;
  refresh_token: string;
  token_type?: string | null;
  scope?: string | null;
  access_token_expires_at?: string | null;
  refresh_token_expires_at?: string | null;
  raw_json?: any;
};

type AuditBody = {
  limit?: number;
  from?: string;
  to?: string;
  marketplace?: string;
  case_key?: string;
  deep_return_lookup?: boolean;
  prefer_unaudited?: boolean;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitBlingTurn() {
  const waitMs = Math.max(0, nextBlingRequestAt - Date.now());
  if (waitMs > 0) await sleep(waitMs);
  nextBlingRequestAt = Date.now() + BLING_REQUEST_GAP_MS;
}

function assertBlingCredentials() {
  if (!BLING_BASIC_AUTH && (!BLING_CLIENT_ID || !BLING_CLIENT_SECRET)) {
    throw new Error("Missing BLING_BASIC_AUTH or BLING_CLIENT_ID/BLING_CLIENT_SECRET");
  }
}

function basicAuthHeader() {
  assertBlingCredentials();
  if (BLING_BASIC_AUTH) return `Basic ${BLING_BASIC_AUTH}`;
  return `Basic ${Buffer.from(`${BLING_CLIENT_ID}:${BLING_CLIENT_SECRET}`, "utf8").toString("base64")}`;
}

function compactErrorBody(data: any, fallback: string) {
  if (!data) return fallback;
  if (typeof data === "string") {
    return data.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || fallback;
  }
  return String(data?.message ?? data?.error?.message ?? data?.error?.description ?? data?.error ?? fallback);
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

async function postToken(body: URLSearchParams) {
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
  if (!response.ok) {
    throw new Error(`Bling OAuth error ${response.status}: ${compactErrorBody(data, response.statusText)}`);
  }
  if (!data.access_token || !data.refresh_token) {
    throw new Error("Bling OAuth response missing access_token/refresh_token");
  }
  return data;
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
  return saveBlingToken(await postToken(body));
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

async function blingRequest<T>(path: string): Promise<T> {
  let token = await getBlingAccessToken();
  let refreshedAfterUnauthorized = false;

  for (let attempt = 0; attempt <= BLING_RATE_LIMIT_MAX_RETRIES; attempt += 1) {
    await waitBlingTurn();
    const response = await fetch(`${BLING_API_BASE_URL}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        "enable-jwt": "1",
      },
    });

    if (response.status === 401 && !refreshedAfterUnauthorized) {
      const row = await loadBlingToken();
      const refreshed = await refreshBlingToken(row.refresh_token);
      token = refreshed.access_token;
      refreshedAfterUnauthorized = true;
      continue;
    }

    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (response.status === 429 && attempt < BLING_RATE_LIMIT_MAX_RETRIES) {
      const waitMs = retryAfterMs(response, data, attempt);
      nextBlingRequestAt = Math.max(nextBlingRequestAt, Date.now() + waitMs);
      await sleep(waitMs);
      continue;
    }
    if (!response.ok) {
      throw new Error(`Bling API error ${response.status} on ${path}: ${compactErrorBody(data, response.statusText)}`);
    }
    return data as T;
  }

  throw new Error("Bling API error 429: limite de requisicoes atingido");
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

function parseBlingDate(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.startsWith("0000-00-00")) return null;
  const date = new Date(raw.includes("T") ? raw : `${raw.replace(" ", "T")}-03:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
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

function isBlingNfeAuthorized(nfe: any) {
  return [5, 6, 7].includes(Number(nfe?.situacao));
}

function isBlingNfeCancelled(nfe: any) {
  return Number(nfe?.situacao) === 2;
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

async function listBlingNfesByOrderId(orderId: string, type?: number) {
  const query = new URLSearchParams({ pagina: "1", limite: "100", numeroLoja: orderId });
  if (type !== undefined) query.set("tipo", String(type));
  const list = await blingRequest<{ data?: any[] }>(`/nfe?${query.toString()}`);
  return list?.data ?? [];
}

async function fetchBlingNfeById(id: string) {
  const detail = await blingRequest<{ data?: any }>(`/nfe/${encodeURIComponent(id)}`);
  return detail?.data ?? null;
}

async function findBlingNfesByOrderId(orderId: string) {
  const rows: any[] = [];
  const known = new Set<string>();
  for (const type of [undefined, 1, 0] as Array<number | undefined>) {
    const listed = await listBlingNfesByOrderId(orderId, type);
    for (const row of listed) {
      const id = row?.id ? String(row.id) : "";
      if (id && known.has(id)) continue;
      if (id) known.add(id);
      rows.push(row);
    }
  }

  const details: any[] = [];
  for (const row of rows) {
    const id = row?.id ? String(row.id) : "";
    if (!id) continue;
    const detail = await fetchBlingNfeById(id);
    if (detail) details.push(detail);
  }

  return details.filter((nfe) => {
    const nfeOrderId = String(nfe?.numeroPedidoLoja ?? "");
    return !nfeOrderId || nfeOrderId === orderId;
  });
}

function pickOriginalInvoice(nfes: any[]) {
  const originals = nfes.filter((nfe) => Number(nfe?.tipo) === 1);
  return originals.find(isBlingNfeAuthorized) ?? originals.find((nfe) => !isBlingNfeCancelled(nfe)) ?? originals[0] ?? null;
}

function pickReturnInvoice(nfes: any[], originalInvoiceId: string | null) {
  const returns = nfes.filter((nfe) => Number(nfe?.tipo) === 0 && String(nfe?.id ?? "") !== String(originalInvoiceId ?? ""));
  return returns.find(isBlingNfeAuthorized) ?? returns.find((nfe) => !isBlingNfeCancelled(nfe)) ?? returns[0] ?? null;
}

function collectReferencedDocuments(value: any, out: any[] = []) {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const item of value) collectReferencedDocuments(item, out);
    return out;
  }
  for (const [key, item] of Object.entries(value)) {
    const normalizedKey = normalizeText(key);
    if (normalizedKey.includes("referenci") && normalizedKey.includes("document")) {
      if (Array.isArray(item)) out.push(...item.filter((entry) => entry && typeof entry === "object"));
      else if (item && typeof item === "object") out.push(item);
    }
    collectReferencedDocuments(item, out);
  }
  return out;
}

function nfeReferencesOriginal(nfe: any, original: any) {
  const originalKey = onlyDigits(original?.chaveAcesso);
  const refs = collectReferencedDocuments(nfe);
  if (originalKey && refs.some((ref) => onlyDigits(ref?.chaveAcesso ?? ref?.chave ?? ref?.chaveNFe) === originalKey)) {
    return true;
  }
  if (!originalKey) return false;
  return JSON.stringify({ documentosReferenciados: nfe?.documentosReferenciados, itens: nfe?.itens }).includes(originalKey);
}

function contactMatchesOriginal(nfe: any, original: any) {
  const originalDocument = onlyDigits(original?.contato?.numeroDocumento);
  const returnDocument = onlyDigits(nfe?.contato?.numeroDocumento);
  if (originalDocument && returnDocument && originalDocument === returnDocument) return true;
  const originalContactId = String(original?.contato?.id ?? "");
  const returnContactId = String(nfe?.contato?.id ?? "");
  return Boolean(originalContactId && returnContactId && originalContactId === returnContactId);
}

function hasClearContactConflict(nfe: any, original: any) {
  const originalDocument = onlyDigits(original?.contato?.numeroDocumento);
  const returnDocument = onlyDigits(nfe?.contato?.numeroDocumento);
  if (originalDocument && returnDocument && originalDocument !== returnDocument) return true;
  const originalContactId = String(original?.contato?.id ?? "");
  const returnContactId = String(nfe?.contato?.id ?? "");
  return Boolean(originalContactId && returnContactId && originalContactId !== returnContactId);
}

function hasConflictingOrderId(nfe: any, candidate: any) {
  const nfeOrderId = String(nfe?.numeroPedidoLoja ?? "").trim();
  const candidateOrderId = String(candidate?.marketplace_order_id ?? "").trim();
  return Boolean(nfeOrderId && candidateOrderId && nfeOrderId !== candidateOrderId);
}

function amountsMatch(left: unknown, right: unknown) {
  const leftValue = Number(left ?? 0);
  const rightValue = Number(right ?? 0);
  return Number.isFinite(leftValue) && Number.isFinite(rightValue) && Math.abs(leftValue - rightValue) < 0.01;
}

function nfeItems(nfe: any) {
  return Array.isArray(nfe?.itens) ? nfe.itens : [];
}

function itemSignature(item: any) {
  const product = item?.produto && typeof item.produto === "object" ? item.produto : {};
  const identity = normalizeText(
    product?.codigo ??
      item?.codigo ??
      product?.descricao ??
      item?.descricao ??
      product?.nome ??
      item?.nome ??
      "",
  );
  if (!identity) return "";

  const quantity = Number(item?.quantidade ?? item?.qtde ?? item?.qtd ?? product?.quantidade ?? 0);
  const value = Number(item?.valor ?? item?.valorUnitario ?? item?.preco ?? item?.valorTotal ?? 0);
  const quantityPart = Number.isFinite(quantity) ? quantity.toFixed(4) : "";
  const valuePart = Number.isFinite(value) ? value.toFixed(2) : "";
  return `${identity}:${quantityPart}:${valuePart}`;
}

function itemSetsMatch(leftNfe: any, rightNfe: any) {
  const left = nfeItems(leftNfe).map(itemSignature).filter(Boolean).sort();
  const right = nfeItems(rightNfe).map(itemSignature).filter(Boolean).sort();
  if (!left.length || left.length !== right.length) return false;
  return left.every((signature: string, index: number) => signature === right[index]);
}

function nfeSearchText(nfe: any) {
  return normalizeText(JSON.stringify({
    numeroPedidoLoja: nfe?.numeroPedidoLoja,
    observacoes: nfe?.observacoes,
    documentosReferenciados: nfe?.documentosReferenciados,
    informacoesAdicionais: nfe?.informacoesAdicionais,
    itens: nfe?.itens,
  }));
}

function looksLikeReturnInvoice(nfe: any) {
  const text = nfeSearchText(nfe);
  return text.includes("devol") || Number(nfe?.finalidade) === 4;
}

function dateKeyBrt(value: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function addDaysKey(key: string, days: number) {
  const date = new Date(`${key}T12:00:00-03:00`);
  date.setDate(date.getDate() + days);
  return dateKeyBrt(date);
}

function formatBlingDateTime(date: Date) {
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

function returnLookupDateWindow(candidate: any) {
  const eventAt = candidate?.event_at ? new Date(candidate.event_at) : null;
  const paidAt = candidate?.paid_at ? new Date(candidate.paid_at) : null;
  const start = eventAt && !Number.isNaN(eventAt.getTime())
    ? eventAt
    : paidAt && !Number.isNaN(paidAt.getTime())
      ? paidAt
      : new Date(Date.now() - 120 * 86400000);
  const end = new Date();
  end.setDate(end.getDate() + 1);
  return { start, end };
}

function isReturnInvoiceRelatedToOriginal(nfe: any, original: any, candidate: any) {
  if (Number(nfe?.tipo) !== 0) return false;
  if (hasConflictingOrderId(nfe, candidate)) return false;
  if (nfeReferencesOriginal(nfe, original)) return true;
  if (!contactMatchesOriginal(nfe, original)) return false;
  const text = nfeSearchText(nfe);
  const mentionsOrder = text.includes(String(candidate.marketplace_order_id ?? ""));
  const sameAmount = amountsMatch(nfe?.valorNota, original?.valorNota);
  if (looksLikeReturnInvoice(nfe) && (mentionsOrder || sameAmount)) return true;
  return sameAmount && itemSetsMatch(nfe, original);
}

function originalReferenceIdentifier(original: any) {
  const key = onlyDigits(original?.chaveAcesso);
  if (key) return key;
  const number = String(original?.numero ?? "").trim();
  const series = String(original?.serie ?? "").trim();
  return number && series ? `${number}-${series}` : null;
}

function returnLookupCacheKey(original: any, startKey: string) {
  const id = String(original?.id ?? "").trim();
  const reference = originalReferenceIdentifier(original);
  const identity = id || reference;
  return identity ? `bling-return-lookup:v1:${identity}:${startKey}` : null;
}

async function loadReturnLookupCache(cacheKey: string, endKey: string) {
  const { data, error } = await getSupabase()
    .from("fiscal_return_lookup_cache")
    .select("*")
    .eq("cache_key", cacheKey)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) {
    if (String(error.message).includes("fiscal_return_lookup_cache")) return null;
    throw error;
  }
  if (!data) return null;
  const coversWindow = !data.end_key || String(data.end_key) >= endKey;
  const cached = {
    nfes: Array.isArray(data.found_nfes) ? data.found_nfes : [],
    scanned: Number(data.scanned_count ?? 0),
    pageCount: Number(data.page_count ?? 0),
    nextPage: Math.max(1, Number(data.next_page ?? 1)),
    exhausted: Boolean(data.exhausted),
    reason: data.reason ?? "cache_hit",
    nextStartKey: data.next_start_key ? String(data.next_start_key) : null,
    complete: Boolean(data.found_active_return || (data.exhausted && coversWindow)),
  };
  if (!cached.complete && !cached.nextStartKey) return null;
  return {
    ...cached,
  };
}

async function saveReturnLookupCache(
  cacheKey: string,
  original: any,
  startKey: string,
  nextStartKey: string,
  endKey: string,
  nfes: any[],
  scanned: number,
  pageCount: number,
  nextPage: number,
  exhausted: boolean,
  reason: string | null,
) {
  const expiresAt = new Date(Date.now() + BLING_RETURN_LOOKUP_CACHE_TTL_HOURS * 60 * 60 * 1000).toISOString();
  const { error } = await getSupabase().from("fiscal_return_lookup_cache").upsert({
    cache_key: cacheKey,
    original_invoice_id: original?.id ? String(original.id) : null,
    original_invoice_key: original?.chaveAcesso ? String(original.chaveAcesso) : null,
    start_key: startKey,
    next_start_key: nextStartKey,
    end_key: endKey,
    found_nfes: nfes,
    found_active_return: nfes.some((nfe) => !isBlingNfeCancelled(nfe)),
    exhausted,
    reason,
    scanned_count: scanned,
    page_count: pageCount,
    next_page: Math.max(1, nextPage),
    expires_at: expiresAt,
    updated_at: new Date().toISOString(),
  }, { onConflict: "cache_key" });
  if (error && !String(error.message).includes("fiscal_return_lookup_cache")) throw error;
}

async function findBlingReturnNfesReferencingOriginal(original: any, candidate: any) {
  const { start, end } = returnLookupDateWindow(candidate);
  let currentKey = dateKeyBrt(start);
  const endKey = dateKeyBrt(end);
  const nfes: any[] = [];
  let scanned = 0;
  let pageCount = 0;
  let currentPage = 1;
  let daysScanned = 0;
  const startedAt = Date.now();

  if (!originalReferenceIdentifier(original)) {
    return { nfes, scanned, exhausted: false, reason: "original_invoice_without_reference_identifier" };
  }

  const cacheKey = returnLookupCacheKey(original, currentKey);
  if (cacheKey) {
    const cached = await loadReturnLookupCache(cacheKey, endKey);
    if (cached?.complete) return cached;
    if (cached) {
      nfes.push(...cached.nfes);
      scanned = cached.scanned;
      pageCount = cached.pageCount;
      if (cached.nextStartKey && cached.nextStartKey >= currentKey && cached.nextStartKey <= endKey) {
        currentKey = cached.nextStartKey;
        currentPage = cached.nextPage;
      }
    }
  }

  while (currentKey <= endKey) {
    if (daysScanned >= BLING_RETURN_LOOKUP_MAX_DAYS) {
      if (cacheKey) await saveReturnLookupCache(cacheKey, original, dateKeyBrt(start), currentKey, endKey, nfes, scanned, pageCount, currentPage, false, "max_days_reached");
      return { nfes, scanned, exhausted: false, reason: "max_days_reached" };
    }
    if (Date.now() - startedAt > BLING_RETURN_LOOKUP_TIMEOUT_MS) {
      if (cacheKey) await saveReturnLookupCache(cacheKey, original, dateKeyBrt(start), currentKey, endKey, nfes, scanned, pageCount, currentPage, false, "timeout" );
      return { nfes, scanned, exhausted: false, reason: "timeout" };
    }

    const nextKey = addDaysKey(currentKey, 1);
    const dayStart = new Date(`${currentKey}T00:00:00-03:00`);
    const dayEnd = new Date(`${nextKey}T00:00:00-03:00`);
    dayEnd.setMilliseconds(dayEnd.getMilliseconds() - 1);
    daysScanned += 1;

    const pageLimitForCycle = currentPage + BLING_RETURN_LOOKUP_MAX_PAGES - 1;
    for (let page = currentPage; page <= pageLimitForCycle; page += 1) {
      pageCount += 1;
      const query = new URLSearchParams({
        pagina: String(page),
        limite: "100",
        tipo: "0",
        dataEmissaoInicial: formatBlingDateTime(dayStart),
        dataEmissaoFinal: formatBlingDateTime(dayEnd),
      });
      const list = await blingRequest<{ data?: any[] }>(`/nfe?${query.toString()}`);
      const rows = list?.data ?? [];
      scanned += rows.length;

      for (const row of rows) {
        if (hasClearContactConflict(row, original)) continue;
        const id = row?.id ? String(row.id) : "";
        if (!id) continue;
        const detail = await fetchBlingNfeById(id);
        if (detail && isReturnInvoiceRelatedToOriginal(detail, original, candidate)) nfes.push(detail);
      }

      if (nfes.some((nfe) => !isBlingNfeCancelled(nfe))) {
        if (cacheKey) await saveReturnLookupCache(cacheKey, original, dateKeyBrt(start), nextKey, endKey, nfes, scanned, pageCount, 1, true, "active_return_found");
        return { nfes, scanned, exhausted: true, reason: "active_return_found" };
      }
      if (rows.length < 100) {
        currentPage = 1;
        break;
      }
      if (page === pageLimitForCycle) {
        if (cacheKey) await saveReturnLookupCache(cacheKey, original, dateKeyBrt(start), currentKey, endKey, nfes, scanned, pageCount, page + 1, false, "max_pages_reached");
        return { nfes, scanned, exhausted: false, reason: "max_pages_reached" };
      }
    }

    currentKey = nextKey;
    currentPage = 1;
  }
  if (cacheKey) await saveReturnLookupCache(cacheKey, original, dateKeyBrt(start), currentKey, endKey, nfes, scanned, pageCount, 1, true, "exhausted");
  return { nfes, scanned, exhausted: true, reason: "exhausted" };
}

function decisionForReturnInvoice(nfe: any) {
  if (isBlingNfeCancelled(nfe)) return "return_invoice_cancelled";
  if (isBlingNfeAuthorized(nfe)) return "return_invoice_authorized";
  return "return_invoice_exists";
}

function candidateWithin24h(candidate: any) {
  if (typeof candidate?.within_24h_from_payment === "boolean") return candidate.within_24h_from_payment;
  const paidAt = candidate?.paid_at ? new Date(candidate.paid_at).getTime() : NaN;
  const eventAt = candidate?.event_at ? new Date(candidate.event_at).getTime() : NaN;
  return Number.isFinite(paidAt) && Number.isFinite(eventAt) && eventAt <= paidAt + 24 * 60 * 60 * 1000;
}

function originalCancelDeadlineAt(original: any) {
  const issuedAt = parseBlingDate(original?.dataEmissao ?? original?.dataOperacao);
  if (!issuedAt) return null;
  return new Date(new Date(issuedAt).getTime() + BLING_NFE_CANCEL_DEADLINE_HOURS * 60 * 60 * 1000);
}

function originalCanBeCancelled(original: any) {
  if (!original || !isBlingNfeAuthorized(original) || isBlingNfeCancelled(original)) return false;
  const deadline = originalCancelDeadlineAt(original);
  return Boolean(deadline && Date.now() <= deadline.getTime());
}

function skipExistingReturnLookupForFastTrack(candidate: any) {
  if (String(candidate?.marketplace ?? "") !== "tiktok") return false;
  const eventAt = candidate?.event_at ? new Date(candidate.event_at) : null;
  if (!eventAt || Number.isNaN(eventAt.getTime())) return false;
  const month = dateKeyBrt(eventAt).slice(0, 7);
  return month === "2026-03" || month === "2026-04";
}

function skippedReturnLookupPayload(candidate: any) {
  return {
    skipped: true,
    scanned: 0,
    found: 0,
    exhausted: true,
    reason: "tiktok_mar_apr_user_confirmed_no_existing_return_nfe",
    scope: "tiktok_2026_03_04",
    event_month: candidate?.event_at ? dateKeyBrt(new Date(candidate.event_at)).slice(0, 7) : null,
  };
}

function decisionWithoutReturnInvoice(original: any, _candidate: any) {
  if (!original) return "no_original_invoice_do_not_emit";
  if (isBlingNfeCancelled(original)) return "original_invoice_cancelled";
  if (!isBlingNfeAuthorized(original)) return "no_original_invoice_do_not_emit";
  return "needs_return_invoice";
}

function originalNonEmissionAuditReason(original: any) {
  if (!original) return "NF de saida/original nao localizada no Bling";
  if (isBlingNfeCancelled(original)) return "NF de saida/original cancelada";
  if (!isBlingNfeAuthorized(original)) {
    return "NF de saida/original pendente ou nao autorizada; tratar como nao emitida";
  }
  return null;
}

function isBlingRateLimitError(message: string) {
  const normalized = normalizeText(message);
  return (
    normalized.includes("429") ||
    normalized.includes("500") ||
    normalized.includes("504") ||
    normalized.includes("gateway timeout") ||
    normalized.includes("too_many_requests") ||
    normalized.includes("limite de requisicoes")
  );
}

async function loadExistingAudit(caseKey: string) {
  const { data, error } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .select("last_emit_error,original_invoice_id")
    .eq("case_key", caseKey)
    .maybeSingle();
  if (error) throw error;
  return data as { last_emit_error?: string | null; original_invoice_id?: string | null } | null;
}

async function loadCandidates(body: AuditBody) {
  const limit = Math.min(Math.max(Number(body.limit ?? 10), 1), 200);

  if (body.prefer_unaudited && !body.case_key) {
    const fromIso = body.from ? `${body.from}T00:00:00-03:00` : null;
    const toIso = body.to ? `${body.to}T23:59:59-03:00` : null;
    const { data, error } = await getSupabase().rpc("fiscal_cancellation_unaudited_candidates", {
      p_marketplace: body.marketplace ?? null,
      p_from: fromIso,
      p_to: toIso,
      p_limit: limit,
    });
    if (error) throw error;
    return data ?? [];
  }

  const cappedLimit = Math.min(limit, 100);
  let query = getSupabase()
    .from("fiscal_cancellation_candidates")
    .select("*")
    .eq("requires_bling_audit", true)
    .neq("fiscal_pre_status", "ignored_full")
    .neq("fiscal_pre_status", "ignored_unpaid")
    .order("event_at", { ascending: false })
    .limit(cappedLimit);

  if (body.case_key) query = query.eq("case_key", String(body.case_key));
  if (body.marketplace) query = query.eq("marketplace", String(body.marketplace));
  if (body.from) query = query.gte("event_at", `${body.from}T00:00:00-03:00`);
  if (body.to) query = query.lte("event_at", `${body.to}T23:59:59-03:00`);

  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

async function auditCandidate(candidate: any, deepReturnLookup: boolean) {
  const caseKey = String(candidate.case_key ?? "");
  const orderId = String(candidate.marketplace_order_id ?? "");
  if (!caseKey || !orderId) return null;

  const now = new Date().toISOString();
  const existingAudit = await loadExistingAudit(caseKey);
  const nfes = await findBlingNfesByOrderId(orderId);
  if (existingAudit?.original_invoice_id && !nfes.some((nfe) => String(nfe?.id ?? "") === String(existingAudit.original_invoice_id))) {
    const existingOriginal = await fetchBlingNfeById(String(existingAudit.original_invoice_id));
    if (existingOriginal) nfes.push(existingOriginal);
  }

  const original = pickOriginalInvoice(nfes);
  const originalCancelDeadline = originalCancelDeadlineAt(original);
  const skipExistingReturnLookup = skipExistingReturnLookupForFastTrack(candidate);
  let referencedLookup: null | { nfes: any[]; scanned: number; exhausted: boolean; reason?: string | null } = null;
  if (deepReturnLookup && original && !skipExistingReturnLookup) {
    referencedLookup = await findBlingReturnNfesReferencingOriginal(original, candidate);
    nfes.push(...referencedLookup.nfes);
  }

  const originalSummary = invoiceSummaryFromNfe(original);
  const returned = pickReturnInvoice(nfes, originalSummary.id);
  const returnSummary = invoiceSummaryFromNfe(returned);
  const hadEmitError = Boolean(existingAudit?.last_emit_error);
  const recoveredAfterError = Boolean(hadEmitError && returned && !isBlingNfeCancelled(returned));
  const unresolvedEmitError = Boolean(hadEmitError && !returned);
  const decisionStatus = recoveredAfterError
    ? "return_invoice_recovered_after_error"
    : unresolvedEmitError
      ? "return_invoice_emit_error"
      : returned
        ? decisionForReturnInvoice(returned)
        : decisionWithoutReturnInvoice(original, candidate);

  const row = {
    case_key: caseKey,
    marketplace: candidate.marketplace,
    marketplace_order_id: orderId,
    decision_status: decisionStatus,
    bling_lookup_status: "checked",
    needs_manual_review: decisionStatus === "return_invoice_cancelled" || decisionStatus === "return_invoice_emit_error",
    original_invoice_id: originalSummary.id,
    original_invoice_number: originalSummary.number,
    original_invoice_series: originalSummary.series,
    original_invoice_key: originalSummary.key,
    original_invoice_status: originalSummary.status,
    original_invoice_issued_at: originalSummary.issuedAt,
    original_invoice_amount: originalSummary.amount,
    original_invoice_can_cancel: originalCanBeCancelled(original),
    return_invoice_id: returnSummary.id,
    return_invoice_number: returnSummary.number,
    return_invoice_series: returnSummary.series,
    return_invoice_key: returnSummary.key,
    return_invoice_status: returnSummary.status,
    return_invoice_issued_at: returnSummary.issuedAt,
    return_invoice_amount: returnSummary.amount,
    return_observation: returned ? `NF de entrada localizada via auditoria Bling para o pedido ${orderId}.` : null,
    last_checked_at: now,
    last_error: null,
    last_emit_error: recoveredAfterError ? null : existingAudit?.last_emit_error ?? null,
    updated_at: now,
    bling_lookup_payload: {
      nfe_count: nfes.length,
      within_24h_from_payment: candidateWithin24h(candidate),
      original_non_emission_audit_reason: originalNonEmissionAuditReason(original),
      original_cancel_deadline_hours: BLING_NFE_CANCEL_DEADLINE_HOURS,
      original_cancel_deadline_at: originalCancelDeadline?.toISOString() ?? null,
      original_cancel_deadline_expired: originalCancelDeadline ? Date.now() > originalCancelDeadline.getTime() : null,
      return_invoice_recovered_after_error: recoveredAfterError,
      return_invoice_recovery_pending: unresolvedEmitError,
      referenced_return_lookup: referencedLookup
        ? { scanned: referencedLookup.scanned, found: referencedLookup.nfes.length, exhausted: referencedLookup.exhausted, reason: referencedLookup.reason ?? null }
        : skipExistingReturnLookup && original
          ? skippedReturnLookupPayload(candidate)
          : null,
    },
    original_invoice_raw: original,
    return_invoice_raw: returned,
  };

  const { data, error } = await getSupabase()
    .from("fiscal_cancellation_audits")
    .upsert(row, { onConflict: "case_key" })
    .select("case_key,marketplace,marketplace_order_id,decision_status,return_invoice_id,return_invoice_number")
    .single();
  if (error) throw error;
  return data;
}

export async function run(body: AuditBody = {}): Promise<void> {
  const startTime = Date.now();
  const health = createSyncHealth("fiscal-cancellations-audit");
  const deepReturnLookup = body.deep_return_lookup !== false;

  try {
    const candidates = await loadCandidates(body);
    health.expected = candidates.length;
    console.log(`Fiscal audit: ${candidates.length} candidato(s), deepReturnLookup=${deepReturnLookup}`);

    for (const candidate of candidates) {
      if (isTimeLimitExceeded(startTime, 30 * 60_000)) {
        health.errors.push("timeout_graceful_exit");
        break;
      }

      try {
        const row = await auditCandidate(candidate, deepReturnLookup);
        if (row) {
          health.synced += 1;
          console.log(`  OK ${row.marketplace}:${row.marketplace_order_id} -> ${row.decision_status} ${row.return_invoice_number ?? ""}`);
        }
      } catch (error) {
        health.failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        health.errors.push(`${candidate.case_key}: ${message}`);
        console.error(`  ERRO ${candidate.case_key}: ${message}`);
        const rateLimited = isBlingRateLimitError(message);
        await getSupabase().from("fiscal_cancellation_audits").upsert(
          {
            case_key: candidate.case_key,
            marketplace: candidate.marketplace,
            marketplace_order_id: candidate.marketplace_order_id,
            decision_status: rateLimited ? "bling_rate_limited_recheck_pending" : "error",
            bling_lookup_status: rateLimited ? "rate_limited" : "error",
            needs_manual_review: !rateLimited,
            last_checked_at: new Date().toISOString(),
            last_error: message,
            bling_lookup_payload: {
              recoverable_rate_limit: rateLimited,
            },
            updated_at: new Date().toISOString(),
          },
          { onConflict: "case_key" },
        );
      }
    }

    health.metadata = {
      limit: body.limit ?? 10,
      from: body.from ?? null,
      to: body.to ?? null,
      marketplace: body.marketplace ?? null,
      deep_return_lookup: deepReturnLookup,
    };
    await logSyncHealth(health);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    health.errors.push(message);
    await logSyncHealth(health);
    throw error;
  }
}
