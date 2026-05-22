import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MatrixCell } from "@/components/MatrixCell";
import { useQuotationMatrix } from "@/hooks/useQuotationMatrix";
import { useUpsertAllocation } from "@/hooks/useQuoteAllocations";
import { useQuoteProcesses } from "@/hooks/useQuoteProcesses";
import { useExchangeRate } from "@/hooks/useExchangeRate";
import type { UpsertAllocationPayload } from "@/hooks/useQuoteAllocations";

interface QuotationMatrixViewProps {
  processId: string | null;
  onSelectProcess: (id: string) => void;
}

export default function QuotationMatrixView({
  processId,
  onSelectProcess,
}: QuotationMatrixViewProps) {
  const processesQuery = useQuoteProcesses();

  const {
    processItems,
    invitations,
    responseMap,
    allocationMap,
    rowTotalMap,
    minPriceMap,
    isLoading,
  } = useQuotationMatrix(processId);

  const upsertAllocation = useUpsertAllocation();
  const exchangeRateQuery = useExchangeRate();
  const exchangeRate = exchangeRateQuery.data?.rate ?? null;

  function handleSave(payload: UpsertAllocationPayload) {
    upsertAllocation.mutate(payload);
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Process selector bar */}
      <div
        className="flex items-center gap-3 px-6 py-3 border-b border-white/5 shrink-0"
        style={{ background: "var(--sg-surface-alt)" }}
      >
        <span className="text-[length:var(--sg-text-xs)] text-white/40 whitespace-nowrap">
          Processo:
        </span>
        <Select value={processId ?? ""} onValueChange={onSelectProcess}>
          <SelectTrigger className="w-72 h-8 text-xs bg-white/5 border-white/10 text-white/80 focus:ring-0 focus:ring-offset-0">
            <SelectValue placeholder="Selecione um processo..." />
          </SelectTrigger>
          <SelectContent className="bg-[#1c1c1c] border-white/10 text-white">
            {(processesQuery.data ?? []).map((p) => (
              <SelectItem
                key={p.id}
                value={p.id}
                className="text-xs text-white/80 focus:bg-white/10 focus:text-white"
              >
                {p.name} ({p.status})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Content area */}
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {/* Empty state: no process selected */}
        {processId === null && (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center px-6">
            <h3 className="text-[length:var(--sg-text-lg)] font-semibold text-white/80">
              Selecione um processo
            </h3>
            <p className="text-[length:var(--sg-text-sm)] text-white/40 max-w-md">
              Escolha um processo de cotacao acima para ver a matriz de respostas
              dos fornecedores.
            </p>
          </div>
        )}

        {/* Loading state */}
        {processId !== null && isLoading && (
          <div
            className="flex-1 p-6"
            aria-label="Carregando matriz de cotacao..."
          >
            <Skeleton className="h-10 w-full rounded bg-white/5 mb-2" />
            <Skeleton className="h-10 w-full rounded bg-white/5 mb-2" />
            <Skeleton className="h-10 w-full rounded bg-white/5 mb-2" />
          </div>
        )}

        {/* Empty state: no invitations */}
        {processId !== null && !isLoading && invitations.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center px-6">
            <h3 className="text-[length:var(--sg-text-lg)] font-semibold text-white/80">
              Nenhum fornecedor convidado
            </h3>
            <p className="text-[length:var(--sg-text-sm)] text-white/40 max-w-md">
              Este processo ainda nao tem fornecedores convidados. Adicione
              convites na aba Processos.
            </p>
          </div>
        )}

        {/* Matrix table */}
        {processId !== null && !isLoading && invitations.length > 0 && (
          <div className="flex-1 overflow-x-auto overflow-y-auto sg-scroll">
            <table className="min-w-max border-collapse">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="px-4 py-2 text-left text-[length:var(--sg-text-xs)] font-semibold text-white/40 w-48 sticky left-0 bg-[#0c0c0c] z-10"
                  >
                    Produto
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2 text-center text-[length:var(--sg-text-xs)] font-semibold text-white/40 w-16"
                  >
                    Qtd
                  </th>
                  {invitations.map((inv) => (
                    <th
                      key={inv.id}
                      scope="col"
                      className="px-3 py-2 text-center text-[length:var(--sg-text-xs)] font-semibold text-white/60 min-w-[160px]"
                    >
                      {inv.supplier_name}
                    </th>
                  ))}
                  <th
                    scope="col"
                    className="px-3 py-2 text-center text-[length:var(--sg-text-xs)] font-semibold text-white/40 w-24"
                  >
                    Alocado
                  </th>
                </tr>
              </thead>
              <tbody>
                {processItems.map((item) => {
                  const total = rowTotalMap.get(item.id) ?? 0;
                  const complete = total >= item.quantity;

                  return (
                    <tr key={item.id} className="border-t border-white/5">
                      {/* Sticky product column */}
                      <td
                        scope="row"
                        className="px-4 py-2 text-white/80 text-[length:var(--sg-text-sm)] sticky left-0 bg-[#0c0c0c] z-10"
                      >
                        {item.sku}
                      </td>

                      {/* Requested quantity */}
                      <td className="px-3 py-2 text-center text-white/40 text-[length:var(--sg-text-xs)]">
                        {item.quantity}
                      </td>

                      {/* Supplier cells */}
                      {invitations.map((inv) => {
                        const responseKey = `${inv.id}::${item.id}`;
                        const allocationKey = `${inv.supplier_id}::${item.id}`;
                        const response = responseMap.get(responseKey) ?? null;
                        const allocation =
                          allocationMap.get(allocationKey) ?? null;
                        const minPrice = minPriceMap.get(item.id);
                        const isMinPrice =
                          response?.proposed_price != null &&
                          minPrice !== undefined &&
                          response.proposed_price === minPrice;

                        return (
                          <MatrixCell
                            key={inv.id}
                            invitation={inv}
                            processItem={item}
                            response={response}
                            allocation={allocation}
                            isMinPrice={isMinPrice}
                            processId={processId}
                            onSave={handleSave}
                            exchangeRate={exchangeRate}
                          />
                        );
                      })}

                      {/* Total allocated */}
                      <td
                        className={`px-3 py-2 text-center text-[length:var(--sg-text-xs)] ${
                          complete
                            ? "text-emerald-300 font-semibold"
                            : "text-white/40"
                        }`}
                      >
                        {total} / {item.quantity}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
