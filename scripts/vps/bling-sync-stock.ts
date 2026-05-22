// Bling stock sync for the SG Hub dashboard.
//
// Pages through Bling's active product list, fetches per-deposit stock balances
// in batches, and upserts the NICHOS deposit physical saldo into `bling_stock`.
// Runs from /opt/sg-sync via the runner; identical auth flow as
// fiscal-cancellations-actions (OAuth tokens in bling_tokens). Logs to
// sync_health_log so the existing health alert pipeline picks it up.
//
// Why client-side deposit filter: the `idDeposito` query param on
// /Api/v3/estoques/saldos is silently ignored — the response always lists
// every deposit. We filter NICHOS (id 9211640704) from the array per product.

import { getSupabase } from "../shared/supabase.js";
import { createSyncHealth, logSyncHealth } from "../shared/sync-health.js";

const BLING_API_BASE_URL = (process.env.BLING_API_BASE_URL || "https://api.bling.com.br/Api/v3").replace(/\/$/, "");
const BLING_AUTH_BASE_URL = (process.env.BLING_AUTH_BASE_URL || "https://www.bling.com.br/Api/v3").replace(/\/$/, "");
const BLING_CLIENT_ID = process.env.BLING_CLIENT_ID || "";
const BLING_CLIENT_SECRET = process.env.BLING_CLIENT_SECRET || "";
const BLING_BASIC_AUTH = process.env.BLING_BASIC_AUTH || "";

const NICHOS_DEPOSIT_ID = positiveInt(process.env.BLING_NICHOS_DEPOSIT_ID, 9211640704);
const PRODUCT_PAGE_SIZE = 100; // Bling caps /produtos at 100 per page.
const SALDOS_BATCH_SIZE = 100; // /estoques/saldos accepts up to 100 idsProdutos[].
const SB_UPSERT_BATCH = 300;
const ACCESS_TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_REFRESH_TOKEN_TTL_MS = 29 * 24 * 60 * 60 * 1000;
const BLING_REQUEST_GAP_MS = Math.max(1000, positiveInt(process.env.BLING_REQUEST_GAP_MS, 1200));
const BLING_RATE_LIMIT_MAX_RETRIES = positiveInt(process.env.BLING_RATE_LIMIT_MAX_RETRIES, 8);
const BLING_RATE_LIMIT_RETRY_BASE_MS = positiveInt(process.env.BLING_RATE_LIMIT_RETRY_BASE_MS, 3000);

let nextBlingRequestAt = 0;

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function basicAuthHeader(): string {
  if (BLING_BASIC_AUTH) return BLING_BASIC_AUTH.startsWith("Basic ") ? BLING_BASIC_AUTH : `Basic ${BLING_BASIC_AUTH}`;
  if (BLING_CLIENT_ID && BLING_CLIENT_SECRET) {
    return `Basic ${Buffer.from(`${BLING_CLIENT_ID}:${BLING_CLIENT_SECRET}`, "utf8").toString("base64")}`;
  }
  throw new Error("Missing BLING_BASIC_AUTH or BLING_CLIENT_ID/BLING_CLIENT_SECRET");
}

type BlingTokenRow = {
  access_token?: string | null;
  refresh_token: string;
  access_token_expires_at?: string | null;
};

async function loadBlingToken(): Promise<BlingTokenRow> {
  const { data, error } = await getSupabase().from("bling_tokens").select("*").eq("id", "default").maybeSingle();
  if (error) throw new Error(`Unable to load Bling token: ${error.message}`);
  if (!data?.refresh_token) throw new Error("Bling refresh token not found");
  return data as BlingTokenRow;
}

async function saveBlingToken(payload: any): Promise<BlingTokenRow> {
  const now = Date.now();
  const accessSeconds = Number(payload.expires_in);
  const refreshSeconds = Number(payload.refresh_token_expires_in);
  const row = {
    id: "default",
    access_token: String(payload.access_token),
    refresh_token: String(payload.refresh_token),
    token_type: payload.token_type ? String(payload.token_type) : "Bearer",
    scope: payload.scope ? String(payload.scope) : null,
    access_token_expires_at: new Date(now + (Number.isFinite(accessSeconds) ? accessSeconds : 21600) * 1000).toISOString(),
    refresh_token_expires_at: new Date(now + (Number.isFinite(refreshSeconds) ? refreshSeconds * 1000 : DEFAULT_REFRESH_TOKEN_TTL_MS)).toISOString(),
    raw_json: payload,
    updated_at: new Date().toISOString(),
  };
  const { error } = await getSupabase().from("bling_tokens").upsert(row, { onConflict: "id" });
  if (error) throw new Error(`Unable to save Bling token: ${error.message}`);
  return row as BlingTokenRow;
}

