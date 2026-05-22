import { toast } from "sonner";
import {
  fetchAllFiscalCancellationRows,
  isResolvedFiscalCancellation,
  type FiscalCancellationCandidate,
  type FiscalCancellationFilters,
} from "@/hooks/useFiscalCancellations";
import { getFiscalLogisticsInfo } from "@/lib/fiscal-logistics";

type WorksheetWithColumns = {
  "!cols"?: Array<{ wch?: number }>;
};

export const FISCAL_CANCELLATION_EXPORT_EVENT = "sg-hub:fiscal-cancellation-export";

export type FiscalCancellationExportDetail = {
  handled: boolean;
  promise?: Promise<void>;
};

const marketplaceLabels: Record<string, string> = {
  ml: "Mercado Livre",
  ml_full: "Mercado Livre Full",
  shopee: "Shopee",
  tiktok: "TikTok Shop",
};

const fiscalStatusLabels: Record<string, string> = {
  needs_bling_lookup: "Auditar NF saida",
  within_24h_check_original_invoice: "Validar NF saida",
  no_original_invoice_do_not_emit: "NF saida nao emitida",
  no_payment_do_not_emit: "Sem pagamento",
  needs_return_invoice: "Sem entrada localizada",
  within_24h_cancel_original: "Sem entrada localizada",
  original_invoice_cancelled: "Cancelada",
  return_invoice_authorized: "NF entrada autorizada",
  return_invoice_exists: "NF entrada localizada",
  return_invoice_created: "NF entrada registrada",
  return_invoice_cancelled: "NF entrada cancelada",
  return_invoice_emit_error: "Erro fiscal anterior",
  return_invoice_emitting: "Validacao em andamento",
  return_invoice_recovered_after_error: "NF recuperada",
  bling_rate_limited_recheck_pending: "Reconsultar Bling",
  meli_full_invoice_lookup_pending: "Consultar NF Meli",
  meli_full_sale_invoice_authorized: "Full fiscal OK",
  meli_full_devolution_authorized: "Full emitiu devolucao",
  meli_full_devolution_issue: "Full com devolucao pendente",
  meli_full_invoice_authorized: "Full emitiu NF",
  meli_full_invoice_found: "NF Meli localizada",
  meli_full_invoice_not_found: "Full sem NF emitida",
  meli_full_invoice_lookup_error: "Erro NF Meli",
  meli_full_invoice_cancelled: "NF Meli cancelada",
  error: "Erro auditoria",
};

const actionLabels: Record<string, string> = {
  resolve_fiscal_case: "Validar evidencias",
  create_return_nfe: "Emitir NF de entrada",
  send_return_nfe: "Envio de entrada desativado",
  cancel_original_nfe: "Cancelamento de NF desativado",
};

const caseTypeLabels: Record<string, string> = {
  cancelled: "Cancelado",
  cancel_pending: "Cancelamento pendente",
  partial_refund: "Reembolso parcial",
  return_or_refund: "Devolucao/Reembolso",
  return_completed: "Retorno concluido",
  return_pending: "Retorno pendente",
  logistics_reimbursement: "Extravio recebido",
  unknown: "Indefinido",
};

function formatDateTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function boolLabel(value: boolean | null | undefined) {
  if (value == null) return "";
  return value ? "Sim" : "Nao";
}

function valueOrEmpty(value: unknown) {
  return value ?? "";
}

function statusLabel(value: string | null | undefined) {
  if (!value) return "";
  return fiscalStatusLabels[value] ?? value;
}

function marketplaceLabel(row: FiscalCancellationCandidate) {
  const key = row.marketplace === "ml" && row.is_full ? "ml_full" : row.marketplace;
  return marketplaceLabels[key] ?? row.marketplace_label ?? row.marketplace;
}

function caseTypeLabel(value: string | null | undefined) {
  if (!value) return "";
  return caseTypeLabels[value] ?? value;
}

function actionLabel(value: string | null | undefined) {
  if (!value) return "";
  return actionLabels[value] ?? value;
}

function fileDateStamp() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value ?? "0000";
  const month = parts.find((part) => part.type === "month")?.value ?? "00";
  const day = parts.find((part) => part.type === "day")?.value ?? "00";
  return `${year}-${month}-${day}`;
}

