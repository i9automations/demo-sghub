import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import {
  DEFAULT_SEFAZ_FILTERS,
  SEFAZ_PAGE_SIZE,
  type SefazDocTypeFilter,
  type SefazDocumentRow,
  type SefazStatusFilter,
  useSefazDocuments,
  useSefazSyncState,
} from "@/hooks/useSefazDocuments";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import FinanceiroTabs from "@/components/FinanceiroTabs";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const number = new Intl.NumberFormat("pt-BR");

function buildMonthOptions() {
  const options: Array<{ value: string; label: string }> = [{ value: "all", label: "Todos os meses" }];
  const startYear = 2026;
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  for (let year = currentYear; year >= startYear; year -= 1) {
    const monthFrom = year === currentYear ? currentMonth : 12;
    for (let month = monthFrom; month >= 1; month -= 1) {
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

const statusLabels: Record<string, string> = {
  authorized: "Autorizada",
  cancelled: "Cancelada",
  denied: "Denegada",
  received: "Resumo recebido",
};

const docTypeLabels: Record<string, string> = {
  NFe: "NFe",
  resNFe: "Resumo NFe",
  procEventoNFe: "Evento NFe",
};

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

function formatDate(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function formatCnpj(value: string | null) {
  if (!value) return "-";
  const digits = value.replace(/\D/g, "").padStart(14, "0");
  if (digits.length !== 14) return value;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

function statusTone(status: string | null): "ok" | "warn" | "muted" {
  if (status === "authorized") return "ok";
  if (status === "cancelled" || status === "denied") return "warn";
  return "muted";
}

function StatusPill({ status }: { status: string | null }) {
  const tone = statusTone(status);
  const label = status ? statusLabels[status] ?? status : "-";
  return <span className={`fiscal-status fiscal-status-${tone}`}>{label}</span>;
}

function shortKey(key: string | null): string {
  if (!key) return "-";
  if (key.length <= 14) return key;
  return `${key.slice(0, 4)}…${key.slice(-10)}`;
}

export default function FinanceiroNFEsRecebidas() {
  const [filters, setFilters] = useState(DEFAULT_SEFAZ_FILTERS);
  const { data, isLoading, isFetching, error, refetch } = useSefazDocuments(filters);
  const syncStateQuery = useSefazSyncState();

  const total = data?.total ?? 0;
  const rows = data?.rows ?? [];
  const pageCount = Math.max(1, Math.ceil(total / SEFAZ_PAGE_SIZE));
  const pageStart = total === 0 ? 0 : filters.page * SEFAZ_PAGE_SIZE + 1;
  const pageEnd = Math.min(total, (filters.page + 1) * SEFAZ_PAGE_SIZE);

  const lastSyncLabel = useMemo(() => {
    const value = syncStateQuery.data?.last_synced_at ?? data?.lastSyncAt ?? null;
    return value ? formatDateTime(value) : "—";
  }, [data?.lastSyncAt, syncStateQuery.data?.last_synced_at]);

  const updateFilter = <K extends keyof typeof filters>(key: K, value: (typeof filters)[K]) => {
    setFilters((current) => ({ ...current, [key]: value, page: 0 }));
  };

  const setPage = (page: number) => {
    setFilters((current) => ({ ...current, page: Math.min(Math.max(page, 0), pageCount - 1) }));
  };

  const clearFilters = () => setFilters({ ...DEFAULT_SEFAZ_FILTERS, eventMonth: filters.eventMonth });

  return (
    <div className="fiscal-page">
      <main className="fiscal-shell">
        <section className="fiscal-panel">
          <FinanceiroTabs />

          <div className="fiscal-header">
            <div>
              <div className="fiscal-title-row">
                <h1>NFs recebidas</h1>
                <span className="fiscal-chip fiscal-chip-pink">SEFAZ DF-e</span>
              </div>
              <p>Apenas NFs que terceiros emitem contra Saint Germain (CNPJ 40.772.534/0001-50) — puxado via certificado A1 do Distribuição DF-e. As notas que a SG emite não entram aqui.</p>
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
            </div>
          </div>

          <div className="fiscal-filters">
            <Select value={filters.status} onValueChange={(value) => updateFilter("status", value as SefazStatusFilter)}>
              <SelectTrigger className="fiscal-select-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os status</SelectItem>
                <SelectItem value="authorized">Autorizada</SelectItem>
                <SelectItem value="cancelled">Cancelada</SelectItem>
                <SelectItem value="denied">Denegada</SelectItem>
                <SelectItem value="received">Resumo recebido</SelectItem>
                <SelectItem value="other">Outros</SelectItem>
              </SelectContent>
            </Select>

            <Select value={filters.documentType} onValueChange={(value) => updateFilter("documentType", value as SefazDocTypeFilter)}>
              <SelectTrigger className="fiscal-select-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os tipos</SelectItem>
                <SelectItem value="NFe">NFe</SelectItem>
                <SelectItem value="resNFe">Resumo NFe</SelectItem>
                <SelectItem value="procEventoNFe">Evento NFe</SelectItem>
                <SelectItem value="other">Outros</SelectItem>
              </SelectContent>
            </Select>

            <label className="fiscal-search">
              <Search className="h-4 w-4" />
              <input
                value={filters.search}
                onChange={(event) => updateFilter("search", event.target.value)}
                placeholder="Emissor, CNPJ ou numero"
              />
            </label>

            <Button type="button" variant="outline" onClick={clearFilters} className="fiscal-button fiscal-button-secondary">
              <X className="h-4 w-4" />
              Limpar
            </Button>
          </div>

          <div className="fiscal-meta">
            <span>{number.format(total)} documentos · ultima sync SEFAZ: {lastSyncLabel}</span>
            <span className="fiscal-refresh-state">
              <i className={isFetching ? "is-loading" : ""} />
              {isFetching ? "Atualizando" : "Atualizado"}
            </span>
          </div>

          <div className="fiscal-table-card">
            <div className="fiscal-table-scroll">
              <table className="fiscal-table">
                <thead>
                  <tr>
                    <th>Emissor</th>
                    <th>Numero</th>
                    <th>Tipo</th>
                    <th>Status</th>
                    <th>Data emissao</th>
                    <th>Valor</th>
                    <th>Chave de acesso</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    Array.from({ length: 8 }).map((_, index) => (
                      <tr key={index}>
                        <td colSpan={7}><div className="fiscal-skeleton" /></td>
                      </tr>
                    ))
                  ) : error ? (
                    <tr>
                      <td colSpan={7} className="fiscal-empty fiscal-danger-text">
                        {error instanceof Error ? error.message : "Erro ao carregar documentos SEFAZ"}
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="fiscal-empty">Nenhum documento encontrado</td>
                    </tr>
                  ) : (
                    rows.map((row: SefazDocumentRow) => (
                      <tr key={row.access_key}>
                        <td>
                          <strong title={row.issuer_name ?? ""}>{row.issuer_name ?? "-"}</strong>
                          <span title={row.issuer_cnpj ?? ""}>{formatCnpj(row.issuer_cnpj)}</span>
                        </td>
                        <td>
                          <strong>{row.invoice_number ?? "-"}</strong>
                          <span>{row.invoice_series ? `Serie ${row.invoice_series}` : "-"}</span>
                        </td>
                        <td>{docTypeLabels[row.document_type] ?? row.document_type}</td>
                        <td>
                          <StatusPill status={row.status} />
                          {row.status_reason ? <span title={row.status_reason}>{row.status_reason}</span> : null}
                        </td>
                        <td>
                          <strong>{formatDate(row.issued_at)}</strong>
                          <span>{row.issued_at ? formatDateTime(row.issued_at).split(", ")[1] ?? "" : ""}</span>
                        </td>
                        <td><strong>{row.total_amount != null ? money.format(Number(row.total_amount)) : "-"}</strong></td>
                        <td>
                          <span className="fiscal-code" title={row.access_key}>{shortKey(row.access_key)}</span>
                        </td>
                      </tr>
                    ))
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
    </div>
  );
}
