import { createClient } from "@supabase/supabase-js";
import { createSyncHealth, logSyncHealth, isTimeLimitExceeded } from "../shared/sync-health.js";
import { loadTokens, mlGet, type Tokens } from "../shared/ml-tokens.js";

const SELLER_ID = "747884827";
const ML_API = "https://api.mercadolibre.com";

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const PAGE_SIZE = 50;
const SLEEP_BETWEEN_PAGES_MS = 300;
const SB_UPSERT_BATCH = 200;
const DELETE_BATCH = 100;
const LOOKBACK_DAYS = 3;
const DEFAULT_SAFE_LIMIT_MS = 45 * 60_000;
const SHIPMENT_CONCURRENCY = 2;
const SHIPMENT_DELAY_MS = 500;

function getSupabase() {
  return createClient(supabaseUrl, supabaseKey);
}

function parseOrder(order: any) {
  const oid = String(order.id);
  let coupon_amount: number | null = null;
  if (order.coupon?.amount) {
    coupon_amount = Number(order.coupon.amount) || null;
  }
  const shippingCost = order.shipping?.cost != null ? Number(order.shipping.cost) : null;

  const orderRow: Record<string, any> = {
    id: oid,
    status: order.status,
    status_detail: order.status_detail ?? null,
    date_created: order.date_created,
    date_closed: order.date_closed ?? null,
    last_updated: order.last_updated ?? null,
    paid_amount: order.paid_amount,
    coupon_amount,
    total_amount: order.total_amount,
    shipping_cost: shippingCost,
    shipment_id: order.shipping?.id ?? null,
  };

  const itemRows = (order.order_items || []).map((item: any) => {
    const mlItem = item.item || {};
    const qty = item.quantity || 0;
    const unitPrice = item.unit_price || item.full_unit_price || 0;
    const saleFee = item.sale_fee != null ? Number(item.sale_fee) : null;
    return {
      order_id: oid,
      item_id: mlItem.id,
      sku: mlItem.seller_sku,
      quantity: qty,
      unit_price: unitPrice,
      total_price: Math.round(qty * unitPrice * 100) / 100,
      title: mlItem.title,
      sale_fee: saleFee,
    };
  });

  return { orderRow, itemRows };
}

async function fetchAllOrders(
  tokens: Tokens,
  dateFrom: string,
  dateTo: string,
  startTime?: number,
  safeLimitMs = DEFAULT_SAFE_LIMIT_MS
): Promise<{ orders: any[]; tokens: Tokens; timedOut?: boolean; incomplete?: boolean; reason?: string }> {
  const fromStr = `${dateFrom}T00:00:00.000-03:00`;
  const toStr = `${dateTo}T23:59:59.000-03:00`;

  const allOrders: any[] = [];
  let offset = 0;

  while (true) {
    if (startTime && isTimeLimitExceeded(startTime, safeLimitMs)) {
      console.warn("Tempo limite atingido, encerrando sync gracefully...");
      return { orders: allOrders, tokens, timedOut: true };
    }

    const params = new URLSearchParams({
      seller: SELLER_ID,
      "order.date_created.from": fromStr,
      "order.date_created.to": toStr,
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });

    const result = await mlGet(`${ML_API}/orders/search?${params}`, tokens);
    if (!result) {
      const reason = `api_failure_offset_${offset}`;
      console.error(`Falha ao buscar pagina offset=${offset}`);
      return { orders: allOrders, tokens, incomplete: true, reason };
    }

    tokens = result.tokens;
    const results = result.data.results || [];
    allOrders.push(...results);
    offset += results.length;

    const total = result.data.paging?.total ?? 0;
    console.log(`Pagina: ${results.length} pedidos (offset=${offset}, total ML=${total})`);

    if (results.length < PAGE_SIZE) break;
    if (offset >= 10000) {
      const reason = "offset_limit";
      console.warn("Limite de 10.000 atingido");
      return { orders: allOrders, tokens, incomplete: true, reason };
    }

    await new Promise((r) => setTimeout(r, SLEEP_BETWEEN_PAGES_MS));
  }

  const fromMs = Date.parse(fromStr);
  const toMs = Date.parse(toStr);
  const filtered = allOrders.filter((o) => {
    const dc = Date.parse(o.date_created || "");
    return Number.isFinite(dc) && dc >= fromMs && dc <= toMs;
  });

  if (filtered.length < allOrders.length) {
    console.log(`Filtro local: ${allOrders.length} -> ${filtered.length}`);
  }

  return { orders: filtered, tokens, incomplete: false };
}

