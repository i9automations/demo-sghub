import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { getFiscalLogisticsInfo, type FiscalMarketplaceContext } from "@/lib/fiscal-logistics";

export type FiscalMarketplace = "all" | "ml" | "ml_full" | "shopee" | "tiktok";
export type FiscalFulfillmentFilter = "all" | "store" | "needs-audit" | "needs-enrichment";

export interface FiscalCancellationFilters {
  marketplace: FiscalMarketplace;
  fiscalStatus: string;
  action: string;
  fulfillment: FiscalFulfillmentFilter;
  eventMonth: string;
  eventDay: string;
  search: string;
  page: number;
  pageSize: number;
}

export interface FiscalCancellationCandidate {
  case_key: string;
  marketplace: "ml" | "shopee" | "tiktok" | string;
  marketplace_label: string;
  marketplace_order_id: string;
  marketplace_store_id: string | null;
  marketplace_store_label: string | null;
  marketplace_status: string | null;
  marketplace_substatus: string | null;
  return_status: string | null;
  return_type: string | null;
  return_reason: string | null;
  case_type: string;
  order_created_at: string | null;
  paid_at: string | null;
  event_at: string | null;
  amount: number | null;
  customer_name: string | null;
  fulfillment_type: string | null;
  shipping_type: string | null;
  shipping_carrier: string | null;
  is_full: boolean | null;
  is_store_fulfilled: boolean | null;
  is_paid: boolean | null;
  marketplace_context: FiscalMarketplaceContext;
  data_quality_flags: string[] | null;
  requires_bling_audit: boolean;
  fiscal_pre_status: string;
  recommended_action: string;
  hours_from_payment_to_event: number | null;
  within_24h_from_payment: boolean | null;
  decision_status: string | null;
  bling_lookup_status: string | null;
  needs_manual_review: boolean | null;
  original_invoice_id: string | null;
  original_invoice_number: string | null;
  original_invoice_series: string | null;
  original_invoice_key: string | null;
  original_invoice_status: string | null;
  original_invoice_issued_at: string | null;
  original_invoice_amount: number | null;
  original_invoice_can_cancel: boolean | null;
  return_invoice_id: string | null;
  return_invoice_number: string | null;
  return_invoice_series: string | null;
  return_invoice_key: string | null;
  return_invoice_status: string | null;
  return_invoice_issued_at: string | null;
  return_invoice_amount: number | null;
  last_checked_at: string | null;
  last_error: string | null;
  last_emit_error: string | null;
  fiscal_action_request_id: string | null;
  fiscal_action_request_action: string | null;
  fiscal_action_request_status: string | null;
  fiscal_action_request_error: string | null;
  fiscal_action_requested_at: string | null;
  fiscal_action_processed_at: string | null;
  has_return_invoice: boolean;
  has_active_return_invoice: boolean;
}

export interface FiscalCancellationSummary {
  total: number;
  pendingAudit: number;
  quickAudit: number;
  needsReturnInvoice: number;
  cancelOriginal: number;
  activeReturnInvoices: number;
  authorizedReturns: number;
  cancelledReturns: number;
  manualReview: number;
  originalCancelled: number;
  marketplaceInvoiceAuthorized: number;
  marketplaceInvoiceMissing: number;
  resolvedCases: number;
  amountInRadar: number;
  resolvedAmount: number;
  resolvedAmountByMarketplace: Record<string, number>;
  taxSaved: number;
  byMarketplace: Record<string, number>;
}

export const FISCAL_TAX_SAVED_RATE = 0.22;

export type FiscalActionName = "resolve_fiscal_case" | "cancel_original_nfe" | "create_return_nfe" | "send_return_nfe";

