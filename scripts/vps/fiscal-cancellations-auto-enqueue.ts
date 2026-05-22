/**
 * VPS-only — deploy em /opt/sg-sync/src/syncs/fiscal-cancellations-auto-enqueue.ts.
 *
 * Le `fiscal_cancellation_auto_enqueue_queue` (view criada na migration
 * 20260512150000) e enfileira `fiscal_action_requests` com source='auto'.
 * O worker fiscal-cancellations-actions ja existente processa normalmente.
 *
 * Cron sugerido (root crontab da VPS 2.24.75.67):
 *   *\/5 * * * * cd /opt/sg-sync && /usr/bin/node --enable-source-maps \
 *     dist/syncs/fiscal-cancellations-auto-enqueue.js >> \
 *     /var/log/sg-sync/fiscal-auto-enqueue.log 2>&1
 *
 * Kill switch: FISCAL_AUTO_ENQUEUE_ENABLED=true precisa estar no .env.
 */

import { createClient } from "@supabase/supabase-js";

type QueueRow = {
  case_key: string;
  marketplace: string;
  marketplace_order_id: string;
  marketplace_status: string | null;
  marketplace_substatus: string | null;
  case_type: string;
  decision_status: string;
  bling_lookup_status: string;
  needs_manual_review: boolean;
  event_at: string | null;
  paid_at: string | null;
  amount: number | null;
  customer_name: string | null;
  fulfillment_type: string | null;
  shipping_carrier: string | null;
  original_invoice_id: string | null;
  original_invoice_number: string | null;
  original_invoice_series: string | null;
  original_invoice_key: string | null;
  original_invoice_status: string | null;
  original_invoice_issued_at: string | null;
  original_invoice_amount: number | null;
  return_invoice_id: string | null;
  marketplace_context: Record<string, unknown> | null;
  automation_enabled?: boolean | null;
  has_active_return_invoice?: boolean | null;
  is_full?: boolean | null;
  fiscal_action_request_status?: string | null;
};

const REQUESTED_BY = "auto_enqueue_cron";
const SOURCE_TAG = "auto";
const PAGE_SIZE = 1000;
const QUEUE_SELECT = [
  "case_key",
  "marketplace",
  "marketplace_order_id",
  "marketplace_status",
  "marketplace_substatus",
  "case_type",
  "decision_status",
  "bling_lookup_status",
  "needs_manual_review",
  "event_at",
  "paid_at",
  "amount",
  "customer_name",
  "fulfillment_type",
  "shipping_carrier",
  "original_invoice_id",
  "original_invoice_number",
  "original_invoice_series",
  "original_invoice_key",
  "original_invoice_status",
  "original_invoice_issued_at",
  "original_invoice_amount",
  "return_invoice_id",
  "marketplace_context",
].join(",");

const DIRECT_PENDING_SELECT = [
  QUEUE_SELECT,
  "automation_enabled",
  "has_active_return_invoice",
  "is_full",
  "fiscal_action_request_status",
].join(",");

const PENDING_AUDIT_STATUSES = new Set([
  "needs_bling_lookup",
  "within_24h_check_original_invoice",
  "bling_rate_limited_recheck_pending",
]);

function envFlag(name: string) {
  const value = String(process.env[name] ?? "").trim().toLowerCase();
  return value === "true" || value === "1" || value === "yes";
}

function compactText(value: unknown) {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : null;
}

function contextValue(context: Record<string, unknown> | null | undefined, ...keys: string[]) {
  for (const key of keys) {
    const value = compactText(context?.[key]);
    if (value) return value;
  }
  return null;
}

function buildLogisticsInfo(row: QueueRow) {
  const context = row.marketplace_context ?? {};
  const caseType = String(row.case_type ?? "").toLowerCase();
  const hasShippingSignal = Boolean(
    contextValue(context, "shipment_id", "shipping_id", "tracking_code", "return_tracking_number", "shipping_status", "shipping_substatus") ||
      caseType.includes("return") ||
      caseType.includes("logistics"),
  );
  const shipmentClassification = hasShippingSignal ? "shipped" : "not_shipped";
  return {
    shipmentClassification,
    shipmentLabel: shipmentClassification === "shipped" ? "Enviado" : "Nao enviado",
    hasShippingSignal,
    shipmentSignalLabel: hasShippingSignal ? "Com sinal logistico" : "Sem sinal logistico",
    stockDestination: "fictitious_stock",
    stockViewLabel: "Estornos",
    blingDepositId: null,
    blingDepositName: null,
    blingDepositLookup: "auto_enqueue_fallback",
    stockDestinationLabel: "Estornos",
    stockViewDescription: null,
    shipmentId: contextValue(context, "shipment_id", "shipping_id"),
    trackingCode: contextValue(context, "tracking_code", "return_tracking_number"),
    shippingStatus: contextValue(context, "shipping_status"),
    shippingSubstatus: contextValue(context, "shipping_substatus"),
  };
}

function actionForRow(row: QueueRow) {
  return PENDING_AUDIT_STATUSES.has(String(row.decision_status ?? ""))
    ? "resolve_fiscal_case"
    : "create_return_nfe";
}