async function refreshBlingToken(refreshToken: string): Promise<BlingTokenRow> {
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
  if (!response.ok) throw new Error(`Bling refresh failed: ${response.status} ${text.slice(0, 200)}`);
  return saveBlingToken(data);
}

async function getValidBlingAccessToken(): Promise<string> {
  const row = await loadBlingToken();
  const expiresAt = row.access_token_expires_at ? new Date(row.access_token_expires_at).getTime() : 0;
  if (row.access_token && Number.isFinite(expiresAt) && expiresAt > Date.now() + ACCESS_TOKEN_REFRESH_SKEW_MS) {
    return row.access_token;
  }
  const refreshed = await refreshBlingToken(row.refresh_token);
  if (!refreshed.access_token) throw new Error("Bling refresh returned no access token");
  return refreshed.access_token;
}

async function paceRequest(): Promise<void> {
  const now = Date.now();
  if (nextBlingRequestAt > now) {
    await new Promise((r) => setTimeout(r, nextBlingRequestAt - now));
  }
  nextBlingRequestAt = Date.now() + BLING_REQUEST_GAP_MS;
}

async function blingGet(pathWithQuery: string, attempt = 0): Promise<any> {
  await paceRequest();
  const token = await getValidBlingAccessToken();
  const response = await fetch(`${BLING_API_BASE_URL}${pathWithQuery}`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
    },
  });

  if (response.status === 401 && attempt === 0) {
    // Stale access_token — force refresh and retry once.
    const row = await loadBlingToken();
    await refreshBlingToken(row.refresh_token);
    return blingGet(pathWithQuery, attempt + 1);
  }

  if ((response.status === 429 || response.status >= 500) && attempt < BLING_RATE_LIMIT_MAX_RETRIES) {
    const wait = BLING_RATE_LIMIT_RETRY_BASE_MS * Math.pow(2, attempt);
    console.warn(`Bling ${response.status} on ${pathWithQuery} — retry ${attempt + 1}/${BLING_RATE_LIMIT_MAX_RETRIES} after ${wait}ms`);
    await new Promise((r) => setTimeout(r, wait));
    return blingGet(pathWithQuery, attempt + 1);
  }

  const text = await response.text();
  if (!response.ok) throw new Error(`Bling GET ${pathWithQuery} -> ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

type BlingProduct = {
  id: number;
  codigo: string;
  nome: string;
};

async function fetchAllActiveProducts(): Promise<BlingProduct[]> {
  const products: BlingProduct[] = [];
  let pagina = 1;
  while (true) {
    const params = new URLSearchParams({
      limite: String(PRODUCT_PAGE_SIZE),
      pagina: String(pagina),
      situacao: "A",
      criterio: "2", // Bling filter for active products only.
      tipo: "P",
    });
    const json = await blingGet(`/produtos?${params}`);
    const page: BlingProduct[] = (json.data || []).map((p: any) => ({
      id: Number(p.id),
      codigo: p.codigo ? String(p.codigo) : "",
      nome: p.nome ? String(p.nome) : "",
    }));
    products.push(...page);
    console.log(`  produtos page=${pagina} got=${page.length} total=${products.length}`);
    if (page.length < PRODUCT_PAGE_SIZE) break;
    pagina += 1;
    if (pagina > 200) {
      console.warn("  Reached page guard (>200) — stopping pagination");
      break;
    }
  }
  return products;
}

type DepositSaldo = { id: number; saldoFisico: number; saldoVirtual: number };
type SaldoRow = {
  produto: { id: number; codigo: string };
  saldoFisicoTotal: number;
  saldoVirtualTotal: number;
  depositos: DepositSaldo[];
};

async function fetchSaldosForBatch(productIds: number[]): Promise<SaldoRow[]> {
  const params = new URLSearchParams();
  for (const id of productIds) params.append("idsProdutos[]", String(id));
  // idDeposito is ignored by Bling — we filter client-side. Kept for log clarity.
  params.append("idDeposito", String(NICHOS_DEPOSIT_ID));
  const json = await blingGet(`/estoques/saldos?${params}`);
  return (json.data || []) as SaldoRow[];
}

function pickNichosQuantity(saldo: SaldoRow): number {
  const dep = (saldo.depositos || []).find((d) => Number(d.id) === NICHOS_DEPOSIT_ID);
  // Physical stock in NICHOS — what the warehouse actually has on the shelf.
  return dep ? Math.round(Number(dep.saldoFisico) || 0) : 0;
}

async function upsertStock(rows: { sku: string; product_name: string; quantity: number }[]): Promise<void> {
  const sb = getSupabase();
  const now = new Date().toISOString();
  // Drop duplicate SKUs (Bling can list variations sharing a code in rare cases).
  const dedup = new Map<string, { sku: string; product_name: string; quantity: number; updated_at: string }>();
  for (const r of rows) {
    if (!r.sku) continue;
    dedup.set(r.sku, { ...r, updated_at: now });
  }
  const list = Array.from(dedup.values());
  for (let i = 0; i < list.length; i += SB_UPSERT_BATCH) {
    const batch = list.slice(i, i + SB_UPSERT_BATCH);
    const { error } = await sb.from("bling_stock").upsert(batch, { onConflict: "sku" });
    if (error) throw new Error(`Erro upsert bling_stock batch ${i}: ${error.message}`);
  }
}

async function removeStaleRows(seenSkus: Set<string>, runStartedAt: Date): Promise<number> {
  // Anything in bling_stock with updated_at older than this run's start AND a SKU not
  // returned by this run is a product that was deactivated/removed in Bling.
  const sb = getSupabase();
  if (seenSkus.size === 0) return 0;
  const cutoff = runStartedAt.toISOString();
  const { data, error } = await sb
    .from("bling_stock")
    .select("sku")
    .lt("updated_at", cutoff)
    // Default supabase-js cap is 1000 rows — bypass so a single run cleans all stale.
    .range(0, 99_999);
  if (error) {
    console.warn(`Stale row lookup failed: ${error.message}`);
    return 0;
  }
  const stale = (data || []).filter((r: any) => !seenSkus.has(r.sku)).map((r: any) => r.sku);
  if (stale.length === 0) return 0;
  let removed = 0;
  for (let i = 0; i < stale.length; i += 200) {
    const batch = stale.slice(i, i + 200);
    const { error: delErr, count } = await sb
      .from("bling_stock")
      .delete({ count: "exact" })
      .in("sku", batch);
    if (delErr) {
      console.warn(`Stale delete batch ${i} failed: ${delErr.message}`);
      continue;
    }
    removed += count ?? batch.length;
  }
  return removed;
}

export async function run(body: any = {}): Promise<void> {
  const startTime = Date.now();
  const runStartedAt = new Date(startTime);
  const correlationId = (globalThis as any).crypto?.randomUUID?.() ?? String(startTime);
  const health = createSyncHealth("bling-sync-stock");
  health.metadata = { ...health.metadata, correlation_id: correlationId, deposit_id: NICHOS_DEPOSIT_ID };
  console.log(`[${correlationId}] Starting bling-sync-stock (NICHOS=${NICHOS_DEPOSIT_ID})...`);

  try {
    const products = await fetchAllActiveProducts();
    console.log(`Bling active products: ${products.length}`);
    if (products.length === 0) {
      health.errors.push("no_active_products_returned");
      await logSyncHealth(health);
      return;
    }

    const productNameById = new Map<number, string>();
    const codeByProductId = new Map<number, string>();
    for (const p of products) {
      productNameById.set(p.id, p.nome);
      codeByProductId.set(p.id, p.codigo);
    }

    const stockRows: { sku: string; product_name: string; quantity: number }[] = [];
    const seenSkus = new Set<string>();

    const ids = products.map((p) => p.id);
    let totalQuantity = 0;
    for (let i = 0; i < ids.length; i += SALDOS_BATCH_SIZE) {
      const batch = ids.slice(i, i + SALDOS_BATCH_SIZE);
      const saldos = await fetchSaldosForBatch(batch);
      for (const saldo of saldos) {
        const codigo = codeByProductId.get(Number(saldo.produto.id)) || saldo.produto.codigo || "";
        const sku = String(codigo).trim();
        if (!sku) continue;
        const quantity = pickNichosQuantity(saldo);
        const product_name = productNameById.get(Number(saldo.produto.id)) || "";
        stockRows.push({ sku, product_name, quantity });
        seenSkus.add(sku);
        totalQuantity += quantity;
      }
      console.log(`  saldos batch ${i / SALDOS_BATCH_SIZE + 1}: +${saldos.length} rows (total=${stockRows.length})`);
    }

    await upsertStock(stockRows);
    const removedStale = body.skip_stale_cleanup === true
      ? 0
      : await removeStaleRows(seenSkus, runStartedAt);

    health.synced = stockRows.length;
    health.metadata = {
      ...health.metadata,
      with_sku: stockRows.length,
      active_products: products.length,
      total_quantity: totalQuantity,
      removed_stale: removedStale,
    };

    const elapsed = Date.now() - startTime;
    console.log(`Concluido: ${stockRows.length} SKUs upserted, total_qty=${totalQuantity}, stale_removed=${removedStale} in ${elapsed}ms`);
    await logSyncHealth(health);
  } catch (e) {
    console.error(`Erro fatal: ${e}`);
    health.errors.push(String(e));
    await logSyncHealth(health);
    throw e;
  }
}