interface ShopeeManualReturnOrder {
  order_sn: string;
  order_status: string | null;
  create_time: string | null;
  pay_time: string | null;
  update_time: string | null;
  total_amount: number | null;
  buyer_username: string | null;
  fulfillment_flag: string | null;
  shipping_carrier: string | null;
  shop_id: number | string | null;
  cancel_reason: string | null;
  buyer_cancel_reason: string | null;
  invoice_access_key: string | null;
  invoice_number: string | null;
  invoice_series_number: string | null;
  raw_json: {
    invoice_data?: {
      issue_date?: number | string | null;
      total_value?: number | string | null;
    };
  } | null;
}

export const FISCAL_CANCELLATION_UI_PAGE_SIZE = 80;

export function getCurrentFiscalCancellationMonth() {
  const parts = getSaoPauloDateParts(new Date());
  return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
}

export function createDefaultFiscalCancellationFilters(pageSize = FISCAL_CANCELLATION_UI_PAGE_SIZE): FiscalCancellationFilters {
  return {
    marketplace: "all",
    fiscalStatus: "all",
    action: "all",
    fulfillment: "all",
    eventMonth: getCurrentFiscalCancellationMonth(),
    eventDay: "",
    search: "",
    page: 0,
    pageSize,
  };
}

const SOURCE_VIEW = "fiscal_cancellation_audited_orders";
const PAGE_SIZE = 1000;

const ROW_SELECT = [
  "case_key",
  "marketplace",
  "marketplace_label",
  "marketplace_order_id",
  "marketplace_store_id",
  "marketplace_store_label",
  "marketplace_status",
  "marketplace_substatus",
  "return_status",
  "return_type",
  "return_reason",
  "case_type",
  "order_created_at",
  "paid_at",
  "event_at",
  "amount",
  "customer_name",
  "fulfillment_type",
  "shipping_type",
  "shipping_carrier",
  "is_full",
  "is_store_fulfilled",
  "is_paid",
  "marketplace_context",
  "data_quality_flags",
  "requires_bling_audit",
  "fiscal_pre_status",
  "recommended_action",
  "hours_from_payment_to_event",
  "within_24h_from_payment",
  "decision_status",
  "bling_lookup_status",
  "needs_manual_review",
  "original_invoice_id",
  "original_invoice_number",
  "original_invoice_series",
  "original_invoice_key",
  "original_invoice_status",
  "original_invoice_issued_at",
  "original_invoice_amount",
  "original_invoice_can_cancel",
  "return_invoice_id",
  "return_invoice_number",
  "return_invoice_series",
  "return_invoice_key",
  "return_invoice_status",
  "return_invoice_issued_at",
  "return_invoice_amount",
  "last_checked_at",
  "last_error",
  "last_emit_error",
  "fiscal_action_request_id",
  "fiscal_action_request_action",
  "fiscal_action_request_status",
  "fiscal_action_request_error",
  "fiscal_action_requested_at",
  "fiscal_action_processed_at",
  "has_return_invoice",
  "has_active_return_invoice",
].join(",");

const SUMMARY_SELECT = [
  "marketplace",
  "event_at",
  "amount",
  "return_invoice_amount",
  "original_invoice_amount",
  "decision_status",
  "bling_lookup_status",
  "return_invoice_status",
  "needs_manual_review",
  "has_active_return_invoice",
  "within_24h_from_payment",
].join(",");

const resolvedDecisionStatuses = new Set([
  "no_original_invoice_do_not_emit",
  "no_payment_do_not_emit",
  "original_invoice_cancelled",
  "return_invoice_authorized",
  "return_invoice_exists",
  "return_invoice_created",
  "return_invoice_recovered_after_error",
  "meli_full_devolution_authorized",
  "meli_full_sale_invoice_authorized",
  "meli_full_invoice_authorized",
  "meli_full_invoice_not_found",
  "meli_full_invoice_cancelled",
]);

function cleanSearch(value: string) {
  return value.trim().replace(/[%*,()]/g, " ");
}

function isLikelyShopeeOrderSearch(value: string) {
  return /^[A-Z0-9]{10,24}$/i.test(cleanSearch(value));
}

