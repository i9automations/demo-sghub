import { type ReactNode, useCallback, useEffect, useState } from "react";
import { FilePlus2, Search, X } from "lucide-react";
import { toast } from "sonner";
import {
  type FiscalCancellationCandidate,
  type FiscalCancellationFilters,
  type FiscalActionName,
  FISCAL_CANCELLATION_UI_PAGE_SIZE,
  createDefaultFiscalCancellationFilters,
  canForceMeliFullReturnEmission,
  isResolvedFiscalCancellation,
  useFiscalCancellations,
  useRequestBulkFiscalActions,
  useRequestFiscalAction,
} from "@/hooks/useFiscalCancellations";
import { Button } from "@/components/ui/button";
import {
  FISCAL_CANCELLATION_EXPORT_EVENT,
  exportFiscalCancellationReport,
  type FiscalCancellationExportDetail,
} from "@/utils/exportFiscalCancellationsExcel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { getFiscalLogisticsInfo, type ShipmentClassification } from "@/lib/fiscal-logistics";
import FinanceiroTabs from "@/components/FinanceiroTabs";

const PAGE_SIZE = FISCAL_CANCELLATION_UI_PAGE_SIZE;
const DEFAULT_FILTERS: FiscalCancellationFilters = createDefaultFiscalCancellationFilters(PAGE_SIZE);

const marketplaceLabels: Record<string, string> = {
  all: "Todos",
  ml: "Mercado Livre",
  ml_full: "Mercado Livre Full",
  shopee: "Shopee",
  tiktok: "TikTok Shop",
};

const fiscalStatusLabels: Record<string, string> = {
  all: "Todos",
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

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const number = new Intl.NumberFormat("pt-BR");

function buildMonthOptions() {
  const options: Array<{ value: string; label: string }> = [{ value: "all", label: "Todos os meses" }];
  const startYear = 2026;
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  for (let year = currentYear; year >= startYear; year -= 1) {
    const monthFrom = year === currentYear ? currentMonth : 12;
    const monthTo = year === startYear ? 1 : 1;
    for (let month = monthFrom; month >= monthTo; month -= 1) {
      const value = `${year}-${String(month).padStart(2, "0")}`;
      const label = new Date(year, month - 1, 1).toLocaleDateString("pt-BR", {
        month: "long",
        year: "numeric",
      });
      options.push({ value, label });
    }
  }
  return options;
}

const monthOptions = buildMonthOptions();

function formatDate(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function formatDateTime(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Meli Full + venda sem reembolso ao seller + sem NF de devolucao = SG entregou,
// nao recebeu, nao tem como reaver. Fiscalmente "OK" mas financeiramente prejuizo
// total. Sinaliza pra acao (emitir NF de entrada para zerar imposto da venda).
function isMeliFullLoss(row: FiscalCancellationCandidate) {
  return (
    !!row.is_full
    && row.is_paid === false
    && row.decision_status === "meli_full_sale_invoice_authorized"
    && !row.has_active_return_invoice
  );
}

// Meli Full case onde a NF de entrada foi emitida mas SEFAZ denegou/rejeitou.
// Worker marca como return_invoice_emit_error e precisa de revisao manual pelo
// painel do Bling pra entender o motivo SEFAZ.
function isMeliFullSefazRejected(row: FiscalCancellationCandidate) {
  if (!row.is_full) return false;
  if (row.decision_status !== "return_invoice_emit_error") return false;
  return !!row.return_invoice_id || (row.return_invoice_status ?? "").toLowerCase().includes("rejeit");
}

function statusTone(row: FiscalCancellationCandidate) {
  if (isMeliFullSefazRejected(row)) return "danger";
  if (isMeliFullLoss(row)) return "danger";
  return isResolvedFiscalCancellation(row) ? "ok" : "warn";
}

function logisticsTone(classification: ShipmentClassification) {
  if (classification === "not_shipped") return "ok";
  if (classification === "shipped") return "warn";
  return "danger";
}

function stockTone(row: FiscalCancellationCandidate) {
  const destination = getFiscalLogisticsInfo(row).stockDestination;
  if (destination === "available_stock") return "ok";
  if (destination === "fictitious_stock") return "warn";
  return "danger";
}

function statusText(row: FiscalCancellationCandidate) {
  if (isMeliFullSefazRejected(row)) return "SEFAZ denegou";
  if (isMeliFullLoss(row)) return "Prejuizo Full";
  return isResolvedFiscalCancellation(row) ? "Resolvido" : "Nao resolvido";
}

function marketplaceClass(value: string) {
  if (value === "ml_full") return "fiscal-chip-ml-full";
  if (value === "ml") return "fiscal-chip-ml";
  if (value === "shopee") return "fiscal-chip-shopee";
  if (value === "tiktok") return "fiscal-chip-tiktok";
  return "";
}

function marketplaceKey(row: FiscalCancellationCandidate) {
  return row.marketplace === "ml" && row.is_full ? "ml_full" : row.marketplace;
}

function marketplaceLabel(row: FiscalCancellationCandidate) {
  const key = marketplaceKey(row);
  return marketplaceLabels[key] ?? row.marketplace_label;
}

function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("fiscal-chip", className)}>{children}</span>;
}

function StatusPill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={cn("fiscal-status", `fiscal-status-${tone}`)}>{children}</span>;
}

