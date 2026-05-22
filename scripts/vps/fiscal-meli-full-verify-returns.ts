// Verify directly via the Mercado Libre API whether each cancelled Meli Full
// order has a devolution invoice issued by Meli before SG emits its own NF
// de entrada via Bling.
//
// Without this step the previous evidence (zero rows in
// mercadolivre_invoices.invoice_type='devolution' for the 337 blocked cases)
// was indirect — a missing devolution on the sync cache could in theory just
// be a sync miss. Hitting the ML API order/shipment endpoints and inspecting
// every invoice returned, plus CFOP entries on each item, is the prova real.
//
// Flow per case:
//   1. Hit /users/{seller}/invoices/orders/{order_id} AND
//      /users/{seller}/invoices/shipments/{shipment_id}
//   2. Deduplicate the resulting invoice list by id
//   3. Detect devolution by attributes.invoice_type='devolution' OR any item
//      CFOP starting with 1/2/3 (entrada)
//   4. If found, upsert into mercadolivre_invoices so the existing linker
//      cron (link_meli_full_return_invoices) wires it back to the audit
//   5. Always record the verification timestamp + a compact payload of what
//      we saw on fiscal_cancellation_audits — auditable trail for the
//      accountant if questioned later.

import { getSupabase } from "../shared/supabase.js";
import { loadTokens, mlGet, type Tokens } from "../shared/ml-tokens.js";
import { createSyncHealth, logSyncHealth, isTimeLimitExceeded } from "../shared/sync-health.js";

const ML_API = "https://api.mercadolibre.com";
const SELLER_ID = "747884827";
const REQUEST_GAP_MS = Math.max(150, Number(process.env.ML_VERIFY_REQUEST_GAP_MS ?? 300));
const DEFAULT_LIMIT = 100;
const DEFAULT_SAFE_LIMIT_MS = 25 * 60_000;

let nextRequestAt = 0;
async function paced(): Promise<void> {
  const now = Date.now();
  if (nextRequestAt > now) await new Promise((r) => setTimeout(r, nextRequestAt - now));
  nextRequestAt = Date.now() + REQUEST_GAP_MS;
}

type Body = {
  limit?: number;
  safe_limit_ms?: number;
  re_verify_after_hours?: number;
  force_case_keys?: string[];
};

type AuditRow = {
  case_key: string;
  marketplace_order_id: string;
  shipment_id: string | null;
};

type InvoiceLike = {
  id?: string | number;
  status?: string;
  attributes?: {
    invoice_type?: string;
    invoice_key?: string;
    invoice_number?: string;
    authorization_date?: string;
    total_amount?: number;
  };
  items?: Array<{ fiscal_data?: { attributes?: { cfop?: string | number } } }>;
  total_amount?: number;
  invoice_number?: string;
};

function invoicesFromBody(body: any): InvoiceLike[] {
  if (!body) return [];
  if (Array.isArray(body)) return body.filter((x) => x?.id);
  if (Array.isArray(body.results)) return body.results.filter((x: any) => x?.id);
  if (Array.isArray(body.data)) return body.data.filter((x: any) => x?.id);
  if (body.id) return [body];
  return [];
}

function detectDevolution(invoice: InvoiceLike): boolean {
  const explicit = (invoice?.attributes?.invoice_type || "").toLowerCase();
  if (explicit === "devolution" || explicit === "return" || explicit === "devolucao") return true;
  for (const item of invoice?.items ?? []) {
    const cfop = String(item?.fiscal_data?.attributes?.cfop ?? "");
    if (/^[123]/.test(cfop)) return true; // 1xxx/2xxx/3xxx = entrada
  }
  return false;
}

