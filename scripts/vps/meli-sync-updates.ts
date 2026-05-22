import { createClient } from "@supabase/supabase-js";
import { createSyncHealth, logSyncHealth, isTimeLimitExceeded } from "../shared/sync-health.js";
import { loadTokens, mlGet, type Tokens } from "../shared/ml-tokens.js";

const SELLER_ID = "747884827";
const ML_API = "https://api.mercadolibre.com";

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const PAGE_SIZE = 50;
const SLEEP_MS = 300;
const SB_UPSERT_BATCH = 200;
const DELETE_BATCH = 100;
const MAX_WINDOW_DAYS = 5;
const DEFAULT_LOOKBACK_HOURS = 6;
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

async function fetchUpdatedOrders(
  tokens: Tokens,
  fromStr: string,
  toStr: string,
  statusFilter?: string
): Promise<{ orders: any[]; tokens: Tokens; incomplete: boolean; reason?: string }> {
  const allOrders: any[] = [];
  let offset = 0;

  while (true) {
    const params = new URLSearchParams({
      seller: SELLER_ID,
      "order.date_last_updated.from": fromStr,
      "order.date_last_updated.to": toStr,
      sort: "date_desc",
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    if (statusFilter) {
      params.set("order.status", statusFilter);
    }

    const result = await mlGet(`${ML_API}/orders/search?${params}`, tokens);
    if (!result) {
      const reason = `api_failure_offset_${offset}_${statusFilter || "all"}`;
      console.error(`Falha offset=${offset} status=${statusFilter || "all"}`);
      return { orders: allOrders, tokens, incomplete: true, reason };
    }

    tokens = result.tokens;
    const results = result.data.results || [];
    allOrders.push(...results);
    offset += results.length;

    console.log(`  Pagina: ${results.length} (offset=${offset}, status=${statusFilter || "all"})`);

    if (results.length < PAGE_SIZE) break;
    if (offset >= 10000) {
      const reason = `offset_limit_${statusFilter || "all"}`;
      console.warn("  Limite de 10.000 atingido");
      return { orders: allOrders, tokens, incomplete: true, reason };
    }

    await new Promise((r) => setTimeout(r, SLEEP_MS));
  }

  return { orders: allOrders, tokens, incomplete: false };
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
  startTime: number,
  safeLimitMs: number
): Promise<{ tokens: Tokens; timedOut: boolean; failedRequests: number }> {
  const ordersWithShipment = orderRows.filter((o: any) => o.shipment_id && o.shipment_id !== "0");
  if (ordersWithShipment.length === 0) return { tokens, timedOut: false, failedRequests: 0 };
  let timedOut = false;
  let failedRequests = 0;

  console.log(`  Buscando dados de envio para ${ordersWithShipment.length} pedidos...`);

  const CONCURRENT = SHIPMENT_CONCURRENCY;
  for (let i = 0; i < ordersWithShipment.length; i += CONCURRENT) {
    if (isTimeLimitExceeded(startTime, safeLimitMs)) {
      console.warn("  Tempo limite antes de concluir dados de envio");
      timedOut = true;
      break;
    }

    const batch = ordersWithShipment.slice(i, i + CONCURRENT);
    await Promise.all(
      batch.map(async (order: any) => {
        const shipmentResult = await mlGet(`${ML_API}/shipments/${order.shipment_id}`, tokens);
        if (shipmentResult?.data) {
          const shipment = shipmentResult.data;
          order.shipping_type = shipment.logistic_type ?? shipment.mode ?? null;
          order.shipping_status = shipment.status ?? null;
          order.shipping_substatus = shipment.substatus ?? null;
          const recvAddr = shipment.receiver_address;
          if (recvAddr?.state) {
            order.shipping_state = recvAddr.state.name ?? recvAddr.state.id ?? null;
            order.shipping_city = recvAddr.city?.name ?? null;
          }
          if (shipmentResult.tokens) tokens = shipmentResult.tokens;
        } else {
          failedRequests++;
        }

        const costResult = await mlGet(`${ML_API}/shipments/${order.shipment_id}/costs`, tokens);
        if (costResult?.data) {
          const senderCost = costResult.data.senders?.[0]?.cost;
          if (senderCost != null) {
            order.seller_shipping_cost = Number(senderCost);
          }
          if (costResult.tokens) tokens = costResult.tokens;
        } else {
          failedRequests++;
        }
      })
    );
    await new Promise((r) => setTimeout(r, SHIPMENT_DELAY_MS));
  }

  return { tokens, timedOut, failedRequests };
}

function parseWindowBoundary(value: string, endOfDay: boolean): Date {
  if (value.includes("T")) return new Date(value);
  return new Date(`${value}T${endOfDay ? "23:59:59.000" : "00:00:00.000"}-03:00`);
}

function splitIntoWindows(fromDate: string, toDate: string): Array<{ fromStr: string; toStr: string; label: string }> {
  const windows: Array<{ fromStr: string; toStr: string; label: string }> = [];
  let current = parseWindowBoundary(String(fromDate), false);
  const end = parseWindowBoundary(String(toDate), true);

  while (current < end) {
    const windowEnd = new Date(current.getTime() + MAX_WINDOW_DAYS * 86400000 - 1000);
    const actualEnd = windowEnd < end ? windowEnd : end;
    windows.push({
      fromStr: current.toISOString(),
      toStr: actualEnd.toISOString(),
      label: `${current.toISOString().slice(0, 10)} -> ${actualEnd.toISOString().slice(0, 10)}`,
    });
    current = new Date(windowEnd.getTime() + 1000);
  }

  return windows;
}

export async function run(body: any = {}): Promise<void> {
  const startTime = Date.now();
  const correlationId = crypto.randomUUID();
  const health = createSyncHealth("meli-sync-updates");
  health.metadata = { ...health.metadata, correlation_id: correlationId };
  console.log(`[${correlationId}] Starting meli-sync-updates...`);

  try {
    const now = new Date();
    const explicitDays = body.days !== undefined;
    const explicitFrom = body.from !== undefined;
    const days = Number(body.days ?? 1);
    const safeLimitMs = Number(body.safe_limit_ms ?? DEFAULT_SAFE_LIMIT_MS);
    const enrichShipments = body.enrich_shipments === true;
    const defaultTo = explicitDays || (explicitFrom && !String(body.from).includes("T"))
      ? now.toISOString().slice(0, 10)
      : now.toISOString();
    const dateTo = body.to || defaultTo;
    const dateFrom = body.from || (explicitDays
      ? new Date(now.getTime() - days * 86400000).toISOString().slice(0, 10)
      : new Date(now.getTime() - DEFAULT_LOOKBACK_HOURS * 3600000).toISOString());

    console.log(`=== ML Sync Updates: ${dateFrom} a ${dateTo} ===`);

    let tokens = await loadTokens();
    if (!tokens) {
      health.errors.push("tokens_not_found");
      await logSyncHealth(health);
      console.error("Tokens ML nao encontrados");
      return;
    }

    const windows = splitIntoWindows(dateFrom, dateTo).reverse();
    console.log(`${windows.length} janela(s) de ate ${MAX_WINDOW_DAYS} dias (mais recentes primeiro)`);

    let totalOrders = 0;
    let totalItems = 0;

    for (const window of windows) {
      if (isTimeLimitExceeded(startTime, safeLimitMs)) {
        console.warn("Tempo limite atingido, encerrando sync gracefully...");
        health.errors.push("timeout_graceful_exit");
        break;
      }

      console.log(`\nJanela: ${window.label}`);

      const activeResult = await fetchUpdatedOrders(tokens, window.fromStr, window.toStr);
      const activeOrders = activeResult.orders;
      tokens = activeResult.tokens;
      if (activeResult.incomplete) {
        health.errors.push(`fetch_incomplete:all:${activeResult.reason ?? window.label}`);
      }

      const cancelledResult = await fetchUpdatedOrders(tokens, window.fromStr, window.toStr, "cancelled");
      const cancelledOrders = cancelledResult.orders;
      tokens = cancelledResult.tokens;
      if (cancelledResult.incomplete) {
        health.errors.push(`fetch_incomplete:cancelled:${cancelledResult.reason ?? window.label}`);
      }

      const orderMap = new Map<string, any>();
      for (const o of activeOrders) orderMap.set(String(o.id), o);
      for (const o of cancelledOrders) orderMap.set(String(o.id), o);

      const allOrders = Array.from(orderMap.values());

      if (allOrders.length === 0) {
        console.log("  Nenhum pedido atualizado nesta janela");
        continue;
      }

      console.log(`  ${activeOrders.length} ativos + ${cancelledOrders.length} cancelados = ${allOrders.length} unicos`);

      const allOrderRows: any[] = [];
      const allItemRows: any[] = [];
      for (const order of allOrders) {
        const { orderRow, itemRows } = parseOrder(order);
        allOrderRows.push(orderRow);
        allItemRows.push(...itemRows);
      }

      if (enrichShipments) {
        const shipmentResult = await enrichShipmentData(allOrderRows, tokens, startTime, safeLimitMs);
        tokens = shipmentResult.tokens;
        if (shipmentResult.timedOut) {
          health.errors.push("shipment_enrichment_timeout");
        }
        if (shipmentResult.failedRequests > 0) {
          health.errors.push(`shipment_enrichment_failed_requests:${shipmentResult.failedRequests}`);
        }
      } else {
        console.log("  Enriquecimento de envio desativado para esta execução");
      }

      await upsertOrders(allOrderRows, allItemRows);
      totalOrders += allOrderRows.length;
      totalItems += allItemRows.length;
      console.log(`  Upserted: ${allOrderRows.length} pedidos, ${allItemRows.length} itens`);
    }

    health.synced = totalOrders;
    const elapsed = Date.now() - startTime;
    console.log(`\n=== Concluido: ${totalOrders} pedidos, ${totalItems} itens em ${elapsed}ms ===`);

    const sb = getSupabase();
    if (health.errors.length === 0 && totalOrders > 0) {
      await sb.from("ml_config").upsert([{
        key: "last_update_sync",
        value: JSON.stringify({
          timestamp: new Date().toISOString(),
          orders: totalOrders,
          items: totalItems,
          elapsed_ms: elapsed,
          period: `${dateFrom} to ${dateTo}`,
        }),
        updated_at: new Date().toISOString(),
      }]);
    } else {
      console.warn("last_update_sync nao avancou porque a execucao ficou incompleta ou sem pedidos");
    }

    health.metadata = { correlation_id: correlationId, period: `${dateFrom} to ${dateTo}`, items: totalItems, windows: windows.length, safe_limit_ms: safeLimitMs, newest_first: true, enrich_shipments: enrichShipments };
    await logSyncHealth(health);
  } catch (e) {
    console.error(`Erro fatal: ${e}`);
    health.errors.push(String(e));
    await logSyncHealth(health);
  }
}