function fromEpochSeconds(value: unknown) {
  const epoch = Number(value);
  if (!Number.isFinite(epoch) || epoch <= 0) return null;
  return new Date(epoch * 1000).toISOString();
}

function isShopeeFullOrder(order: ShopeeManualReturnOrder) {
  return order.fulfillment_flag === "fulfilled_by_shopee" || order.shipping_carrier === "Full";
}

function buildManualShopeeReturnCandidate(order: ShopeeManualReturnOrder): FiscalCancellationCandidate | null {
  if (order.order_status !== "COMPLETED") return null;
  if (!order.pay_time) return null;
  if (isShopeeFullOrder(order)) return null;
  if (!order.invoice_access_key && !order.invoice_number) return null;

  const originalInvoiceIssuedAt = fromEpochSeconds(order.raw_json?.invoice_data?.issue_date);
  const originalInvoiceAmount = Number(order.raw_json?.invoice_data?.total_value ?? order.total_amount ?? 0);

  return {
    case_key: `shopee:${order.order_sn}:manual_return`,
    marketplace: "shopee",
    marketplace_label: "Shopee",
    marketplace_order_id: order.order_sn,
    marketplace_store_id: order.shop_id == null ? null : String(order.shop_id),
    marketplace_store_label: order.shop_id == null ? "Shopee" : `Shopee ${order.shop_id}`,
    marketplace_status: order.order_status,
    marketplace_substatus: order.cancel_reason || order.buyer_cancel_reason || "Devolucao manual",
    return_status: "manual_return",
    return_type: "manual",
    return_reason: "Solicitacao manual de devolucao",
    case_type: "return_or_refund",
    order_created_at: order.create_time,
    paid_at: order.pay_time,
    event_at: order.update_time ?? order.pay_time ?? order.create_time,
    amount: order.total_amount,
    customer_name: order.buyer_username,
    fulfillment_type: order.fulfillment_flag,
    shipping_type: null,
    shipping_carrier: order.shipping_carrier,
    is_full: false,
    is_store_fulfilled: true,
    is_paid: true,
    marketplace_context: {
      shop_id: order.shop_id,
      cancel_reason: order.cancel_reason,
      buyer_cancel_reason: order.buyer_cancel_reason,
      invoice_access_key: order.invoice_access_key,
      invoice_number: order.invoice_number,
      invoice_series_number: order.invoice_series_number,
    },
    data_quality_flags: ["manual_shopee_return_candidate"],
    requires_bling_audit: true,
    fiscal_pre_status: "pending_bling_audit",
    recommended_action: "create_return_nfe",
    hours_from_payment_to_event: null,
    within_24h_from_payment: false,
    decision_status: "needs_return_invoice",
    bling_lookup_status: "pending",
    needs_manual_review: false,
    original_invoice_id: null,
    original_invoice_number: order.invoice_number,
    original_invoice_series: order.invoice_series_number,
    original_invoice_key: order.invoice_access_key,
    original_invoice_status: "Autorizada",
    original_invoice_issued_at: originalInvoiceIssuedAt,
    original_invoice_amount: Number.isFinite(originalInvoiceAmount) ? originalInvoiceAmount : order.total_amount,
    original_invoice_can_cancel: false,
    return_invoice_id: null,
    return_invoice_number: null,
    return_invoice_series: null,
    return_invoice_key: null,
    return_invoice_status: null,
    return_invoice_issued_at: null,
    return_invoice_amount: null,
    last_checked_at: null,
    last_error: null,
    last_emit_error: null,
    fiscal_action_request_id: null,
    fiscal_action_request_action: null,
    fiscal_action_request_status: null,
    fiscal_action_request_error: null,
    fiscal_action_requested_at: null,
    fiscal_action_processed_at: null,
    has_return_invoice: false,
    has_active_return_invoice: false,
  };
}

