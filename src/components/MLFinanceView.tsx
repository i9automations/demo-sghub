import { useEffect, useMemo, useState } from "react";
import PeriodFilter from "@/components/PeriodFilter";
import { SGKPICard } from "@/components/sg/SGKPICard";
import { SGBadge } from "@/components/sg/SGBadge";
import {
  useMLBillingInvoices,
  useMLBillingPeriodPayments,
  useMLBillingSummaryItems,
  useMLFinanceOrders,
  useMLFinanceSummary,
  type MLBillingInvoiceSummary,
  type MLBillingSummaryItem,
  type MLFinanceOrderRow,
} from "@/hooks/useMLFinance";
import { cn } from "@/lib/utils";
import { channelConfig, formatCurrency, formatNumber, formatPercent } from "@/lib/sg-utils";
import type { DateRange } from "@/lib/sg-types";

interface MLFinanceViewProps {
  range: DateRange;
  onRangeChange: (range: DateRange) => void;
}

function num(value: unknown) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function dateTimeLabel(value?: string | null) {
  if (!value) return "-";
  return new Date(value).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dateLabel(value?: string | null) {
  if (!value) return "-";
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
}

function invoicePeriodLabel(invoice: MLBillingInvoiceSummary) {
  return `${dateLabel(invoice.date_from)} a ${dateLabel(invoice.date_to)}`;
}

function invoiceStatusLabel(status?: string | null) {
  const normalized = (status ?? "").toUpperCase();
  if (normalized === "OPEN") return "Aberta";
  if (normalized === "PAID" || normalized === "CLOSED") return "Quitada";
  return status || "-";
}

function shortId(value?: string | null) {
  if (!value) return "-";
  return value.length > 12 ? `${value.slice(0, 6)}...${value.slice(-4)}` : value;
}

function statusLabel(status: string) {
  switch (status) {
    case "settled":
      return "Consolidado";
    case "billed":
      return "Billing";
    case "payment_seen":
      return "Pagamento";
    default:
      return "Estimado";
  }
}

function statusClass(status: string) {
  switch (status) {
    case "settled":
      return "text-emerald-300";
    case "billed":
      return "text-sg-info";
    case "payment_seen":
      return "text-sg-warning";
    default:
      return "text-sg-text-tertiary";
  }
}

function effectiveSellerDeductions(row: MLFinanceOrderRow) {
  const saleAmount = Math.max(num(row.paid_amount) - Math.abs(num(row.settlement_coupon_amount)), 0);
  if (row.finance_status === "settled" && row.settlement_net_amount != null) {
    return Math.max(saleAmount - num(row.settlement_net_amount), 0);
  }
  return Math.max(num(row.charges_total_effective) - num(row.financing_fee_effective), 0);
}

function expectedCharges(row: MLFinanceOrderRow, estimatedFeeRate: number) {
  if (row.finance_status === "settled" || row.finance_status === "billed") return 0;
  const saleAmount = Math.max(num(row.paid_amount) - Math.abs(num(row.settlement_coupon_amount)), 0);
  return num(row.expected_shipping_amount) + Math.max(num(row.expected_fee_floor_amount), saleAmount * estimatedFeeRate);
}

function invoiceGroupLabel(item: MLBillingSummaryItem) {
  const labels: Record<number, string> = {
    6: "Tarifas de envios Full",
    8: "Outras tarifas",
    11: "Tarifas de envios no Mercado Livre",
    14: "Tarifas de venda",
    21: "Tarifas da Minha pagina",
    24: "Tarifas por campanha de publicidade",
    32: "Taxas de parcelamento",
    37: "Tarifas do programa de afiliados",
    39: "Impostos",
  };
  if (item.group_id != null && labels[item.group_id]) return labels[item.group_id];
  return item.group_description?.trim() || item.label || item.type || "Outras tarifas";
}

function invoiceGroupSort(groupId: number | null, amount: number) {
  const preferred = [11, 14, 24, 32, 37, 39, 6, 21, 8];
  const index = groupId == null ? -1 : preferred.indexOf(groupId);
  return index === -1 ? 100000 - Math.abs(amount) : index;
}

export default function MLFinanceView({ range, onRangeChange }: MLFinanceViewProps) {
  const summary = useMLFinanceSummary(range);
  const orders = useMLFinanceOrders(range);
  const invoices = useMLBillingInvoices(range);
  const [selectedInvoiceKey, setSelectedInvoiceKey] = useState<string | null>(null);
  const data = summary.data;
  const rows = orders.data ?? [];
  const invoiceRows = invoices.data ?? [];
  const selectedInvoice = invoiceRows.find((row) => row.period_key === selectedInvoiceKey) ?? null;
  const invoiceItems = useMLBillingSummaryItems(selectedInvoice?.period_key ?? null, { enabled: !!selectedInvoice });
  const invoicePayments = useMLBillingPeriodPayments(selectedInvoice?.period_key ?? null, { enabled: !!selectedInvoice });

  useEffect(() => {
    if (invoiceRows.length === 0) {
      setSelectedInvoiceKey(null);
      return;
    }
    if (!selectedInvoiceKey || !invoiceRows.some((row) => row.period_key === selectedInvoiceKey)) {
      setSelectedInvoiceKey(invoiceRows[0].period_key);
    }
  }, [invoiceRows, selectedInvoiceKey]);

  const error = summary.error || orders.error || invoices.error || invoiceItems.error || invoicePayments.error;
  const summaryLoading = summary.isLoading && !data;

  const estimatedFeeRate = data?.estimatedFeeRate ?? 0;
  const financeTotalRevenue = num(data?.revenue);
  const financeExpectedRevenue = num(data?.expectedRevenue);
  const financeExpectedNetReceived = num(data?.expectedNetReceived);
  const financeSaleFee = num(data?.effectiveMlFee) + num(data?.effectiveMpFee);
  const financeShipping = num(data?.effectiveShippingFee);
  const financeFinancing = num(data?.effectiveFinancingFee);
  const financeFinancingOffset = num(data?.effectivePassThroughFinancingFee);
  const financeNetFinancing = num(data?.effectiveNetFinancingCost ?? Math.max(financeFinancing - financeFinancingOffset, 0));
  const financeAllDeductions = num(data?.effectiveSellerDeductionsTotal ?? data?.effectiveChargesTotal);
  const financeMpNetReceived = num(data?.settledNetReceived);
  const financeAdjustedNetReceived = num(data?.adjustedNetReceived ?? (financeMpNetReceived + financeExpectedNetReceived));
  const netRevenueForDisplay = financeTotalRevenue;
  const invoiceChargeGroups = useMemo(() => {
    const groups = new Map<string, { key: string; label: string; groupId: number | null; amount: number }>();
    for (const item of invoiceItems.data ?? []) {
      if (item.kind !== "charge") continue;
      const key = `${item.group_id ?? "x"}:${invoiceGroupLabel(item)}`;
      const current = groups.get(key) ?? {
        key,
        label: invoiceGroupLabel(item),
        groupId: item.group_id,
        amount: 0,
      };
      current.amount += num(item.amount);
      groups.set(key, current);
    }
    return Array.from(groups.values())
      .filter((row) => Math.abs(row.amount) > 0.004)
      .sort((a, b) => invoiceGroupSort(a.groupId, a.amount) - invoiceGroupSort(b.groupId, b.amount));
  }, [invoiceItems.data]);
  const invoiceBonusRows = useMemo(() => {
    return (invoiceItems.data ?? [])
      .filter((item) => item.kind === "bonus")
      .sort((a, b) => Math.abs(num(b.amount)) - Math.abs(num(a.amount)));
  }, [invoiceItems.data]);
  const invoiceBonusesTotal = invoiceBonusRows.reduce((sum, item) => sum + num(item.amount), 0);
  const invoicePaymentsRows = invoicePayments.data ?? [];

  return (
    <div className="flex-1 min-w-0 overflow-auto sg-scroll p-4 lg:p-8 max-w-[1400px]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 lg:mb-8">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-sg-text-primary">
            Financeiro Mercado Livre
          </h1>
          <p className="text-sg-sm mt-1 text-sg-text-tertiary">
            Receita liquida, repasse e descontos efetivos
          </p>
        </div>
        <PeriodFilter value={range} onChange={onRangeChange} />
      </div>

      {error ? (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-4 text-sg-sm text-red-100">
          Nao consegui carregar o financeiro ML. Aplique a migration de conciliacao e rode o sync meli-sync-finance.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 mb-4">
            <SGKPICard
              label="Fat. Liquido"
              value={summaryLoading ? "..." : formatCurrency(netRevenueForDisplay)}
              channelColor={channelConfig.ml.color}
              isPositive={netRevenueForDisplay > 0}
            />
            <SGKPICard
              label="Repasse Liquido"
              value={summaryLoading ? "..." : formatCurrency(financeMpNetReceived)}
              channelColor={channelConfig.ml.color}
              isPositive={financeMpNetReceived > 0}
            />
            <SGKPICard
              label="Descontos Efetivos"
              value={summaryLoading ? "..." : formatCurrency(financeAllDeductions)}
              channelColor={channelConfig.ml.color}
              isNegative={financeAllDeductions > 0}
            />
            <SGKPICard
              label="Pendente MP"
              value={summaryLoading ? "..." : formatCurrency(financeExpectedRevenue)}
              channelColor={channelConfig.ml.color}
              isNegative={financeExpectedRevenue > 0}
            />
            <SGKPICard
              label="Cobertura MP"
              value={summaryLoading ? "..." : formatPercent(data?.settlementCoverageRevenuePct ?? 0, 1)}
              channelColor={channelConfig.ml.color}
              isPositive={(data?.settlementCoverageRevenuePct ?? 0) >= 80}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mb-4">
            <div className="rounded-xl border bg-sg-surface border-sg-border p-4">
              <div className="flex items-center gap-2 mb-3">
                <h3 className="text-sg-sm font-semibold text-sg-text-primary">Descontos efetivos reais</h3>
                <SGBadge label="ML" variant="channel" color={channelConfig.ml.color} />
              </div>
              <div className="space-y-2 text-sg-xs">
                {[
                  ["Taxa de venda", data?.effectiveMlFee ?? data?.effectiveSaleFee ?? 0],
                  ["Taxa Mercado Pago", data?.effectiveMpFee ?? 0],
                  ["Frete seller", data?.effectiveShippingFee ?? 0],
                  ["Impostos", data?.effectiveTaxes ?? 0],
                  ["Parcelamento (custo deduzido)", data?.effectiveNetFinancingCost ?? 0],
                  ["Total descontado do repasse", financeAllDeductions],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between border-b border-sg-border-subtle pb-2 last:border-0 last:pb-0">
                    <span className="text-sg-text-tertiary">{label}</span>
                    <span className={cn(
                      "font-semibold tabular-nums",
                      label === "Total descontado do repasse" ? "text-red-300" : "text-sg-text-primary",
                    )}>{formatCurrency(value as number)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border bg-sg-surface border-sg-border p-4">
              <div className="flex items-center gap-2 mb-3">
                <h3 className="text-sg-sm font-semibold text-sg-text-primary">Base financeira</h3>
                <SGBadge label="OK" variant="success" />
              </div>
              <div className="space-y-2 text-sg-xs">
                {[
                  {
                    label: "Receita liquida",
                    orders: data?.orderCount ?? 0,
                    revenue: netRevenueForDisplay,
                    className: "text-sg-text-primary",
                  },
                  {
                    label: "Repasse liquido MP",
                    orders: data?.settledOrdersCount ?? 0,
                    revenue: financeMpNetReceived,
                    className: "text-emerald-300",
                  },
                  {
                    label: "Repasse projetado",
                    orders: data?.orderCount ?? 0,
                    revenue: financeAdjustedNetReceived,
                    className: "text-sg-text-primary",
                  },
                  {
                    label: "Pendente MP",
                    orders: data?.expectedOrdersCount ?? 0,
                    revenue: financeExpectedRevenue,
                    className: financeExpectedRevenue > 0 ? "text-sg-warning" : "text-sg-text-tertiary",
                  },
                ].map((row) => (
                  <div key={row.label} className="flex justify-between border-b border-sg-border-subtle pb-2 last:border-0 last:pb-0">
                    <span className={cn("font-semibold", row.className)}>{row.label}</span>
                    <span className="text-sg-text-primary tabular-nums">
                      {formatNumber(row.orders)} pedidos - {formatCurrency(row.revenue)}
                    </span>
                  </div>
                ))}
                {!data && (
                  <div className="text-sg-text-tertiary">Sem pedidos no periodo</div>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border overflow-hidden bg-sg-surface border-sg-border mb-4">
            <div className="flex flex-col md:flex-row md:items-center gap-2 px-5 py-4 border-b border-sg-border">
              <div className="flex items-center gap-2">
                <h3 className="text-sg-sm font-semibold text-sg-text-primary">
                  Faturas de cobrança ML
                </h3>
                <SGBadge label="Billing" variant="channel" color={channelConfig.ml.color} />
              </div>
              <span className="text-sg-xs text-sg-text-tertiary md:ml-auto">
                Tarifas efetivadas por fechamento, separadas da data da venda
              </span>
            </div>

            {invoices.isLoading ? (
              <div className="px-5 py-8 text-center text-sg-xs text-sg-text-tertiary">
                Carregando faturas...
              </div>
            ) : invoiceRows.length === 0 ? (
              <div className="px-5 py-8 text-center text-sg-xs text-sg-text-tertiary">
                Sem faturas sincronizadas para o periodo
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] border-b border-sg-border">
                  <div className="overflow-x-auto sg-scroll">
                    <table className="w-full text-sg-xs">
                      <thead>
                        <tr className="bg-sg-surface-header border-b border-sg-border text-sg-text-secondary">
                          <th className="text-left px-5 py-3 font-semibold">Fechamento</th>
                          <th className="text-left px-3 py-3 font-semibold">Periodo coberto</th>
                          <th className="text-left px-3 py-3 font-semibold">Status</th>
                          <th className="text-right px-3 py-3 font-semibold">Fatura</th>
                          <th className="text-right px-5 py-3 font-semibold">Divida</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invoiceRows.map((invoice, index) => {
                          const isSelected = invoice.period_key === selectedInvoice?.period_key;
                          return (
                            <tr
                              key={invoice.period_key}
                              onClick={() => setSelectedInvoiceKey(invoice.period_key)}
                              className={cn(
                                "border-b border-sg-border-subtle cursor-pointer transition-colors",
                                isSelected ? "bg-white/[0.07]" : index % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt",
                              )}
                            >
                              <td className="px-5 py-3 text-sg-text-primary font-medium">
                                {dateLabel(invoice.date_to)}
                              </td>
                              <td className="px-3 py-3 text-sg-text-secondary">
                                {invoicePeriodLabel(invoice)}
                              </td>
                              <td className={cn(
                                "px-3 py-3 font-semibold",
                                num(invoice.total_debt) === 0 ? "text-emerald-300" : "text-sg-warning",
                              )}>
                                {invoiceStatusLabel(invoice.period_status)}
                              </td>
                              <td className="px-3 py-3 text-right text-sg-text-primary tabular-nums">
                                {formatCurrency(invoice.bill_total_amount)}
                              </td>
                              <td className="px-5 py-3 text-right text-sg-text-primary tabular-nums">
                                {formatCurrency(invoice.total_debt)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="p-4 lg:border-l border-sg-border">
                    <div className="text-sg-xs text-sg-text-tertiary mb-2">Selecionar fatura</div>
                    <select
                      value={selectedInvoice?.period_key ?? ""}
                      onChange={(event) => setSelectedInvoiceKey(event.target.value || null)}
                      className="w-full rounded-md border border-sg-border bg-sg-surface px-3 py-2 text-sg-xs text-sg-text-primary outline-none"
                    >
                      {invoiceRows.map((invoice) => (
                        <option key={invoice.period_key} value={invoice.period_key}>
                          {dateLabel(invoice.date_to)} - {formatCurrency(invoice.bill_total_amount)}
                        </option>
                      ))}
                    </select>

                    {selectedInvoice && (
                      <div className="mt-4 space-y-2 text-sg-xs">
                        {[
                          ["Vencimento", dateLabel(selectedInvoice.expiration_date)],
                          ["Periodo", invoicePeriodLabel(selectedInvoice)],
                          ["Total da fatura", formatCurrency(selectedInvoice.bill_total_amount)],
                          ["Cobrado/pago", formatCurrency(selectedInvoice.total_collected)],
                          ["Documentos", formatNumber(selectedInvoice.document_count ?? 0)],
                          ["Atualizado", dateTimeLabel(selectedInvoice.synced_at)],
                        ].map(([label, value]) => (
                          <div key={label} className="flex justify-between border-b border-sg-border-subtle pb-2 last:border-0 last:pb-0">
                            <span className="text-sg-text-tertiary">{label}</span>
                            <span className="font-semibold text-sg-text-primary tabular-nums text-right">{value}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {selectedInvoice && (
                  <div className="grid grid-cols-1 lg:grid-cols-2">
                    <div className="p-4">
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="text-sg-xs font-semibold text-sg-text-primary">Tarifas da fatura</h4>
                        <span className="text-sg-xs text-sg-text-tertiary">
                          {invoiceItems.isLoading ? "Carregando..." : `${formatNumber(invoiceChargeGroups.length)} grupos`}
                        </span>
                      </div>
                      <div className="space-y-2 text-sg-xs">
                        {invoiceChargeGroups.map((row) => (
                          <div key={row.key} className="flex justify-between border-b border-sg-border-subtle pb-2">
                            <span className="text-sg-text-tertiary">{row.label}</span>
                            <span className="font-semibold text-sg-text-primary tabular-nums">{formatCurrency(row.amount)}</span>
                          </div>
                        ))}
                        {invoiceBonusRows.length > 0 && (
                          <div className="flex justify-between border-b border-sg-border-subtle pb-2">
                            <span className="text-sg-text-tertiary">Cancelamentos/bonificacoes</span>
                            <span className="font-semibold text-emerald-300 tabular-nums">{formatCurrency(invoiceBonusesTotal)}</span>
                          </div>
                        )}
                        <div className="flex justify-between pt-1">
                          <span className="font-semibold text-sg-text-primary">Total da fatura</span>
                          <span className="font-bold text-sg-text-primary tabular-nums">{formatCurrency(selectedInvoice.bill_total_amount)}</span>
                        </div>
                        {!invoiceItems.isLoading && invoiceChargeGroups.length === 0 && (
                          <div className="text-sg-text-tertiary">Sem itens de tarifa salvos para esta fatura</div>
                        )}
                      </div>
                    </div>

                    <div className="p-4 lg:border-l border-sg-border">
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="text-sg-xs font-semibold text-sg-text-primary">Cobranças e pagamentos</h4>
                        <span className="text-sg-xs text-sg-text-tertiary">
                          {invoicePayments.isLoading ? "Carregando..." : `${formatNumber(invoicePaymentsRows.length)} movimentos`}
                        </span>
                      </div>
                      <div className="space-y-2 text-sg-xs mb-4">
                        {[
                          ["Pagamento cobrado na operacao", selectedInvoice.operation_discount],
                          ["Pagamentos feitos", selectedInvoice.total_payment],
                          ["Cancelamentos/estornos", selectedInvoice.total_credit_note],
                          ["Total cobrado", selectedInvoice.total_collected],
                          ["Divida atual", selectedInvoice.total_debt],
                        ].map(([label, value]) => (
                          <div key={label} className="flex justify-between border-b border-sg-border-subtle pb-2 last:border-0 last:pb-0">
                            <span className="text-sg-text-tertiary">{label}</span>
                            <span className={cn(
                              "font-semibold tabular-nums",
                              num(value) < 0 ? "text-emerald-300" : num(value) > 0 ? "text-red-300" : "text-sg-text-primary",
                            )}>
                              {formatCurrency(value as number)}
                            </span>
                          </div>
                        ))}
                      </div>

                      {invoicePaymentsRows.length > 0 && (
                        <div className="max-h-[220px] overflow-auto sg-scroll">
                          <table className="w-full text-sg-xs">
                            <thead>
                              <tr className="border-b border-sg-border text-sg-text-secondary">
                                <th className="text-left py-2 pr-3 font-medium">Data</th>
                                <th className="text-left py-2 px-3 font-medium">Tipo</th>
                                <th className="text-right py-2 pl-3 font-medium">Valor</th>
                              </tr>
                            </thead>
                            <tbody>
                              {invoicePaymentsRows.slice(0, 12).map((payment) => (
                                <tr key={payment.id} className="border-b border-sg-border/50">
                                  <td className="py-2 pr-3 text-sg-text-secondary">{dateTimeLabel(payment.payment_date)}</td>
                                  <td className="py-2 px-3 text-sg-text-secondary">{payment.payment_type_description || payment.payment_type || payment.payment_method || "-"}</td>
                                  <td className="py-2 pl-3 text-right text-sg-text-primary tabular-nums">{formatCurrency(payment.payment_amount)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="rounded-xl border overflow-hidden bg-sg-surface border-sg-border">
            <div className="flex items-center gap-2 px-5 py-4 border-b border-sg-border">
              <h3 className="text-sg-sm font-semibold text-sg-text-primary">
                Pedidos consolidados
              </h3>
              <SGBadge label="ML" variant="channel" color={channelConfig.ml.color} />
            </div>

            <div className="overflow-x-auto sg-scroll">
              <table className="w-full text-sg-xs">
                <thead>
                  <tr className="bg-sg-surface-header border-b border-sg-border text-sg-text-secondary">
                    <th className="text-left px-5 py-3 font-semibold">Data</th>
                    <th className="text-left px-3 py-3 font-semibold">Pedido</th>
                    <th className="text-left px-3 py-3 font-semibold">Vinculos</th>
                    <th className="text-left px-3 py-3 font-semibold">Status</th>
                    <th className="text-right px-3 py-3 font-semibold">Venda</th>
                    <th className="text-right px-3 py-3 font-semibold">Ded. venda</th>
                    <th className="text-right px-3 py-3 font-semibold">Liquido</th>
                    <th className="text-left px-3 py-3 font-semibold">Repasse MP</th>
                    <th className="text-left px-5 py-3 font-semibold">Liberacao</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.isLoading ? (
                    <tr>
                      <td colSpan={9} className="text-center py-8 text-sg-text-tertiary">
                        Carregando pedidos consolidados...
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="text-center py-8 text-sg-text-tertiary">
                        Nenhum pedido consolidado no periodo
                      </td>
                    </tr>
                  ) : rows.map((row, index) => {
                    const firstSourceId = row.settlement_source_ids?.[0] ?? null;
                    const isEffective = row.finance_status === "settled" || row.finance_status === "billed";
                    const saleAmount = Math.max(num(row.paid_amount) - Math.abs(num(row.settlement_coupon_amount)), 0);
                    const charges = isEffective ? effectiveSellerDeductions(row) : expectedCharges(row, estimatedFeeRate);
                    const net = row.finance_status === "settled"
                      ? num(row.settlement_net_amount)
                      : row.finance_status === "payment_seen" && row.payment_net_received_amount != null
                        ? num(row.payment_net_received_amount)
                        : saleAmount - charges;
                    return (
                      <tr
                        key={row.order_id}
                        className={cn(
                          "border-b border-sg-border-subtle",
                          index % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt",
                        )}
                      >
                        <td className="px-5 py-3 text-sg-text-secondary">{dateTimeLabel(row.date_created)}</td>
                        <td className="px-3 py-3 font-medium text-sg-text-primary">{row.order_id}</td>
                        <td className="px-3 py-3 text-sg-text-secondary">
                          <div className="space-y-0.5">
                            <div>Pag. {shortId(row.payment_ids?.[0])}</div>
                            <div className={cn(firstSourceId ? "text-emerald-300" : "text-sg-text-tertiary")}>
                              Rep. {shortId(firstSourceId)}
                              {num(row.settlement_movement_count) > 1 ? ` +${num(row.settlement_movement_count) - 1}` : ""}
                            </div>
                          </div>
                        </td>
                        <td className={cn("px-3 py-3 font-semibold", statusClass(row.finance_status))}>
                          {statusLabel(row.finance_status)}
                        </td>
                        <td className="px-3 py-3 text-right text-sg-text-primary tabular-nums">
                          <div>{formatCurrency(saleAmount)}</div>
                          {Math.abs(num(row.settlement_coupon_amount)) > 0 && (
                            <div className="text-[10px] text-sg-text-tertiary">
                              bruto {formatCurrency(row.paid_amount)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right text-red-300 tabular-nums">{formatCurrency(charges)}</td>
                        <td className="px-3 py-3 text-right text-emerald-300 font-semibold tabular-nums">{formatCurrency(net)}</td>
                        <td className="px-3 py-3 text-sg-text-secondary">
                          <div className="space-y-0.5">
                            <div className="font-semibold text-emerald-300 tabular-nums">
                              {formatCurrency(row.settlement_net_amount)}
                            </div>
                            <div className="text-sg-text-tertiary">
                              {formatNumber(row.settlement_movement_count ?? 0)} movimento(s)
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3 text-sg-text-secondary">
                          {row.money_release_status || row.coverage_source} · {dateTimeLabel(row.money_release_date)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