async function fetchAllInvoices(orderId: string, shipmentId: string | null, tokens: Tokens): Promise<{ invoices: InvoiceLike[]; tokens: Tokens }> {
  const collected: InvoiceLike[] = [];
  const seen = new Set<string>();

  if (shipmentId && shipmentId !== "0") {
    await paced();
    const r = await mlGet(`${ML_API}/users/${SELLER_ID}/invoices/shipments/${encodeURIComponent(shipmentId)}`, tokens);
    if (r?.tokens) tokens = r.tokens;
    for (const inv of invoicesFromBody(r?.data)) {
      const id = String(inv.id);
      if (!seen.has(id)) { seen.add(id); collected.push(inv); }
    }
  }

  await paced();
  const r2 = await mlGet(`${ML_API}/users/${SELLER_ID}/invoices/orders/${encodeURIComponent(orderId)}`, tokens);
  if (r2?.tokens) tokens = r2.tokens;
  for (const inv of invoicesFromBody(r2?.data)) {
    const id = String(inv.id);
    if (!seen.has(id)) { seen.add(id); collected.push(inv); }
  }

  return { invoices: collected, tokens };
}

function pickStr(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  return String(value);
}

function pickNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function upsertInvoice(orderId: string, shipmentId: string | null, invoice: InvoiceLike, isDevolution: boolean): Promise<void> {
  const sb = getSupabase();
  const attr = invoice?.attributes ?? {};
  const id = pickStr(invoice.id);
  if (!id) return;
  const row = {
    id,
    seller_id: SELLER_ID,
    order_id: orderId,
    shipment_id: shipmentId,
    site_id: pickStr((invoice as any)?.site_id),
    status: pickStr(invoice.status),
    invoice_number: pickStr(invoice.invoice_number ?? (attr as any).invoice_number),
    invoice_key: pickStr((attr as any).invoice_key),
    invoice_source: "verify-returns",
    invoice_type: isDevolution ? "devolution" : pickStr((attr as any).invoice_type),
    authorization_date: pickStr((attr as any).authorization_date),
    total_amount: pickNumber(invoice.total_amount ?? (attr as any).total_amount),
    raw_json: { ...invoice, _synced_from_endpoint: "verify-returns" },
    synced_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from("mercadolivre_invoices").upsert(row, { onConflict: "id" });
  if (error) console.warn(`upsert invoice ${id}: ${error.message}`);
}

async function loadBatch(limit: number, reVerifyAfterHours: number, forceCaseKeys?: string[]): Promise<AuditRow[]> {
  const sb = getSupabase();
  // is_full is on the candidates table, so RPC-style query through a view would
  // be cleaner. We approximate by checking candidates + audits via two reads.
  let query = sb
    .from("fiscal_cancellation_audits")
    .select("case_key, marketplace_order_id");

  if (forceCaseKeys && forceCaseKeys.length > 0) {
    query = query.in("case_key", forceCaseKeys);
  } else {
    const cutoff = new Date(Date.now() - reVerifyAfterHours * 3600_000).toISOString();
    query = query
      .eq("marketplace", "ml")
      .is("return_invoice_id", null)
      .in("decision_status", ["no_original_invoice_do_not_emit", "meli_full_sale_invoice_authorized"])
      .or(`meli_full_devolution_verified_at.is.null,meli_full_devolution_verified_at.lt.${cutoff}`)
      .order("updated_at", { ascending: false })
      .limit(limit);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) return [];

  // Filter to is_full=true via candidates
  const orderIds = data.map((d: any) => d.marketplace_order_id);
  const { data: candData, error: candErr } = await sb
    .from("fiscal_cancellation_candidates")
    .select("marketplace_order_id, is_full")
    .in("marketplace_order_id", orderIds);
  if (candErr) throw new Error(candErr.message);
  const fullOrders = new Set((candData || []).filter((c: any) => c.is_full).map((c: any) => c.marketplace_order_id));

  // Fetch shipment ids
  const { data: ordersData } = await sb
    .from("mercadolivre_orders")
    .select("id, shipment_id")
    .in("id", orderIds.map((id: string) => Number(id)));
  const shipmentMap = new Map<string, string | null>();
  for (const o of ordersData || []) {
    shipmentMap.set(String((o as any).id), (o as any).shipment_id ? String((o as any).shipment_id) : null);
  }

  return data
    .filter((d: any) => fullOrders.has(d.marketplace_order_id))
    .map((d: any) => ({
      case_key: d.case_key,
      marketplace_order_id: d.marketplace_order_id,
      shipment_id: shipmentMap.get(d.marketplace_order_id) ?? null,
    }));
}

export async function run(body: Body = {}): Promise<void> {
  const startTime = Date.now();
  const limit = Math.max(1, Number(body.limit ?? DEFAULT_LIMIT));
  const safeLimitMs = Math.max(60_000, Number(body.safe_limit_ms ?? DEFAULT_SAFE_LIMIT_MS));
  const reVerifyAfterHours = Math.max(1, Number(body.re_verify_after_hours ?? 24));
  const health = createSyncHealth("fiscal-meli-full-verify-returns");
  const correlationId = (globalThis as any).crypto?.randomUUID?.() ?? String(startTime);
  health.metadata = { ...health.metadata, correlation_id: correlationId, limit, re_verify_after_hours: reVerifyAfterHours };

  console.log(`[${correlationId}] Starting Meli Full devolution verification (limit=${limit})`);

  try {
    let tokens = await loadTokens();
    if (!tokens) {
      health.errors.push("ml_tokens_not_found");
      await logSyncHealth(health);
      throw new Error("ML tokens not found");
    }

    const cases = await loadBatch(limit, reVerifyAfterHours, body.force_case_keys);
    console.log(`Loaded ${cases.length} cases needing verification`);

    let processed = 0;
    let foundDevolution = 0;
    let invoicesSeen = 0;
    let failed = 0;

    const sb = getSupabase();

    for (const c of cases) {
      if (isTimeLimitExceeded(startTime, safeLimitMs)) {
        console.warn("Time limit hit, exiting early");
        health.errors.push("timeout_graceful_exit");
        break;
      }
      try {
        const { invoices, tokens: nextTokens } = await fetchAllInvoices(c.marketplace_order_id, c.shipment_id, tokens);
        tokens = nextTokens;
        invoicesSeen += invoices.length;

        let devolutionFound = false;
        for (const inv of invoices) {
          const isDevolution = detectDevolution(inv);
          if (isDevolution) devolutionFound = true;
          await upsertInvoice(c.marketplace_order_id, c.shipment_id, inv, isDevolution);
        }
        if (devolutionFound) foundDevolution++;

        const checkPayload = {
          checked_at: new Date().toISOString(),
          shipment_id: c.shipment_id,
          invoice_count: invoices.length,
          devolution_found: devolutionFound,
          invoice_ids: invoices.map((i) => String(i.id)).filter(Boolean),
        };

        const { error: updErr } = await sb
          .from("fiscal_cancellation_audits")
          .update({
            meli_full_devolution_verified_at: new Date().toISOString(),
            meli_full_devolution_check_payload: checkPayload,
            updated_at: new Date().toISOString(),
          })
          .eq("case_key", c.case_key);
        if (updErr) console.warn(`update audit ${c.case_key}: ${updErr.message}`);

        processed++;
      } catch (err) {
        failed++;
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`Case ${c.case_key} (${c.marketplace_order_id}) failed: ${msg}`);
        health.errors.push(`case_failed:${c.marketplace_order_id}:${msg.slice(0, 80)}`);
      }
    }

    health.synced = processed;
    health.failed = failed;
    health.metadata = {
      ...health.metadata,
      processed,
      failed,
      found_devolution: foundDevolution,
      invoices_seen: invoicesSeen,
      elapsed_ms: Date.now() - startTime,
    };
    console.log(`Done: processed=${processed} devolution_found=${foundDevolution} invoices_seen=${invoicesSeen} failed=${failed}`);
    await logSyncHealth(health);
  } catch (e) {
    health.errors.push(String(e));
    await logSyncHealth(health);
    throw e;
  }
}