async function upsertOrders(orderRows: any[], itemRows: any[]): Promise<void> {
  const sb = getSupabase();
  const uniqueOrderRows = Array.from(new Map(orderRows.map((row) => [row.id, row])).values());
  const uniqueItemRows = Array.from(new Map(itemRows.map((row) => [JSON.stringify(row), row])).values());

  if (uniqueOrderRows.length !== orderRows.length) {
    console.warn(`Pedidos duplicados no lote: ${orderRows.length} -> ${uniqueOrderRows.length}`);
  }
  if (uniqueItemRows.length !== itemRows.length) {
    console.warn(`Itens duplicados no lote: ${itemRows.length} -> ${uniqueItemRows.length}`);
  }

  for (let i = 0; i < uniqueOrderRows.length; i += SB_UPSERT_BATCH) {
    const batch = uniqueOrderRows.slice(i, i + SB_UPSERT_BATCH);
    const { error } = await sb.from("mercadolivre_orders").upsert(batch, { onConflict: "id" });
    if (error) console.error(`Erro upsert orders batch ${i}: ${error.message}`);
  }

  const orderIds = uniqueOrderRows.map((r) => r.id);
  for (let i = 0; i < orderIds.length; i += DELETE_BATCH) {
    const batch = orderIds.slice(i, i + DELETE_BATCH);
    const { error } = await sb.from("mercadolivre_order_items").delete().in("order_id", batch);
    if (error) console.error(`Erro delete items batch ${i}: ${error.message}`);
  }

  for (let i = 0; i < uniqueItemRows.length; i += SB_UPSERT_BATCH) {
    const batch = uniqueItemRows.slice(i, i + SB_UPSERT_BATCH);
    const { error } = await sb.from("mercadolivre_order_items").insert(batch);
    if (error) console.error(`Erro insert items batch ${i}: ${error.message}`);
  }
}

async function enrichShipmentData(
  orderRows: any[],
  tokens: Tokens,
  startTime: number
): Promise<{ tokens: Tokens; timedOut: boolean; failedRequests: number }> {
  const shipmentRows = orderRows.filter((r) => r.shipment_id && r.shipment_id !== "0");
  if (shipmentRows.length === 0) return { tokens, timedOut: false, failedRequests: 0 };
  let timedOut = false;
  let failedRequests = 0;

  const SHIP_CONCURRENCY = SHIPMENT_CONCURRENCY;
  const SHIP_DELAY_MS = SHIPMENT_DELAY_MS;
  let enriched = 0;
  let costs = 0;

  console.log(`Buscando dados de envio para ${shipmentRows.length} pedidos...`);

  for (let i = 0; i < shipmentRows.length; i += SHIP_CONCURRENCY) {
    if (isTimeLimitExceeded(startTime, DEFAULT_SAFE_LIMIT_MS)) {
      console.warn("Tempo limite antes de concluir dados de envio");
      timedOut = true;
      break;
    }

    const batch = shipmentRows.slice(i, i + SHIP_CONCURRENCY);
    await Promise.all(
      batch.map(async (row) => {
        const shipmentResult = await mlGet(`${ML_API}/shipments/${row.shipment_id}`, tokens);
        if (shipmentResult?.data) {
          const shipment = shipmentResult.data;
          row.shipping_type = shipment.logistic_type ?? shipment.mode ?? null;
          row.shipping_status = shipment.status ?? null;
          row.shipping_substatus = shipment.substatus ?? null;
          // receiver_address.state.name is the full UF name ("Bahia"), the
          // same shape the Pedidos por Estado map normalizes for Nuvemshop.
          const recvAddr = shipment.receiver_address;
          if (recvAddr?.state) {
            row.shipping_state = recvAddr.state.name ?? recvAddr.state.id ?? null;
            row.shipping_city = recvAddr.city?.name ?? null;
          }
          if (shipment.logistic_type || shipment.mode || shipment.status) enriched++;
          if (shipmentResult.tokens) tokens = shipmentResult.tokens;
        } else {
          failedRequests++;
        }

        const costResult = await mlGet(`${ML_API}/shipments/${row.shipment_id}/costs`, tokens);
        if (costResult?.data) {
          const senderCost = costResult.data.senders?.[0]?.cost;
          if (senderCost != null) {
            row.seller_shipping_cost = Number(senderCost);
            costs++;
          }
          if (costResult.tokens) tokens = costResult.tokens;
        } else {
          failedRequests++;
        }
      })
    );

    if (i + SHIP_CONCURRENCY < shipmentRows.length) {
      await new Promise((r) => setTimeout(r, SHIP_DELAY_MS));
    }
  }

  console.log(`Shipment data fetched: ${enriched}/${shipmentRows.length}; costs: ${costs}/${shipmentRows.length}`);
  return { tokens, timedOut, failedRequests };
}