function KpiTile({
  label,
  value,
  hint,
  tone = "ink",
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "ink" | "green" | "amber";
}) {
  return (
    <article className="fiscal-kpi">
      <div className="fiscal-kpi-label">{label}</div>
      <div className={cn("fiscal-kpi-value", tone === "green" && "is-green", tone === "amber" && "is-amber")}>{value}</div>
      <div className="fiscal-kpi-hint">{hint}</div>
    </article>
  );
}

function InvoiceCell({
  number: invoiceNumber,
  series,
  id,
  status,
  amount,
  issuedAt,
}: {
  number: string | null;
  series: string | null;
  id: string | null;
  status: string | null;
  amount: number | null;
  issuedAt: string | null;
}) {
  const title = invoiceNumber ? `NF ${invoiceNumber}${series ? `/${series}` : ""}` : id ? `ID ${id}` : "-";
  return (
    <div className="fiscal-invoice-cell">
      <strong>{title}</strong>
      <span>{issuedAt ? formatDate(issuedAt) : status ?? "-"}</span>
      {status && issuedAt ? <span>{status}</span> : null}
      {amount != null ? <span>{money.format(Number(amount))}</span> : null}
    </div>
  );
}

function StockViewCell({ row }: { row: FiscalCancellationCandidate }) {
  if (isMeliFullSefazRejected(row)) {
    return (
      <div className="fiscal-route-cell">
        <StatusPill tone="danger">SEFAZ denegou</StatusPill>
        <span>NF {row.return_invoice_number ?? row.return_invoice_id ?? "?"} criada no Bling</span>
        <span>revisar motivo no painel Bling</span>
      </div>
    );
  }
  if (isMeliFullLoss(row)) {
    return (
      <div className="fiscal-route-cell">
        <StatusPill tone="danger">Prejuizo Full</StatusPill>
        <span>entregue + nao pago pela Meli</span>
        <span>NF entrada pendente</span>
      </div>
    );
  }

  const logistics = getFiscalLogisticsInfo(row);
  const depositReference = logistics.blingDepositId ? `#${logistics.blingDepositId}` : "-";

  return (
    <div className="fiscal-route-cell">
      <StatusPill tone={stockTone(row)}>{logistics.stockViewLabel}</StatusPill>
      <span>{logistics.stockViewDescription}</span>
      <span>{depositReference}</span>
    </div>
  );
}