function reportGeneratedAt() {
  return new Date().toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildSummaryRows(rows: FiscalCancellationCandidate[], filters: FiscalCancellationFilters) {
  const byMarketplace = new Map<string, number>();
  const byFiscalStatus = new Map<string, number>();
  const byStockView = new Map<string, number>();
  const byShippingSignal = new Map<string, number>();
  const totalAmount = rows.reduce((sum, row) => {
    const logistics = getFiscalLogisticsInfo(row);
    const fiscalStatus = isResolvedFiscalCancellation(row) ? "Resolvido" : statusLabel(row.decision_status);
    byMarketplace.set(marketplaceLabel(row), (byMarketplace.get(marketplaceLabel(row)) ?? 0) + 1);
    byFiscalStatus.set(fiscalStatus, (byFiscalStatus.get(fiscalStatus) ?? 0) + 1);
    byStockView.set(logistics.stockViewLabel, (byStockView.get(logistics.stockViewLabel) ?? 0) + 1);
    byShippingSignal.set(logistics.shipmentLabel, (byShippingSignal.get(logistics.shipmentLabel) ?? 0) + 1);
    return sum + Number(row.return_invoice_amount ?? row.original_invoice_amount ?? row.amount ?? 0);
  }, 0);

  return [
    { Indicador: "Gerado em", Valor: reportGeneratedAt() },
    { Indicador: "Periodo", Valor: filters.eventDay || filters.eventMonth || "Todos" },
    { Indicador: "Marketplace", Valor: filters.marketplace === "all" ? "Todos" : (marketplaceLabels[filters.marketplace] ?? filters.marketplace) },
    { Indicador: "Status fiscal", Valor: filters.fiscalStatus === "all" ? "Todos" : statusLabel(filters.fiscalStatus) },
    { Indicador: "Busca", Valor: filters.search.trim() || "" },
    { Indicador: "Total de casos", Valor: rows.length },
    { Indicador: "Valor no radar", Valor: totalAmount },
    {},
    { Indicador: "Por marketplace", Valor: "" },
    ...Array.from(byMarketplace.entries()).map(([label, count]) => ({ Indicador: label, Valor: count })),
    {},
    { Indicador: "Por visao estoque", Valor: "" },
    ...Array.from(byStockView.entries()).map(([label, count]) => ({ Indicador: label, Valor: count })),
    {},
    { Indicador: "Por envio", Valor: "" },
    ...Array.from(byShippingSignal.entries()).map(([label, count]) => ({ Indicador: label, Valor: count })),
    {},
    { Indicador: "Por status fiscal", Valor: "" },
    ...Array.from(byFiscalStatus.entries()).map(([label, count]) => ({ Indicador: label || "Sem status", Valor: count })),
  ];
}

function buildCaseRows(rows: FiscalCancellationCandidate[]) {
  return rows.map((row) => {
    const logistics = getFiscalLogisticsInfo(row);
    const rawFiscalStatus = statusLabel(row.decision_status);

    return {
      Marketplace: marketplaceLabel(row),
      Loja: valueOrEmpty(row.marketplace_store_label),
      Pedido: row.marketplace_order_id,
      Cliente: valueOrEmpty(row.customer_name),
      "Tipo de caso": caseTypeLabel(row.case_type),
      "Pedido criado em": formatDateTime(row.order_created_at),
      "Pago em": formatDate(row.paid_at),
      "Evento fiscal": formatDateTime(row.event_at),
      "Horas ate evento": valueOrEmpty(row.hours_from_payment_to_event),
      "Status marketplace": valueOrEmpty(row.marketplace_status),
      "Substatus marketplace": valueOrEmpty(row.marketplace_substatus),
      "Status retorno": valueOrEmpty(row.return_status),
      "Motivo retorno": valueOrEmpty(row.return_reason),
      "Valor pedido": valueOrEmpty(row.amount),
      "Visao estoque": logistics.stockViewLabel,
      "Tem envio": logistics.hasShippingSignal ? "Sim" : "Nao",
      "Sinal envio": logistics.shipmentSignalLabel,
      "Destino estoque": logistics.stockViewDescription,
      "Deposito Bling ID": valueOrEmpty(logistics.blingDepositId),
      "Deposito Bling": valueOrEmpty(logistics.blingDepositName),
      "Shipment ID": valueOrEmpty(logistics.shipmentId),
      "Codigo rastreio": valueOrEmpty(logistics.trackingCode),
      "Status envio": valueOrEmpty(logistics.shippingStatus),
      "Substatus envio": valueOrEmpty(logistics.shippingSubstatus),
      "Status fiscal": isResolvedFiscalCancellation(row) ? "Resolvido" : rawFiscalStatus,
      "Detalhe status fiscal": rawFiscalStatus,
      "Consulta Bling": valueOrEmpty(row.bling_lookup_status),
      "Acao recomendada": actionLabel(row.recommended_action),
      "Revisao manual": boolLabel(row.needs_manual_review),
      "NF original ID": valueOrEmpty(row.original_invoice_id),
      "NF original numero": valueOrEmpty(row.original_invoice_number),
      "NF original serie": valueOrEmpty(row.original_invoice_series),
      "NF original chave": valueOrEmpty(row.original_invoice_key),
      "NF original status": valueOrEmpty(row.original_invoice_status),
      "NF original emissao": formatDateTime(row.original_invoice_issued_at),
      "NF original valor": valueOrEmpty(row.original_invoice_amount),
      "NF original cancelavel": boolLabel(row.original_invoice_can_cancel),
      "NF entrada/terceiro ID": valueOrEmpty(row.return_invoice_id),
      "NF entrada/terceiro numero": valueOrEmpty(row.return_invoice_number),
      "NF entrada/terceiro serie": valueOrEmpty(row.return_invoice_series),
      "NF entrada/terceiro chave": valueOrEmpty(row.return_invoice_key),
      "NF entrada/terceiro status": valueOrEmpty(row.return_invoice_status),
      "NF entrada/terceiro emissao": formatDateTime(row.return_invoice_issued_at),
      "NF entrada/terceiro valor": valueOrEmpty(row.return_invoice_amount),
      "Ultima consulta": formatDateTime(row.last_checked_at),
      "Ultimo erro": valueOrEmpty(row.last_error),
      "Erro fiscal anterior": valueOrEmpty(row.last_emit_error),
      "Acao fiscal": actionLabel(row.fiscal_action_request_action),
      "Status acao fiscal": valueOrEmpty(row.fiscal_action_request_status),
      "Erro acao fiscal": valueOrEmpty(row.fiscal_action_request_error),
      "Acao solicitada em": formatDateTime(row.fiscal_action_requested_at),
      "Acao processada em": formatDateTime(row.fiscal_action_processed_at),
      "Fulfillment": valueOrEmpty(row.fulfillment_type),
      "Tipo envio": valueOrEmpty(row.shipping_type),
      "Transportadora": valueOrEmpty(row.shipping_carrier),
      "Full": boolLabel(row.is_full),
      "Loja enviou": boolLabel(row.is_store_fulfilled),
      "Pago": boolLabel(row.is_paid),
      "Flags qualidade": row.data_quality_flags?.join(", ") ?? "",
    };
  });
}

function applyColumnWidths(sheet: WorksheetWithColumns, widths: number[]) {
  sheet["!cols"] = widths.map((wch) => ({ wch }));
}

export async function exportFiscalCancellationsExcel(rows: FiscalCancellationCandidate[], filters: FiscalCancellationFilters) {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  const summarySheet = XLSX.utils.json_to_sheet(buildSummaryRows(rows, filters), { skipHeader: false });
  const casesSheet = XLSX.utils.json_to_sheet(buildCaseRows(rows), { skipHeader: false });

  applyColumnWidths(summarySheet, [28, 24]);
  applyColumnWidths(casesSheet, [
    18, 18, 22, 28, 22, 20, 14, 20, 14, 22, 24, 22, 28, 14, 18, 12, 24, 34, 18, 18, 18, 22, 18, 18, 26, 18,
    22, 14, 16, 18, 12, 46, 18, 20, 16, 18, 16, 20, 12, 46, 20, 20, 16, 20, 30, 30, 22, 18, 30, 20, 20, 18,
    18, 18, 18, 12, 12, 28,
  ]);

  XLSX.utils.book_append_sheet(workbook, summarySheet, "Resumo");
  XLSX.utils.book_append_sheet(workbook, casesSheet, "Casos fiscais");
  XLSX.writeFile(workbook, `relatorio-financeiro-cancelamentos-${fileDateStamp()}.xlsx`, { compression: true });
}

export async function exportFiscalCancellationReport(filters: FiscalCancellationFilters) {
  const toastId = toast.loading("Gerando relatorio financeiro...");

  try {
    const rows = await fetchAllFiscalCancellationRows(filters);

    if (rows.length === 0) {
      toast.warning("Nenhum caso encontrado para exportar.", { id: toastId });
      return;
    }

    await exportFiscalCancellationsExcel(rows, filters);
    toast.success(`${rows.length} caso(s) exportado(s) em Excel.`, { id: toastId });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao exportar relatorio financeiro";
    toast.error(message, { id: toastId });
  }
}