async function fetchManualShopeeReturnCandidate(filters: FiscalCancellationFilters) {
  const search = cleanSearch(filters.search);
  const statusAllowsManualReturn = filters.fiscalStatus === "all" || filters.fiscalStatus === "unresolved";
  const actionAllowsManualReturn = filters.action === "all" || filters.action === "needs_return_invoice";
  const marketplaceAllowsShopee = filters.marketplace === "all" || filters.marketplace === "shopee";
  const fulfillmentAllowsStore = filters.fulfillment === "all" || filters.fulfillment === "store" || filters.fulfillment === "needs-audit";

  if (
    !isLikelyShopeeOrderSearch(search) ||
    !statusAllowsManualReturn ||
    !actionAllowsManualReturn ||
    !marketplaceAllowsShopee ||
    !fulfillmentAllowsStore
  ) {
    return null;
  }

  const { data, error } = await supabaseSG
    .from("shopee_orders")
    .select([
      "order_sn",
      "order_status",
      "create_time",
      "pay_time",
      "update_time",
      "total_amount",
      "buyer_username",
      "fulfillment_flag",
      "shipping_carrier",
      "shop_id",
      "cancel_reason",
      "buyer_cancel_reason",
      "invoice_access_key",
      "invoice_number",
      "invoice_series_number",
      "raw_json",
    ].join(","))
    .ilike("order_sn", search)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  return buildManualShopeeReturnCandidate(data as unknown as ShopeeManualReturnOrder);
}

function getMonthRange(month: string) {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText);

  if (!year || !monthIndex) return null;

  const today = getSaoPauloDateParts(new Date());
  const isCurrentMonth = today.year === year && today.month === monthIndex;
  const lastDay = new Date(year, monthIndex, 0).getDate();
  const endDay = isCurrentMonth ? today.day : lastDay;
  const paddedMonth = String(monthIndex).padStart(2, "0");

  return {
    start: `${year}-${paddedMonth}-01T00:00:00-03:00`,
    end: `${year}-${paddedMonth}-${String(endDay).padStart(2, "0")}T23:59:59-03:00`,
  };
}

function getSaoPauloDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
    day: Number(parts.find((part) => part.type === "day")?.value),
  };
}

function getCurrentDayEnd() {
  const today = getSaoPauloDateParts(new Date());
  return `${today.year}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}T23:59:59-03:00`;
}