function ShippingSignalCell({ row }: { row: FiscalCancellationCandidate }) {
  const logistics = getFiscalLogisticsInfo(row);
  const details = [logistics.shippingStatus, logistics.shippingSubstatus].filter(Boolean).join(" / ");

  return (
    <div className="fiscal-route-cell">
      <StatusPill tone={logisticsTone(logistics.shipmentClassification)}>{logistics.shipmentLabel}</StatusPill>
      <span>{logistics.shipmentSignalLabel}</span>
      <span>{details || row.shipping_carrier || "-"}</span>
    </div>
  );
}

function getFiscalAction(row: FiscalCancellationCandidate): FiscalActionName | null {
  if (row.fiscal_action_request_status === "queued" || row.fiscal_action_request_status === "processing") return null;
  if (getFiscalLogisticsInfo(row).shipmentClassification === "unknown") return null;
  if (
    row.decision_status === "needs_bling_lookup" ||
    row.decision_status === "within_24h_check_original_invoice" ||
    row.decision_status === "bling_rate_limited_recheck_pending"
  ) {
    return "resolve_fiscal_case";
  }
  if (row.decision_status === "within_24h_cancel_original") return "create_return_nfe";
  if (row.decision_status === "needs_return_invoice") return "create_return_nfe";
  if (row.decision_status === "return_invoice_emit_error" && !row.return_invoice_id) return "create_return_nfe";
  if (row.decision_status === "return_invoice_cancelled") return "create_return_nfe";
  if (canForceMeliFullReturnEmission(row)) return "create_return_nfe";
  return null;
}

function actionLabel(row: FiscalCancellationCandidate) {
  if (row.fiscal_action_request_status === "queued") return "Na fila";
  if (row.fiscal_action_request_status === "processing") return "Processando";
  if (row.fiscal_action_request_status === "cancelled") return "Cancelado";
  const action = getFiscalAction(row);
  if (row.fiscal_action_request_status === "failed" && action) return "Tentar de novo";
  if (action === "resolve_fiscal_case") return "Auditar e emitir";
  if (action === "create_return_nfe") return "Emitir NF";
  if (row.fiscal_action_request_status === "failed") return "Falhou";
  if (row.fiscal_action_request_status === "dry_run") return "Teste ok";
  if (row.fiscal_action_request_status === "succeeded") return "OK";
  if (isResolvedFiscalCancellation(row)) return "OK";
  if (
    row.decision_status === "needs_bling_lookup" ||
    row.decision_status === "within_24h_check_original_invoice" ||
    row.decision_status === "bling_rate_limited_recheck_pending"
  ) return "Aguardando auditoria";
  if (getFiscalLogisticsInfo(row).shipmentClassification === "unknown") return "Revisar logistica";
  return "-";
}

function defaultJustification(row: FiscalCancellationCandidate | null) {
  const logistics = row ? getFiscalLogisticsInfo(row) : null;
  const stockText = logistics ? ` Destino de estoque: ${logistics.stockViewLabel}. Envio: ${logistics.shipmentLabel}.` : "";
  return `Auditoria fiscal e emissao de NF de entrada/devolucao por cancelamento ou reembolso do marketplace.${stockText}`;
}

function defaultBulkJustification() {
  return "Auditoria fiscal e emissao em lote de NF de entrada/devolucao por cancelamento ou reembolso do marketplace, com destino NICHOS ou Estornos definido por sinal de envio.";
}

function filterSummary(filters: FiscalCancellationFilters) {
  const parts = [
    marketplaceLabels[filters.marketplace] ?? filters.marketplace,
    filters.eventDay || filters.eventMonth,
  ];
  if (filters.fiscalStatus === "resolved") parts.push("Resolvido");
  else if (filters.fiscalStatus === "unresolved") parts.push("Nao resolvido");
  if (filters.search.trim()) parts.push(`busca: ${filters.search.trim()}`);
  return parts.join(" · ");
}

function actionError(row: FiscalCancellationCandidate) {
  const message = row.fiscal_action_request_error ?? row.last_emit_error ?? "";
  if (!message) return null;
  if (message.includes("Bling web session appears expired")) return "Sessao Bling expirada";
  return message;
}