function buildRequestPayload(row: QueueRow, action: string) {
  const logistics = buildLogisticsInfo(row);
  return {
    original_invoice_id: row.original_invoice_id,
    original_invoice_number: row.original_invoice_number,
    original_invoice_series: row.original_invoice_series,
    original_invoice_key: row.original_invoice_key,
    original_invoice_issued_at: row.original_invoice_issued_at,
    original_invoice_amount: row.original_invoice_amount,
    return_invoice_id: row.return_invoice_id,
    decision_status: row.decision_status,
    bling_lookup_status: row.bling_lookup_status,
    marketplace_status: row.marketplace_status,
    marketplace_substatus: row.marketplace_substatus,
    case_type: row.case_type,
    paid_at: row.paid_at,
    event_at: row.event_at,
    amount: row.amount,
    customer_name: row.customer_name,
    fulfillment_type: row.fulfillment_type,
    shipping_carrier: row.shipping_carrier,
    shipment_classification: logistics.shipmentClassification,
    shipment_label: logistics.shipmentLabel,
    has_shipping_signal: logistics.hasShippingSignal,
    shipment_signal_label: logistics.shipmentSignalLabel,
    stock_destination: logistics.stockDestination,
    stock_view_label: logistics.stockViewLabel,
    bling_deposit_id: logistics.blingDepositId,
    bling_deposit_name: logistics.blingDepositName,
    bling_deposit_lookup: logistics.blingDepositLookup,
    marketplace_context: row.marketplace_context,
    logistics: {
      shipment_classification: logistics.shipmentClassification,
      shipment_id: logistics.shipmentId,
      tracking_code: logistics.trackingCode,
      shipping_status: logistics.shippingStatus,
      shipping_substatus: logistics.shippingSubstatus,
      shipment_label: logistics.shipmentLabel,
      has_shipping_signal: logistics.hasShippingSignal,
      shipment_signal_label: logistics.shipmentSignalLabel,
      stock_destination: logistics.stockDestination,
      stock_destination_label: logistics.stockDestinationLabel,
      stock_view_label: logistics.stockViewLabel,
      stock_view_description: logistics.stockViewDescription,
      bling_deposit_id: logistics.blingDepositId,
      bling_deposit_name: logistics.blingDepositName,
      bling_deposit_lookup: logistics.blingDepositLookup,
    },
    source: SOURCE_TAG,
    action_requested: action,
    needs_manual_review_at_enqueue: row.needs_manual_review,
  };
}

async function fetchAutoEnqueueViewRows(sb: any) {
  const { data, error } = await sb
    .from("fiscal_cancellation_auto_enqueue_queue")
    .select("*")
    .order("event_at", { ascending: true });

  if (error) throw error;
  return (data ?? []) as QueueRow[];
}

async function fetchDirectPendingAuditRows(sb: any) {
  const rows: QueueRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await sb
      .from("fiscal_cancellation_audited_orders")
      .select(DIRECT_PENDING_SELECT)
      .in("decision_status", Array.from(PENDING_AUDIT_STATUSES))
      .gte("event_at", "2026-03-01T00:00:00-03:00")
      .order("event_at", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw error;
    const batch = (data ?? []) as QueueRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  return rows.filter((row) => {
    const eventAt = row.event_at ? new Date(row.event_at).getTime() : NaN;
    const mayStart = new Date("2026-05-01T00:00:00-03:00").getTime();
    const tiktokStart = new Date("2026-03-01T00:00:00-03:00").getTime();
    const inWindow = Number.isFinite(eventAt) && (eventAt >= mayStart || (row.marketplace === "tiktok" && eventAt >= tiktokStart));
    const isMeliFull = row.marketplace === "ml" && row.is_full === true;
    const hasActiveRequest = row.fiscal_action_request_status === "queued" || row.fiscal_action_request_status === "processing";
    return inWindow && !isMeliFull && row.automation_enabled === true && row.has_active_return_invoice !== true && !hasActiveRequest;
  });
}

async function fetchRowsToEnqueue(sb: any) {
  const rows = [
    ...(await fetchAutoEnqueueViewRows(sb)),
    ...(await fetchDirectPendingAuditRows(sb)),
  ];
  const byCase = new Map<string, QueueRow>();
  for (const row of rows) byCase.set(row.case_key, row);
  return Array.from(byCase.values()).sort((a, b) => String(a.event_at ?? "").localeCompare(String(b.event_at ?? "")));
}

export async function run(_body: Record<string, unknown> = {}) {
  if (!envFlag("FISCAL_AUTO_ENQUEUE_ENABLED")) {
    console.log("[fiscal-auto-enqueue] disabled (FISCAL_AUTO_ENQUEUE_ENABLED!=true)");
    return;
  }

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sao obrigatorios");
  }

  const sb = createClient(url, serviceKey, { auth: { persistSession: false } });

  const rows = await fetchRowsToEnqueue(sb);
  if (rows.length === 0) {
    console.log("[fiscal-auto-enqueue] nada para enfileirar");
    return;
  }

  console.log(`[fiscal-auto-enqueue] candidatos=${rows.length}`);

  const inserts = rows.map((row) => {
    const action = actionForRow(row);
    return {
      case_key: row.case_key,
      marketplace: row.marketplace,
      marketplace_order_id: row.marketplace_order_id,
      action,
      status: "queued" as const,
      justification: "Auto-enqueue cron (a partir de 2026-05-01)",
      requested_by: REQUESTED_BY,
      request_payload: buildRequestPayload(row, action),
    };
  });

  let inserted = 0;
  let duplicate = 0;
  let failed = 0;

  for (const payload of inserts) {
    const { error: insertError } = await sb.from("fiscal_action_requests").insert(payload);

    if (!insertError) {
      inserted++;
      continue;
    }

    const message = String(insertError.message ?? "");
    if (insertError.code === "23505" || message.includes("idx_fiscal_action_requests_active_case_action")) {
      duplicate++;
      continue;
    }

    failed++;
    console.warn(`[fiscal-auto-enqueue] insert falhou case=${payload.case_key} code=${insertError.code} msg=${message}`);
  }

  console.log(`[fiscal-auto-enqueue] inseridos=${inserted} duplicados=${duplicate} falhas=${failed}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().catch((err) => {
    console.error("[fiscal-auto-enqueue] erro fatal", err);
    process.exit(1);
  });
}