function applyFilters(query: any, filters: FiscalCancellationFilters) {
  let q = query
    .neq("fiscal_pre_status", "ignored_full")
    .neq("fiscal_pre_status", "ignored_unpaid");

  if (filters.marketplace === "ml_full") {
    q = q.eq("marketplace", "ml").eq("is_full", true);
  } else if (filters.marketplace === "ml") {
    q = q.eq("marketplace", "ml").or("is_full.eq.false,is_full.is.null");
  } else if (filters.marketplace !== "all") {
    q = q.eq("marketplace", filters.marketplace);
  }

  if (filters.fiscalStatus === "resolved") {
    const resolvedList = Array.from(resolvedDecisionStatuses).join(",");
    q = q.or(`has_active_return_invoice.eq.true,decision_status.in.(${resolvedList})`);
  } else if (filters.fiscalStatus === "unresolved") {
    const resolvedList = Array.from(resolvedDecisionStatuses).join(",");
    q = q.eq("has_active_return_invoice", false).not("decision_status", "in", `(${resolvedList})`);
  }

  if (filters.action === "pending_audit") {
    q = q.in("decision_status", [
      "needs_bling_lookup",
      "within_24h_check_original_invoice",
      "bling_rate_limited_recheck_pending",
    ]);
  } else if (filters.action === "needs_return_invoice") {
    q = q.eq("decision_status", "needs_return_invoice");
  } else if (filters.action === "cancel_original") {
    q = q.eq("decision_status", "within_24h_cancel_original");
  } else if (filters.action === "active_return_invoice") {
    q = q.eq("has_active_return_invoice", true);
  } else if (filters.action === "cancelled_return_invoice") {
    q = q.eq("decision_status", "return_invoice_cancelled");
  } else if (filters.action === "manual_review") {
    q = q.eq("needs_manual_review", true);
  }

  if (filters.fulfillment === "store") {
    q = q.eq("is_store_fulfilled", true);
  } else if (filters.fulfillment === "needs-audit") {
    q = q.eq("requires_bling_audit", true);
  } else if (filters.fulfillment === "needs-enrichment") {
    q = q.eq("fiscal_pre_status", "needs_marketplace_enrichment");
  }

  if (filters.eventDay) {
    q = q
      .gte("event_at", `${filters.eventDay}T00:00:00-03:00`)
      .lte("event_at", `${filters.eventDay}T23:59:59-03:00`);
  } else if (filters.eventMonth !== "all") {
    const range = getMonthRange(filters.eventMonth);
    if (range) {
      q = q.gte("event_at", range.start).lte("event_at", range.end);
    } else {
      q = q.lt("event_at", "1900-01-01T00:00:00-03:00");
    }
  } else {
    q = q.lte("event_at", getCurrentDayEnd());
  }

  const search = cleanSearch(filters.search);
  if (search) {
    q = q.or(
      [
        `marketplace_order_id.ilike.%${search}%`,
        `customer_name.ilike.%${search}%`,
        `original_invoice_number.ilike.%${search}%`,
        `return_invoice_number.ilike.%${search}%`,
        `original_invoice_key.ilike.%${search}%`,
        `return_invoice_key.ilike.%${search}%`,
      ].join(","),
    );
  }

  return q;
}