export async function run(body: any = {}): Promise<void> {
  const startTime = Date.now();
  const correlationId = crypto.randomUUID();
  const health = createSyncHealth("meli-sync-periodic");
  health.metadata = { ...health.metadata, correlation_id: correlationId };
  console.log(`[${correlationId}] Starting meli-sync-periodic...`);

  try {
    const now = new Date();
    const safeLimitMs = Number(body.safe_limit_ms ?? DEFAULT_SAFE_LIMIT_MS);
    const enrichShipments = body.enrich_shipments === true;
    const dateTo = body.to || now.toISOString().slice(0, 10);
    const dateFrom = body.from || new Date(now.getTime() - LOOKBACK_DAYS * 86400000).toISOString().slice(0, 10);

    console.log(`=== Sync periodico ML: ${dateFrom} a ${dateTo} ===`);

    const tokens = await loadTokens();
    if (!tokens) {
      health.errors.push("tokens_not_found");
      await logSyncHealth(health);
      console.error("Tokens ML nao encontrados");
      return;
    }

    const fetchResult = await fetchAllOrders(tokens, dateFrom, dateTo, startTime, safeLimitMs);
    const { orders, tokens: updatedTokens } = fetchResult;
    if (fetchResult.timedOut) {
      health.errors.push("timeout_graceful_exit");
    }
    if (fetchResult.incomplete) {
      health.errors.push(`fetch_incomplete:${fetchResult.reason ?? "unknown"}`);
    }

    console.log(`${orders.length} pedidos encontrados no periodo`);

    if (orders.length === 0) {
      health.metadata = { correlation_id: correlationId, lookback_days: LOOKBACK_DAYS, period: `${dateFrom} to ${dateTo}` };
      await logSyncHealth(health);
      console.log(JSON.stringify({ status: "ok", orders: 0, items: 0, elapsed_ms: Date.now() - startTime }));
      return;
    }

    const allOrderRows: any[] = [];
    const allItemRows: any[] = [];
    for (const order of orders) {
      const { orderRow, itemRows } = parseOrder(order);
      allOrderRows.push(orderRow);
      allItemRows.push(...itemRows);
    }

    if (enrichShipments) {
      const shipmentResult = await enrichShipmentData(allOrderRows, updatedTokens, startTime);
      if (shipmentResult.timedOut) {
        health.errors.push("shipment_enrichment_timeout");
      }
      if (shipmentResult.failedRequests > 0) {
        health.errors.push(`shipment_enrichment_failed_requests:${shipmentResult.failedRequests}`);
      }
    } else {
      console.log("Enriquecimento de envio desativado para esta execução");
    }

    await upsertOrders(allOrderRows, allItemRows);
    health.synced = allOrderRows.length;

    const elapsed = Date.now() - startTime;
    console.log(`=== Concluido: ${allOrderRows.length} pedidos, ${allItemRows.length} itens em ${elapsed}ms ===`);

    const sb = getSupabase();
    await sb.from("ml_config").upsert([{
      key: "last_periodic_sync",
      value: JSON.stringify({
        timestamp: new Date().toISOString(),
        orders: allOrderRows.length,
        items: allItemRows.length,
        elapsed_ms: elapsed,
        period: `${dateFrom} to ${dateTo}`,
      }),
      updated_at: new Date().toISOString(),
    }]);

    health.metadata = { correlation_id: correlationId, lookback_days: LOOKBACK_DAYS, period: `${dateFrom} to ${dateTo}`, items: allItemRows.length, safe_limit_ms: safeLimitMs, enrich_shipments: enrichShipments };
    await logSyncHealth(health);
  } catch (e) {
    console.error(`Erro fatal no sync periodico: ${e}`);
    health.errors.push(String(e));
    await logSyncHealth(health);
  }
}
