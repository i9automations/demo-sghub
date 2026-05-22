import { useEffect, useMemo, useState } from "react";
import PeriodFilter from "@/components/PeriodFilter";
import { SGKPICard } from "@/components/sg/SGKPICard";
import { SGBadge } from "@/components/sg/SGBadge";
import { useTiktokSampleShipping, useTiktokStatements, useTiktokStatementTransactions } from "@/hooks/useTiktokStatements";
import { useTiktokSalesSummary } from "@/hooks/useSalesSummary";
import { cn } from "@/lib/utils";
import { channelConfig, formatCurrency, formatNumber } from "@/lib/sg-utils";
import type { DateRange } from "@/lib/sg-types";

interface TiktokFinanceViewProps {
  range: DateRange;
  onRangeChange: (range: DateRange) => void;
}

function num(value: unknown) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function dateLabel(value?: string | null) {
  if (!value) return "-";
  return new Date(value).toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
}

function dateTimeLabel(value?: string | null) {
  if (!value) return "-";
  return new Date(value).toLocaleString("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TiktokFinanceView({ range, onRangeChange }: TiktokFinanceViewProps) {
  const statements = useTiktokStatements(range);
  const sampleShipping = useTiktokSampleShipping(range);
  const [pendingStatementId, setPendingStatementId] = useState<string | null>(null);
  const [openedStatementId, setOpenedStatementId] = useState<string | null>(null);
  const [isStatementOpen, setIsStatementOpen] = useState(false);
  const dashboardSales = useTiktokSalesSummary(range);

  useEffect(() => {
    if (!statements.data?.length) {
      setPendingStatementId(null);
      setOpenedStatementId(null);
      setIsStatementOpen(false);
      return;
    }
    if (!pendingStatementId || !statements.data.some((row) => row.id === pendingStatementId)) {
      setPendingStatementId(statements.data[0].id);
    }
    if (openedStatementId && !statements.data.some((row) => row.id === openedStatementId)) {
      setOpenedStatementId(null);
      setIsStatementOpen(false);
    }
  }, [openedStatementId, pendingStatementId, statements.data]);

  const rows = statements.data ?? [];
  const selected = rows.find((row) => row.id === openedStatementId) ?? null;
  const pendingStatement = rows.find((row) => row.id === pendingStatementId) ?? null;
  const transactions = useTiktokStatementTransactions(
    isStatementOpen ? openedStatementId : null,
    range,
  );

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, row) => {
        acc.settlement += num(row.settlement_amount);
        acc.settlementInPeriod += num(row.settlement_in_period);
        acc.revenue += num(row.revenue_amount);
        acc.fees += Math.abs(num(row.fee_amount));
        acc.shipping += Math.abs(num(row.shipping_cost_amount));
        acc.adjustments += num(row.adjustment_amount);
        if (row.payment_status === "PAID") acc.paid += 1;
        return acc;
      },
      { settlement: 0, settlementInPeriod: 0, revenue: 0, fees: 0, shipping: 0, adjustments: 0, paid: 0 },
    );
  }, [rows]);

  const detail = useMemo(() => {
    const txns = transactions.data ?? [];
    return txns.reduce(
      (acc, row) => {
        acc.count += 1;
        if (row.type === "ORDER") acc.orders += 1;
        if (row.type === "LOGISTICS_REIMBURSEMENT") acc.logistics += num(row.adjustment_amount);
        if (row.type === "PLATFORM_REIMBURSEMENT") acc.platform += num(row.adjustment_amount);
        acc.revenue += num(row.revenue_amount);
        acc.fees += Math.abs(num(row.fee_amount));
        acc.settlement += num(row.settlement_amount);
        acc.shipping += Math.abs(num(row.actual_return_shipping_fee_amount) || num(row.shipping_cost_amount));
        acc.platformCommission += Math.abs(num(row.platform_commission_amount));
        acc.affiliate += Math.abs(num(row.affiliate_commission_amount))
          + Math.abs(num(row.affiliate_ads_commission_amount))
          + Math.abs(num(row.affiliate_partner_commission_amount));
        acc.referral += Math.abs(num(row.referral_fee_amount));
        acc.transaction += Math.abs(num(row.transaction_fee_amount));
        return acc;
      },
      {
        count: 0,
        orders: 0,
        logistics: 0,
        platform: 0,
        revenue: 0,
        fees: 0,
        settlement: 0,
        shipping: 0,
        platformCommission: 0,
        affiliate: 0,
        referral: 0,
        transaction: 0,
      },
    );
  }, [transactions.data]);

  const salesRevenue = dashboardSales.data
    ? num(dashboardSales.data.revenue) + num(dashboardSales.data.buyerShippingFee)
    : totals.revenue;
  const financeError = statements.error || transactions.error || dashboardSales.error;

  return (
    <div className="flex-1 min-w-0 overflow-auto sg-scroll p-4 lg:p-8 max-w-[1400px]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 lg:mb-8">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-sg-text-primary">
            Financeiro TikTok
          </h1>
          <p className="text-sg-sm mt-1 text-sg-text-tertiary">
            Demonstrativos e repasses para conferencia
          </p>
        </div>
        <PeriodFilter value={range} onChange={onRangeChange} />
      </div>

      {financeError ? (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-4 text-sg-sm text-red-100">
          Nao consegui carregar os demonstrativos. Aplique a migration financeira e confirme as policies de leitura.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 mb-4">
            <SGKPICard
              label="Repasses das vendas"
              value={formatCurrency(totals.settlementInPeriod)}
              subtitle={`de ${formatCurrency(totals.settlement)} repassado nos ${formatNumber(rows.length)} demonstrativos`}
              channelColor={channelConfig.tiktok.color}
              isPositive={totals.settlementInPeriod > 0}
            />
            <SGKPICard
              label="Vendas Liquidas"
              value={dashboardSales.isLoading && !dashboardSales.data ? "..." : formatCurrency(salesRevenue)}
              subtitle="paid_time do periodo"
              channelColor={channelConfig.tiktok.color}
            />
            <SGKPICard
              label="Fees TikTok"
              value={formatCurrency(totals.fees)}
              subtitle="deduzidos no statement"
              channelColor={channelConfig.tiktok.color}
              isNegative={totals.fees > 0}
            />
            <SGKPICard
              label="Ajustes"
              value={formatCurrency(totals.adjustments)}
              subtitle="reembolsos e ajustes"
              channelColor={channelConfig.tiktok.color}
              isPositive={totals.adjustments > 0}
              isNegative={totals.adjustments < 0}
            />
            <SGKPICard
              label="Frete"
              value={formatCurrency(totals.shipping)}
              subtitle={`${formatNumber(totals.paid)} pagos`}
              channelColor={channelConfig.tiktok.color}
              isNegative={totals.shipping > 0}
            />
            <SGKPICard
              label="Frete amostras"
              value={sampleShipping.isLoading && !sampleShipping.data ? "..." : formatCurrency(sampleShipping.data?.totalShipping ?? 0)}
              subtitle={sampleShipping.data
                ? `${formatNumber(sampleShipping.data.invoicedOrders)}/${formatNumber(sampleShipping.data.sampleOrdersInPeriod)} no statement`
                : "amostras a criadores"}
              channelColor={channelConfig.tiktok.color}
              isNegative={(sampleShipping.data?.totalShipping ?? 0) > 0}
            />
          </div>

          <div className="rounded-xl border overflow-hidden bg-sg-surface border-sg-border mb-4">
            <div className="flex flex-col md:flex-row md:items-center gap-3 px-5 py-4 border-b border-sg-border">
              <div className="flex items-center gap-2">
                <h3 className="text-sg-sm font-semibold text-sg-text-primary">
                  Demonstrativos TikTok Shop vinculados
                </h3>
                <SGBadge label="TK" variant="channel" color={channelConfig.tiktok.color} />
              </div>
            </div>

            <div className="overflow-x-auto sg-scroll">
              <table className="w-full text-sg-xs">
                <thead>
                  <tr className="bg-sg-surface-header border-b border-sg-border text-sg-text-secondary">
                    <th className="text-left px-5 py-3 font-semibold">Data</th>
                    <th className="text-left px-3 py-3 font-semibold">Statement ID</th>
                    <th className="text-left px-3 py-3 font-semibold">Payment</th>
                    <th className="text-left px-3 py-3 font-semibold">Status</th>
                    <th className="text-right px-3 py-3 font-semibold">Vendas liquidas</th>
                    <th className="text-right px-3 py-3 font-semibold">Fees</th>
                    <th className="text-right px-3 py-3 font-semibold">Ajustes</th>
                    <th className="text-right px-3 py-3 font-semibold">Frete</th>
                    <th className="text-right px-5 py-3 font-semibold">Liquidacao</th>
                  </tr>
                </thead>
                <tbody>
                  {statements.isLoading ? (
                    <tr>
                      <td colSpan={9} className="text-center py-8 text-sg-text-tertiary">
                        Carregando demonstrativos...
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="text-center py-8 text-sg-text-tertiary">
                        Nenhum demonstrativo vinculado as vendas do periodo
                      </td>
                    </tr>
                  ) : rows.map((row, index) => {
                    const isPending = row.id === pendingStatementId;
                    const isOpened = row.id === selected?.id && isStatementOpen;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setPendingStatementId(row.id)}
                        className={cn(
                          "border-b border-sg-border-subtle cursor-pointer transition-colors",
                          isOpened ? "bg-emerald-500/[0.08]" : isPending ? "bg-white/[0.06]" : index % 2 === 0 ? "bg-sg-surface" : "bg-sg-surface-alt",
                        )}
                      >
                        <td className="px-5 py-3 text-sg-text-secondary">{dateTimeLabel(row.statement_time)}</td>
                        <td className="px-3 py-3 font-medium text-sg-text-primary">{row.id}</td>
                        <td className="px-3 py-3 text-sg-text-secondary">{row.payment_id || "-"}</td>
                        <td className={cn("px-3 py-3 font-semibold", row.payment_status === "PAID" ? "text-sg-success" : "text-sg-warning")}>
                          {row.payment_status || "-"}
                        </td>
                        <td className="px-3 py-3 text-right text-sg-text-primary tabular-nums">{formatCurrency(row.revenue_amount)}</td>
                        <td className="px-3 py-3 text-right text-red-300 tabular-nums">{formatCurrency(Math.abs(num(row.fee_amount)))}</td>
                        <td className="px-3 py-3 text-right text-sg-text-primary tabular-nums">{formatCurrency(row.adjustment_amount)}</td>
                        <td className="px-3 py-3 text-right text-red-300 tabular-nums">{formatCurrency(Math.abs(num(row.shipping_cost_amount)))}</td>
                        <td className="px-5 py-3 text-right text-emerald-300 font-semibold tabular-nums">{formatCurrency(row.settlement_amount)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col md:flex-row md:items-center gap-3 px-5 py-4 border-t border-sg-border bg-sg-surface-alt/40">
              <span className="text-sg-xs text-sg-text-tertiary">Selecionar statement</span>
              <select
                value={pendingStatementId ?? ""}
                onChange={(event) => setPendingStatementId(event.target.value || null)}
                className="min-w-[260px] rounded-md border border-sg-border bg-sg-surface px-3 py-2 text-sg-xs text-sg-text-primary outline-none"
              >
                {rows.map((row) => (
                  <option key={row.id} value={row.id}>
                    {dateLabel(row.statement_time)} - {row.id}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!pendingStatementId}
                onClick={() => {
                  setOpenedStatementId(pendingStatementId);
                  setIsStatementOpen(true);
                }}
                className="rounded-md border border-sg-border bg-sg-surface px-4 py-2 text-sg-xs font-semibold text-sg-text-primary transition-colors hover:bg-sg-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                Ok
              </button>
              {isStatementOpen && (
                <button
                  type="button"
                  onClick={() => setIsStatementOpen(false)}
                  className="rounded-md border border-sg-border bg-transparent px-4 py-2 text-sg-xs font-semibold text-sg-text-secondary transition-colors hover:text-sg-text-primary"
                >
                  Ocultar conferencia
                </button>
              )}
              {pendingStatement && (
                <span className="text-sg-xs text-sg-text-tertiary md:ml-auto">
                  {dateTimeLabel(pendingStatement.statement_time)} - {formatNumber(pendingStatement.order_count ?? 0)} pedidos
                </span>
              )}
            </div>
          </div>

          {selected && isStatementOpen && (
            <div className="rounded-xl border bg-sg-surface border-sg-border p-4 lg:p-5">
              <div className="flex flex-col md:flex-row md:items-center gap-2 mb-4">
                <div>
                  <h3 className="text-sg-sm font-semibold text-sg-text-primary">
                    Conferencia do statement
                  </h3>
                  <p className="text-sg-xs text-sg-text-tertiary mt-1">
                    {selected.id} - vendas filtradas vinculadas a este demonstrativo
                  </p>
                </div>
                <span className="md:ml-auto text-sg-xs text-sg-text-tertiary">
                  {transactions.isLoading ? "Carregando transactions..." : `${formatNumber(detail.count)} transactions`}
                </span>
                <button
                  type="button"
                  onClick={() => setIsStatementOpen(false)}
                  className="rounded-md border border-sg-border px-3 py-1.5 text-sg-xs font-semibold text-sg-text-secondary transition-colors hover:text-sg-text-primary"
                >
                  Ocultar
                </button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4">
                <SGKPICard label="Pedidos no Statement" value={formatNumber(detail.orders)} size="sm" channelColor={channelConfig.tiktok.color} />
                <SGKPICard label="Taxas TikTok" value={formatCurrency(detail.platformCommission + detail.referral + detail.transaction)} size="sm" channelColor={channelConfig.tiktok.color} isNegative />
                <SGKPICard label="Comissao Afiliados" value={formatCurrency(detail.affiliate)} size="sm" channelColor={channelConfig.tiktok.color} isNegative={detail.affiliate > 0} />
                <SGKPICard label="Extravios Recebidos" value={formatCurrency(detail.logistics)} size="sm" channelColor={channelConfig.tiktok.color} isPositive={detail.logistics > 0} />
              </div>

              <div className="max-h-[520px] overflow-auto sg-scroll">
                <table className="w-full text-sg-xs">
                  <thead>
                    <tr className="border-b border-sg-border text-sg-text-secondary">
                      <th className="text-left py-2 px-3 font-medium">Tipo</th>
                      <th className="text-left py-2 px-3 font-medium">Pedido</th>
                      <th className="text-right py-2 px-3 font-medium">Receita</th>
                      <th className="text-right py-2 px-3 font-medium">Fee</th>
                      <th className="text-right py-2 px-3 font-medium">Ajuste</th>
                      <th className="text-right py-2 px-3 font-medium">Settlement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(transactions.data ?? []).slice(0, 80).map((row) => (
                      <tr key={row.id} className="border-b border-sg-border/50">
                        <td className="py-2 px-3 text-sg-text-primary font-medium">{row.type}</td>
                        <td className="py-2 px-3 text-sg-text-secondary">{row.order_id || row.adjustment_order_id || "-"}</td>
                        <td className="py-2 px-3 text-right text-sg-text-primary tabular-nums">{formatCurrency(row.revenue_amount)}</td>
                        <td className="py-2 px-3 text-right text-red-300 tabular-nums">{formatCurrency(Math.abs(num(row.fee_amount)))}</td>
                        <td className="py-2 px-3 text-right text-sg-text-primary tabular-nums">{formatCurrency(row.adjustment_amount)}</td>
                        <td className="py-2 px-3 text-right text-emerald-300 tabular-nums">{formatCurrency(row.settlement_amount)}</td>
                      </tr>
                    ))}
                    {!transactions.isLoading && (transactions.data ?? []).length === 0 && (
                      <tr>
                        <td colSpan={6} className="text-center py-6 text-sg-text-tertiary">
                          Sem transactions salvas para este statement
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