async function fetchAllSummaryRows(filters: FiscalCancellationFilters) {
  const rows: FiscalCancellationCandidate[] = [];
  let from = 0;

  while (true) {
      const query = applyFilters(
        supabaseSG
        .from(SOURCE_VIEW)
        .select(SUMMARY_SELECT)
        .order("event_at", { ascending: false }),
      filters,
    ).range(from, from + PAGE_SIZE - 1);

    const { data, error } = await query;
    if (error) throw error;

    const batch = (data || []) as FiscalCancellationCandidate[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

export async function fetchAllFiscalCancellationRows(filters: FiscalCancellationFilters) {
  const rows: FiscalCancellationCandidate[] = [];
  let from = 0;

  while (true) {
    const query = applyFilters(
      supabaseSG
        .from(SOURCE_VIEW)
        .select(ROW_SELECT)
        .order("event_at", { ascending: false }),
      filters,
    ).range(from, from + PAGE_SIZE - 1);

    const { data, error } = await query;
    if (error) throw error;

    const batch = (data || []) as FiscalCancellationCandidate[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

function summarize(rows: FiscalCancellationCandidate[]): FiscalCancellationSummary {
  return rows.reduce<FiscalCancellationSummary>(
    (acc, row) => {
      acc.total += 1;
      const marketplaceKey = row.marketplace === "ml" && row.is_full ? "ml_full" : row.marketplace;
      acc.byMarketplace[marketplaceKey] = (acc.byMarketplace[marketplaceKey] ?? 0) + 1;
      const resolved = isResolvedFiscalCancellation(row);

      if (isPendingAudit(row)) acc.pendingAudit += 1;
      if (row.decision_status === "within_24h_check_original_invoice") acc.quickAudit += 1;
      if (row.decision_status === "needs_return_invoice") acc.needsReturnInvoice += 1;
      if (row.decision_status === "within_24h_cancel_original") acc.cancelOriginal += 1;
      if (row.decision_status === "original_invoice_cancelled") acc.originalCancelled += 1;
      if (["meli_full_devolution_authorized", "meli_full_sale_invoice_authorized", "meli_full_invoice_authorized", "meli_full_invoice_cancelled"].includes(String(row.decision_status ?? ""))) {
        acc.marketplaceInvoiceAuthorized += 1;
      }
      if ([
        "meli_full_devolution_issue",
        "meli_full_invoice_not_found",
        "meli_full_invoice_lookup_error",
        "meli_full_invoice_found",
      ].includes(String(row.decision_status ?? ""))) {
        acc.marketplaceInvoiceMissing += 1;
      }
      if (row.has_active_return_invoice) acc.activeReturnInvoices += 1;
      if (isAuthorizedReturn(row.return_invoice_status)) {
        acc.authorizedReturns += 1;
      }
      if (isCancelledReturn(row.return_invoice_status)) {
        acc.cancelledReturns += 1;
      }
      if (row.needs_manual_review && !resolved) acc.manualReview += 1;
      const rowAmount = Number(row.return_invoice_amount ?? row.original_invoice_amount ?? row.amount ?? 0);
      acc.amountInRadar += rowAmount;
      if (resolved) {
        acc.resolvedCases += 1;
        acc.resolvedAmount += rowAmount;
        acc.resolvedAmountByMarketplace[marketplaceKey] = (acc.resolvedAmountByMarketplace[marketplaceKey] ?? 0) + rowAmount;
        acc.taxSaved += rowAmount * FISCAL_TAX_SAVED_RATE;
      }

      return acc;
    },
    {
      total: 0,
      pendingAudit: 0,
      quickAudit: 0,
      needsReturnInvoice: 0,
      cancelOriginal: 0,
      activeReturnInvoices: 0,
      authorizedReturns: 0,
      cancelledReturns: 0,
      manualReview: 0,
      originalCancelled: 0,
      marketplaceInvoiceAuthorized: 0,
      marketplaceInvoiceMissing: 0,
      resolvedCases: 0,
      amountInRadar: 0,
      resolvedAmount: 0,
      resolvedAmountByMarketplace: {},
      taxSaved: 0,
      byMarketplace: {},
    },
  );
}

function normalizedStatus(value: string | null | undefined) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function isAuthorizedReturn(value: string | null | undefined) {
  const status = normalizedStatus(value);
  return status.includes("autorizad") || status.includes("emitida danfe") || status.includes("registrad");
}

function isCancelledReturn(value: string | null | undefined) {
  return normalizedStatus(value).includes("cancel");
}

export function isResolvedFiscalCancellation(row: Pick<FiscalCancellationCandidate, "decision_status" | "has_active_return_invoice" | "return_invoice_status">) {
  if (row.decision_status === "return_invoice_emit_error") return false;
  if (row.has_active_return_invoice) return true;
  if (resolvedDecisionStatuses.has(String(row.decision_status ?? ""))) return true;
  return isAuthorizedReturn(row.return_invoice_status);
}

export function canForceMeliFullReturnEmission(row: Pick<FiscalCancellationCandidate, "decision_status" | "return_invoice_id" | "event_at">) {
  void row;
  return false;
}

function isPendingAudit(row: FiscalCancellationCandidate) {
  return (
    !isResolvedFiscalCancellation(row) &&
    (
      row.bling_lookup_status === "pending" ||
      row.decision_status === "needs_bling_lookup" ||
      row.decision_status === "within_24h_check_original_invoice" ||
      row.decision_status === "bling_rate_limited_recheck_pending"
    )
  );
}

function isRunningAction(row: FiscalCancellationCandidate) {
  return row.fiscal_action_request_status === "queued" || row.fiscal_action_request_status === "processing";
}

function getFiscalActionForRow(row: FiscalCancellationCandidate): FiscalActionName | null {
  if (isRunningAction(row)) return null;
  if (getFiscalLogisticsInfo(row).shipmentClassification === "unknown") return null;
  if (isPendingAudit(row)) return "resolve_fiscal_case";
  if (row.decision_status === "within_24h_cancel_original") return "create_return_nfe";
  if (row.decision_status === "needs_return_invoice") return "create_return_nfe";
  if (row.decision_status === "return_invoice_emit_error" && !row.return_invoice_id) return "create_return_nfe";
  if (row.decision_status === "return_invoice_cancelled") return "create_return_nfe";
  if (canForceMeliFullReturnEmission(row)) return "create_return_nfe";
  return null;
}

function getBulkFiscalAction(row: FiscalCancellationCandidate): FiscalActionName | null {
  if (isRunningAction(row)) return null;
  if (getFiscalLogisticsInfo(row).shipmentClassification === "unknown") return null;
  if (isPendingAudit(row)) return "resolve_fiscal_case";
  if (row.decision_status === "within_24h_cancel_original") return "create_return_nfe";
  if (getFiscalActionForRow(row) === "create_return_nfe") return "create_return_nfe";
  return null;
}

function requestPayloadForAction(
  row: FiscalCancellationCandidate,
  action: FiscalActionName,
  source: "single" | "bulk",
  filters?: FiscalCancellationFilters,
) {
  const logistics = getFiscalLogisticsInfo(row);

  return {
    original_invoice_id: row.original_invoice_id,
    original_invoice_number: row.original_invoice_number,
    original_invoice_series: row.original_invoice_series,
    original_invoice_key: row.original_invoice_key,
    original_invoice_issued_at: row.original_invoice_issued_at,
    original_invoice_amount: row.original_invoice_amount,
    return_invoice_id: row.return_invoice_id,
    return_invoice_number: row.return_invoice_number,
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
    data_quality_flags: row.data_quality_flags,
    is_manual_return_candidate: row.data_quality_flags?.includes("manual_shopee_return_candidate") ?? false,
    source,
    filters: filters
      ? {
          marketplace: filters.marketplace,
          fiscalStatus: filters.fiscalStatus,
          action: filters.action,
          eventMonth: filters.eventMonth,
          eventDay: filters.eventDay,
          search: cleanSearch(filters.search),
        }
      : undefined,
    action_requested: action,
  };
}

function isDuplicateActiveRequest(error: any) {
  const message = String(error?.message ?? "");
  return error?.code === "23505" || message.includes("idx_fiscal_action_requests_active_case_action");
}

const BULK_INSERT_CHUNK_SIZE = 100;

type FiscalActionInsertPayload = {
  case_key: string;
  marketplace: string;
  marketplace_order_id: string;
  action: FiscalActionName;
  status: "queued";
  justification: string;
  requested_by: "financeiro_cancelamentos_bulk_ui";
  request_payload: ReturnType<typeof requestPayloadForAction>;
};

export function useFiscalCancellations(filters: FiscalCancellationFilters) {
  const rowsQuery = useQuery({
    queryKey: ["fiscal-cancellation-candidates", "rows", filters],
    queryFn: async () => {
      const from = filters.page * filters.pageSize;
      const to = from + filters.pageSize - 1;

      const { data, error, count } = await applyFilters(
        supabaseSG
          .from(SOURCE_VIEW)
          .select(ROW_SELECT, { count: "exact" })
          .order("event_at", { ascending: false }),
        filters,
      ).range(from, to);

      if (error) throw error;
      return {
        rows: (data || []) as FiscalCancellationCandidate[],
        total: count ?? 0,
      };
    },
    staleTime: 2 * 60 * 1000,
  });

  const summaryQuery = useQuery({
    queryKey: ["fiscal-cancellation-candidates", "summary", { ...filters, page: 0 }],
    queryFn: async () => summarize(await fetchAllSummaryRows(filters)),
    staleTime: 2 * 60 * 1000,
  });

  const manualShopeeReturnQuery = useQuery({
    queryKey: ["fiscal-cancellation-candidates", "manual-shopee-return", filters],
    queryFn: () => fetchManualShopeeReturnCandidate(filters),
    staleTime: 2 * 60 * 1000,
  });

  const baseRows = rowsQuery.data?.rows ?? [];
  const manualRows =
    filters.page === 0 && manualShopeeReturnQuery.data && !baseRows.some((row) => row.marketplace_order_id === manualShopeeReturnQuery.data?.marketplace_order_id)
      ? [manualShopeeReturnQuery.data]
      : [];
  const combinedRows = [...baseRows, ...manualRows];

  return {
    rows: combinedRows,
    total: (rowsQuery.data?.total ?? 0) + manualRows.length,
    summary: manualRows.length > 0 ? summarize(combinedRows) : summaryQuery.data,
    isLoading: rowsQuery.isLoading || summaryQuery.isLoading || manualShopeeReturnQuery.isLoading,
    isFetching: rowsQuery.isFetching || summaryQuery.isFetching || manualShopeeReturnQuery.isFetching,
    error: rowsQuery.error || summaryQuery.error || manualShopeeReturnQuery.error,
    refetch: () => {
      void rowsQuery.refetch();
      void summaryQuery.refetch();
      void manualShopeeReturnQuery.refetch();
    },
  };
}

export function useRequestFiscalAction() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      row,
      action,
      justification,
    }: {
      row: FiscalCancellationCandidate;
      action: FiscalActionName;
      justification: string;
    }) => {
      const payload = {
        case_key: row.case_key,
        marketplace: row.marketplace,
        marketplace_order_id: row.marketplace_order_id,
        action,
        status: "queued",
        justification,
        requested_by: "financeiro_cancelamentos_ui",
        request_payload: requestPayloadForAction(row, action, "single"),
      };

      const { data, error } = await supabaseSG
        .from("fiscal_action_requests")
        .insert(payload)
        .select("id,status")
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["fiscal-cancellation-candidates"] });
    },
  });
}