function hasRunningFiscalAction(row: FiscalCancellationCandidate) {
  return row.fiscal_action_request_status === "queued" || row.fiscal_action_request_status === "processing";
}

export default function FinanceiroCancelamentos() {
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [selectedActionRow, setSelectedActionRow] = useState<FiscalCancellationCandidate | null>(null);
  const [isBulkDialogOpen, setIsBulkDialogOpen] = useState(false);
  const [justification, setJustification] = useState("");
  const [bulkJustification, setBulkJustification] = useState("");
  const { rows, total, summary, isLoading, isFetching, error, refetch } = useFiscalCancellations(filters);
  const requestFiscalAction = useRequestFiscalAction();
  const requestBulkFiscalActions = useRequestBulkFiscalActions();

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageStart = total === 0 ? 0 : filters.page * PAGE_SIZE + 1;
  const pageEnd = Math.min(total, (filters.page + 1) * PAGE_SIZE);
  const resolved = summary?.resolvedCases ?? 0;
  const hasRunningAction = rows.some(hasRunningFiscalAction);

  useEffect(() => {
    if (!hasRunningAction) return undefined;
    const intervalId = window.setInterval(() => refetch(), 4000);
    return () => window.clearInterval(intervalId);
  }, [hasRunningAction, refetch]);

  const exportCurrentReport = useCallback(() => exportFiscalCancellationReport(filters), [filters]);

  useEffect(() => {
    const handleExportRequest = (event: Event) => {
      const detail = (event as CustomEvent<FiscalCancellationExportDetail>).detail;
      if (!detail) return;
      detail.handled = true;
      detail.promise = exportCurrentReport();
    };

    window.addEventListener(FISCAL_CANCELLATION_EXPORT_EVENT, handleExportRequest);
    return () => window.removeEventListener(FISCAL_CANCELLATION_EXPORT_EVENT, handleExportRequest);
  }, [exportCurrentReport]);

  const updateFilter = <K extends keyof FiscalCancellationFilters>(key: K, value: FiscalCancellationFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value, page: 0 }));
  };

  const setPage = (page: number) => {
    setFilters((current) => ({ ...current, page: Math.min(Math.max(page, 0), pageCount - 1) }));
  };

  const clearFilters = () => setFilters({ ...DEFAULT_FILTERS, eventMonth: filters.eventMonth });

  const openActionDialog = (row: FiscalCancellationCandidate) => {
    setSelectedActionRow(row);
    setJustification(defaultJustification(row));
  };

  const closeActionDialog = () => setSelectedActionRow(null);

  const openBulkDialog = () => {
    setIsBulkDialogOpen(true);
    setBulkJustification(defaultBulkJustification());
  };

  const closeBulkDialog = () => setIsBulkDialogOpen(false);

  const confirmActionRequest = async () => {
    if (!selectedActionRow) return;
    if (justification.trim().length < 15) {
      toast.error("A justificativa precisa ter pelo menos 15 caracteres.");
      return;
    }

    const fiscalAction = getFiscalAction(selectedActionRow);
    if (!fiscalAction) return;

    try {
      await requestFiscalAction.mutateAsync({
        row: selectedActionRow,
        action: fiscalAction,
        justification: justification.trim(),
      });
      toast.success("Emissao enviada para o worker fiscal.");
      closeActionDialog();
      refetch();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro ao enviar solicitacao fiscal";
      toast.error(message);
    }
  };

  const confirmBulkRequest = async () => {
    if (bulkJustification.trim().length < 15) {
      toast.error("A justificativa precisa ter pelo menos 15 caracteres.");
      return;
    }

    const toastId = toast.loading("Enfileirando emissoes...");

    try {
      const result = await requestBulkFiscalActions.mutateAsync({
        filters,
        justification: bulkJustification.trim(),
      });
      toast.success(
        `${number.format(result.requested)} emissoes fiscais enfileiradas. ${number.format(result.skipped + result.duplicateActive)} ignoradas pelo filtro/trava.`,
        { id: toastId },
      );
      closeBulkDialog();
      refetch();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro ao enfileirar lote fiscal";
      toast.error(message, { id: toastId });
    }
  };

  return (
    <div className="fiscal-page">
      <main className="fiscal-shell">
        <section className="fiscal-panel">
          <FinanceiroTabs />
          <div className="fiscal-header">
            <div>
              <div className="fiscal-title-row">
                <h1>Cancelamentos fiscais</h1>
                <Chip className="fiscal-chip-pink">Bling</Chip>
              </div>
              <p>Pedidos cancelados/reembolsados cruzados com NF original, evidencias de entrada e documentos do marketplace.</p>
            </div>

            <div className="fiscal-toolbar">
              <Select value={filters.eventMonth} onValueChange={(value) => updateFilter("eventMonth", value)}>
                <SelectTrigger className="fiscal-select-trigger fiscal-month-trigger">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {monthOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" onClick={() => refetch()} className="fiscal-button fiscal-button-secondary">
                Filtrar
              </Button>
              <Button
                type="button"
                onClick={openBulkDialog}
                disabled={requestBulkFiscalActions.isPending || total === 0}
                className="fiscal-button fiscal-button-primary"
              >
                <FilePlus2 className="h-4 w-4" />
                Emitir
              </Button>
            </div>
          </div>

          <div className="fiscal-kpis">
            <KpiTile label="Radar" value={number.format(summary?.total ?? 0)} hint={filters.eventMonth === "all" ? "todos os meses" : "eventos do periodo"} />
            <KpiTile label="Valor no radar" value={money.format(summary?.amountInRadar ?? 0)} hint="NF original/evidencias" />
            <KpiTile label="Efetuados" value={number.format(resolved)} hint="casos fiscais OK" tone="green" />
            <KpiTile label="Valor cancelado" value={money.format(summary?.resolvedAmount ?? 0)} hint="resolvidos no periodo" tone="green" />
            <KpiTile label="Imposto salvo" value={money.format(summary?.taxSaved ?? 0)} hint="22% do valor cancelado" tone="green" />
            <KpiTile label="Valor TikTok" value={money.format(summary?.resolvedAmountByMarketplace?.tiktok ?? 0)} hint="cancelamentos resolvidos" />
            <KpiTile label="Valor Mercado Livre" value={money.format(summary?.resolvedAmountByMarketplace?.ml ?? 0)} hint="cancelamentos resolvidos" />
            <KpiTile label="Valor ML Full" value={money.format(summary?.resolvedAmountByMarketplace?.ml_full ?? 0)} hint="cancelamentos resolvidos" />
            <KpiTile label="Valor Shopee" value={money.format(summary?.resolvedAmountByMarketplace?.shopee ?? 0)} hint="cancelamentos resolvidos" />
          </div>

          <div className="fiscal-filters">
            <Select value={filters.marketplace} onValueChange={(value) => updateFilter("marketplace", value as FiscalCancellationFilters["marketplace"])}>
              <SelectTrigger className="fiscal-select-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(marketplaceLabels).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={filters.fiscalStatus} onValueChange={(value) => updateFilter("fiscalStatus", value)}>
              <SelectTrigger className="fiscal-select-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="resolved">Resolvido</SelectItem>
                <SelectItem value="unresolved">Nao resolvido</SelectItem>
              </SelectContent>
            </Select>

            <input
              type="date"
              value={filters.eventDay}
              onChange={(event) => updateFilter("eventDay", event.target.value)}
              className="fiscal-input"
            />

            <label className="fiscal-search">
              <Search className="h-4 w-4" />
              <input value={filters.search} onChange={(event) => updateFilter("search", event.target.value)} placeholder="Pedido, NF ou cliente" />
            </label>

            <Button type="button" variant="outline" onClick={clearFilters} className="fiscal-button fiscal-button-secondary">
              <X className="h-4 w-4" />
              Limpar
            </Button>
          </div>

          <div className="fiscal-meta">
            <span>{number.format(summary?.pendingAudit ?? 0)} a auditar · {number.format(summary?.manualReview ?? 0)} em revisao</span>
            <span className="fiscal-refresh-state"><i className={isFetching ? "is-loading" : ""} />{isFetching ? "Atualizando" : "Atualizado"}</span>
          </div>

          <div className="fiscal-table-card">
            <div className="fiscal-table-scroll">
              <table className="fiscal-table">
                <thead>
                  <tr>
                    <th>Marketplace</th>
                    <th>Cliente</th>
                    <th>Pedido</th>
                    <th>Pago em</th>
                    <th>Cancelamento</th>
                    <th>Status marketplace</th>
                    <th>Visao estoque</th>
                    <th>Envio</th>
                    <th>NF original</th>
                    <th>NF entrada/terceiro</th>
                    <th>Status fiscal</th>
                    <th>Acoes</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    Array.from({ length: 8 }).map((_, index) => (
                      <tr key={index}>
                        <td colSpan={12}><div className="fiscal-skeleton" /></td>
                      </tr>
                    ))
                  ) : error ? (
                    <tr>
                      <td colSpan={12} className="fiscal-empty fiscal-danger-text">
                        {error instanceof Error ? error.message : "Erro ao carregar cancelamentos fiscais"}
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="fiscal-empty">Nenhum caso encontrado</td>
                    </tr>
                  ) : (
                    rows.map((row) => {
                      const fiscalAction = getFiscalAction(row);
                      const errorMessage = actionError(row);
                      return (
                        <tr key={row.case_key}>
                          <td><Chip className={marketplaceClass(marketplaceKey(row))}>{marketplaceLabel(row)}</Chip></td>
                          <td>
                            <strong>{row.customer_name ?? "-"}</strong>
                            <span>{row.marketplace_store_label ?? "-"}</span>
                          </td>
                          <td>
                            <strong title={row.marketplace_order_id}>{row.marketplace_order_id}</strong>
                            <span title={caseTypeLabels[row.case_type] ?? row.case_type}>{caseTypeLabels[row.case_type] ?? row.case_type}</span>
                          </td>
                          <td><strong>{formatDate(row.paid_at)}</strong></td>
                          <td>
                            <strong>{formatDateTime(row.event_at)}</strong>
                            <span>{row.hours_from_payment_to_event == null ? "-" : `${row.hours_from_payment_to_event}h`}</span>
                          </td>
                          <td>
                            <strong>{row.marketplace_status ?? "-"}</strong>
                            <span>{row.marketplace_substatus ?? row.return_status ?? row.return_reason ?? "-"}</span>
                          </td>
                          <td><StockViewCell row={row} /></td>
                          <td><ShippingSignalCell row={row} /></td>
                          <td>
                            <InvoiceCell number={row.original_invoice_number} series={row.original_invoice_series} id={row.original_invoice_id} status={row.original_invoice_status} amount={row.original_invoice_amount} issuedAt={row.original_invoice_issued_at} />
                          </td>
                          <td>
                            <InvoiceCell number={row.return_invoice_number} series={row.return_invoice_series} id={row.return_invoice_id} status={row.return_invoice_status} amount={row.return_invoice_amount} issuedAt={row.return_invoice_issued_at} />
                          </td>
                          <td>
                            <StatusPill tone={statusTone(row)}>{statusText(row)}</StatusPill>
                            {row.last_error || row.last_emit_error ? <span className="fiscal-row-error">{row.last_emit_error ?? row.last_error}</span> : null}
                          </td>
                          <td>
                            {fiscalAction ? (
                              <Button type="button" variant="outline" onClick={() => openActionDialog(row)} className="fiscal-row-button is-success">
                                {actionLabel(row)}
                              </Button>
                            ) : (
                              <strong className="fiscal-muted-action">{actionLabel(row)}</strong>
                            )}
                            {errorMessage ? <span className="fiscal-row-error">{errorMessage}</span> : null}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="fiscal-pagination">
            <span>{number.format(pageStart)}-{number.format(pageEnd)} de {number.format(total)}</span>
            <div>
              <Button type="button" variant="outline" disabled={filters.page === 0} onClick={() => setPage(filters.page - 1)} className="fiscal-page-button">Anterior</Button>
              <span>{number.format(filters.page + 1)} / {number.format(pageCount)}</span>
              <Button type="button" variant="outline" disabled={filters.page >= pageCount - 1} onClick={() => setPage(filters.page + 1)} className="fiscal-page-button">Proxima</Button>
            </div>
          </div>
        </section>
      </main>

      <AlertDialog open={Boolean(selectedActionRow)} onOpenChange={(open) => !open && closeActionDialog()}>
        <AlertDialogContent className="fiscal-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Auditar e emitir NF de entrada</AlertDialogTitle>
            <AlertDialogDescription>
              O worker audita a NF original/evidencias e, quando o caso estiver pronto, emite a NF de entrada/devolucao pelo Bling.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {selectedActionRow ? (() => {
            const logistics = getFiscalLogisticsInfo(selectedActionRow);
            return (
              <div className="fiscal-dialog-body">
                <dl>
                  <dt>Pedido</dt><dd>{selectedActionRow.marketplace_order_id}</dd>
                  <dt>Cliente</dt><dd>{selectedActionRow.customer_name ?? "-"}</dd>
                  <dt>NF original</dt><dd>{selectedActionRow.original_invoice_number ?? selectedActionRow.original_invoice_key ?? "-"}</dd>
                  <dt>Valor</dt><dd>{money.format(Number(selectedActionRow.original_invoice_amount ?? selectedActionRow.amount ?? 0))}</dd>
                  <dt>Visao estoque</dt><dd>{logistics.stockViewLabel}</dd>
                  <dt>Deposito Bling</dt><dd>{logistics.blingDepositId ? `${logistics.blingDepositName} #${logistics.blingDepositId}` : "-"}</dd>
                  <dt>Envio</dt><dd>{logistics.shipmentLabel}</dd>
                  <dt>Sinal envio</dt><dd>{logistics.shipmentSignalLabel}</dd>
                </dl>
                <label>Justificativa fiscal</label>
                <textarea value={justification} onChange={(event) => setJustification(event.target.value)} />
              </div>
            );
          })() : null}

          <AlertDialogFooter>
            <AlertDialogCancel className="fiscal-dialog-cancel">Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmActionRequest();
              }}
              disabled={requestFiscalAction.isPending}
              className="fiscal-dialog-submit"
            >
              {requestFiscalAction.isPending ? "Enviando" : "Enviar para worker"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={isBulkDialogOpen} onOpenChange={(open) => !open && closeBulkDialog()}>
        <AlertDialogContent className="fiscal-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Emitir notas do filtro</AlertDialogTitle>
            <AlertDialogDescription>
              O worker vai auditar os casos pendentes do filtro e emitir NF de entrada/devolucao para todos os casos que ficarem elegiveis.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {isBulkDialogOpen ? (
            <div className="fiscal-dialog-body">
              <dl>
                <dt>Filtro</dt><dd>{filterSummary(filters)}</dd>
                <dt>Linhas</dt><dd>{number.format(total)}</dd>
                <dt>Elegiveis</dt>
                <dd>{number.format((summary?.pendingAudit ?? 0) + (summary?.needsReturnInvoice ?? 0) + (summary?.cancelOriginal ?? 0))} a auditar/emitir</dd>
              </dl>
              <label>Justificativa fiscal</label>
              <textarea value={bulkJustification} onChange={(event) => setBulkJustification(event.target.value)} />
            </div>
          ) : null}

          <AlertDialogFooter>
            <AlertDialogCancel className="fiscal-dialog-cancel">Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmBulkRequest();
              }}
              disabled={requestBulkFiscalActions.isPending}
              className="fiscal-dialog-submit"
            >
              {requestBulkFiscalActions.isPending ? "Enfileirando" : "Enviar lote"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