export function useRequestBulkFiscalActions() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      filters,
      justification,
    }: {
      filters: FiscalCancellationFilters;
      justification: string;
    }) => {
      const rows = await fetchAllFiscalCancellationRows(filters);
      const targets = rows
        .map((row) => ({ row, action: getBulkFiscalAction(row) }))
        .filter((item): item is { row: FiscalCancellationCandidate; action: FiscalActionName } => Boolean(item.action));

      let requested = 0;
      let duplicateActive = 0;
      const errors: string[] = [];

      const payloads: FiscalActionInsertPayload[] = targets.map(({ row, action }) => ({
        case_key: row.case_key,
        marketplace: row.marketplace,
        marketplace_order_id: row.marketplace_order_id,
        action,
        status: "queued",
        justification,
        requested_by: "financeiro_cancelamentos_bulk_ui",
        request_payload: requestPayloadForAction(row, action, "bulk", filters),
      }));

      for (let index = 0; index < payloads.length; index += BULK_INSERT_CHUNK_SIZE) {
        const chunk = payloads.slice(index, index + BULK_INSERT_CHUNK_SIZE);
        const { error } = await supabaseSG.from("fiscal_action_requests").insert(chunk);
        if (!error) {
          requested += chunk.length;
          continue;
        }

        for (const payload of chunk) {
          const { error: rowError } = await supabaseSG.from("fiscal_action_requests").insert(payload);
          if (!rowError) {
            requested += 1;
            continue;
          }

          if (isDuplicateActiveRequest(rowError)) {
            duplicateActive += 1;
            continue;
          }

          errors.push(`${payload.marketplace_order_id}: ${rowError.message}`);
        }
      }

      if (errors.length > 0) {
        throw new Error(errors.slice(0, 5).join(" | "));
      }

      return {
        total: rows.length,
        eligible: targets.length,
        requested,
        skipped: rows.length - targets.length,
        duplicateActive,
      };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["fiscal-cancellation-candidates"] });
    },
  });
}
