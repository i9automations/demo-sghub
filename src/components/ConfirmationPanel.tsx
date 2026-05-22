import { useState, useMemo } from "react";
import { Check, Copy, Loader2, ChevronDown, ChevronRight } from "lucide-react";
import { toast } from "sonner";

import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { SGBadge } from "@/components/sg/SGBadge";
import PaymentCard from "@/components/PaymentCard";

import { useQuoteProcesses, useUpdateQuoteProcess } from "@/hooks/useQuoteProcesses";
import { useQuoteAllocationsWithData } from "@/hooks/useQuoteAllocationsWithData";
import { useConfirmAllocation } from "@/hooks/useConfirmAllocation";
import {
  buildConfirmationMessage,
  copyToClipboard,
  aggregateTooling,
  calcGrandTotal,
} from "@/utils/buildConfirmationMessage";
import type { ConfirmationItem } from "@/utils/buildConfirmationMessage";
import type { SGQuoteProcess } from "@/lib/sg-types";

// ── Constants ────────────────────────────────────────────────────

const PROCESS_STATUS_BADGE: Record<
  SGQuoteProcess["status"],
  { variant: "info" | "warning" | "success" | "danger"; label: string }
> = {
  open: { variant: "info", label: "Aberto" },
  quoting: { variant: "warning", label: "Em Cotacao" },
  finalized: { variant: "success", label: "Finalizado" },
  cancelled: { variant: "danger", label: "Cancelado" },
};

// ── Types ────────────────────────────────────────────────────────

interface SupplierGroup {
  supplierId: string;
  supplierName: string;
  allocations: Array<{
    id: string;
    process_id: string;
    process_item_id: string;
    supplier_id: string;
    allocated_quantity: number;
    final_price: number | null;
    status: string;
    purchase_order_id: string | null;
    created_at: string;
    sku: string;
    quantity: number;
    tooling_prices: Record<string, number> | null;
    bath_type: string | null;
    tool_type: string | null;
  }>;
}

// ── ConfirmationPanel ────────────────────────────────────────────

export default function ConfirmationPanel() {
  const [selectedProcessId, setSelectedProcessId] = useState<string | null>(null);
  const [expectedDates, setExpectedDates] = useState<Record<string, string>>({});
  const [collapsedItems, setCollapsedItems] = useState<Set<string>>(new Set());

  const processesQuery = useQuoteProcesses();
  const allocationsQuery = useQuoteAllocationsWithData(selectedProcessId);
  const confirmAllocation = useConfirmAllocation();
  const updateProcess = useUpdateQuoteProcess();

  const allProcesses = processesQuery.data ?? [];
  const processes = allProcesses.filter(
    (p) => p.status === "quoting" || p.status === "finalized"
  );

  const selectedProcess = allProcesses.find((p) => p.id === selectedProcessId) ?? null;
  const allocations = allocationsQuery.data ?? [];

  const unconfirmedCount = allocations.filter((a) => a.status !== "confirmed").length;

  // Group allocations by supplier
  const supplierGroups = useMemo((): SupplierGroup[] => {
    const map = new Map<string, SupplierGroup>();

    for (const allocation of allocations) {
      const supplier = allocation.sg_suppliers as { id: string; name: string; contact_name: string };
      const processItem = allocation.sg_quote_process_items as { id: string; sku: string; quantity: number; bath_type: string | null; tool_type: string | null };

      if (!map.has(supplier.id)) {
        map.set(supplier.id, {
          supplierId: supplier.id,
          supplierName: supplier.name,
          allocations: [],
        });
      }

      map.get(supplier.id)!.allocations.push({
        id: allocation.id,
        process_id: allocation.process_id,
        process_item_id: allocation.process_item_id,
        supplier_id: allocation.supplier_id,
        allocated_quantity: allocation.allocated_quantity,
        final_price: allocation.final_price,
        status: allocation.status,
        purchase_order_id: allocation.purchase_order_id,
        created_at: allocation.created_at,
        sku: processItem.sku,
        quantity: processItem.quantity,
        tooling_prices: allocation.tooling_prices ?? null,
        bath_type: processItem.bath_type,
        tool_type: processItem.tool_type,
      });
    }

    return Array.from(map.values());
  }, [allocations]);

  const toggleItems = (supplierId: string) => {
    setCollapsedItems((prev) => {
      const next = new Set(prev);
      if (next.has(supplierId)) next.delete(supplierId);
      else next.add(supplierId);
      return next;
    });
  };

  // Confirm all unconfirmed allocations for a supplier group at once
  const handleConfirmGroup = (group: SupplierGroup, date: string) => {
    if (!selectedProcess || !date) return;
    const unconfirmed = group.allocations.filter((a) => a.status === "allocated");
    for (const alloc of unconfirmed) {
      confirmAllocation.mutate({
        allocation: {
          id: alloc.id,
          process_id: alloc.process_id,
          process_item_id: alloc.process_item_id,
          supplier_id: alloc.supplier_id,
          allocated_quantity: alloc.allocated_quantity,
          final_price: alloc.final_price,
          status: alloc.status as "allocated" | "confirmed" | "cancelled",
          purchase_order_id: alloc.purchase_order_id,
          created_at: alloc.created_at,
        },
        processName: selectedProcess.name,
        supplierName: group.supplierName,
        sku: alloc.sku,
        expectedAt: date,
      });
    }
  };

  return (
    <div className="flex flex-1 h-full min-h-0">
      {/* Left column: process list */}
      <div className="w-[280px] shrink-0 border-r border-sg-border overflow-y-auto">
        <div className="p-4">
          <h2 className="text-[16px] font-semibold text-sg-text-primary">Processos</h2>
        </div>

        {processesQuery.isLoading ? (
          <div className="px-4 space-y-2">
            {[...Array(3)].map((_, i) => (
              <Skeleton key={i} className="h-14 rounded-lg bg-white/[0.06]" />
            ))}
          </div>
        ) : processes.length === 0 ? (
          <div className="px-4 py-6 text-center text-sg-text-tertiary text-[13px]">
            <p>Nenhum processo em cotacao ou finalizado.</p>
          </div>
        ) : (
          processes.map((p) => {
            const badge = PROCESS_STATUS_BADGE[p.status];
            const isSelected = p.id === selectedProcessId;
            return (
              <div
                key={p.id}
                onClick={() => setSelectedProcessId(p.id)}
                className={`px-4 py-3 cursor-pointer hover:bg-white/5 transition-colors ${
                  isSelected ? "border-l-2 border-white/40 bg-white/5" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[14px] text-sg-text-primary truncate">{p.name}</p>
                  <SGBadge variant={badge.variant} label={badge.label} />
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Right column: allocation detail */}
      <div className="flex-1 overflow-y-auto p-6">
        {!selectedProcessId ? (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-center">
            <p className="text-[16px] font-semibold text-sg-text-secondary">
              Nenhum processo selecionado
            </p>
            <p className="text-[13px] text-sg-text-tertiary">
              Selecione um processo na lista para visualizar e confirmar as alocacoes.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Panel header */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-3">
                  <h1 className="text-[20px] font-semibold text-sg-text-primary">
                    {selectedProcess?.name}
                  </h1>
                  {selectedProcess && (
                    <SGBadge
                      variant={PROCESS_STATUS_BADGE[selectedProcess.status].variant}
                      label={PROCESS_STATUS_BADGE[selectedProcess.status].label}
                    />
                  )}
                </div>
                {unconfirmedCount > 0 && (
                  <p className="text-sg-warning text-[13px] mt-1">
                    {unconfirmedCount} alocacao{unconfirmedCount !== 1 ? "es" : ""} ainda nao confirmada{unconfirmedCount !== 1 ? "s" : ""}
                  </p>
                )}
              </div>

              {/* Finalizar Processo button with AlertDialog */}
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <button className="px-3 py-2 rounded-lg text-xs font-semibold bg-white/5 border border-white/[0.07] hover:bg-white/10 text-sg-text-primary transition-colors shrink-0">
                    Finalizar Processo
                  </button>
                </AlertDialogTrigger>
                <AlertDialogContent className="bg-sg-surface border-sg-border">
                  <AlertDialogHeader>
                    <AlertDialogTitle className="text-sg-text-primary">
                      Finalizar processo?
                    </AlertDialogTitle>
                    <AlertDialogDescription className="text-sg-text-secondary">
                      Essa acao marcara o processo como encerrado. Alocacoes nao confirmadas permanecerao pendentes.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel className="bg-transparent border-sg-border text-sg-text-secondary">
                      Cancelar
                    </AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => {
                        if (!selectedProcessId) return;
                        updateProcess.mutate(
                          { id: selectedProcessId, status: "finalized" },
                          { onSuccess: () => toast.success("Processo finalizado") }
                        );
                      }}
                      disabled={updateProcess.isPending}
                    >
                      Finalizar
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>

            {/* Supplier-grouped allocation cards */}
            {allocationsQuery.isLoading ? (
              <div className="space-y-4">
                {[...Array(3)].map((_, i) => (
                  <Skeleton key={i} className="h-32 w-full rounded-xl" />
                ))}
              </div>
            ) : supplierGroups.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-[16px] font-semibold text-sg-text-secondary">
                  Sem alocacoes
                </p>
                <p className="text-[13px] text-sg-text-tertiary mt-1">
                  Este processo ainda nao possui alocacoes confirmadas na matriz de cotacao.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {supplierGroups.map((group) => {
                  const messageItems: ConfirmationItem[] = group.allocations.map((a) => ({
                    sku: a.sku,
                    quantity: a.allocated_quantity,
                    finalPrice: a.final_price,
                    tooling: a.tooling_prices,
                  }));
                  const message = buildConfirmationMessage(group.supplierName, messageItems);

                  const allConfirmed = group.allocations.every((a) => a.status === "confirmed");
                  const someUnconfirmed = group.allocations.some((a) => a.status === "allocated");
                  const isCollapsed = collapsedItems.has(group.supplierId);
                  const groupTotal = calcGrandTotal(messageItems);
                  const toolingAgg = aggregateTooling(messageItems);

                  return (
                    <div
                      key={group.supplierId}
                      className="bg-white/5 border border-white/[0.07] rounded-xl p-4 space-y-4"
                    >
                      {/* Supplier header */}
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => toggleItems(group.supplierId)}
                            className="p-0.5 rounded hover:bg-white/10 text-sg-text-secondary transition-colors"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </button>
                          <div>
                            <p className="text-[16px] font-semibold text-sg-text-primary">
                              {group.supplierName}
                            </p>
                            <p className="text-[13px] text-sg-text-secondary">
                              {group.allocations.length} item{group.allocations.length !== 1 ? "s" : ""}
                              {" · "}
                              <span className="text-sg-text-primary font-medium">
                                US$ {groupTotal.toFixed(2)}
                              </span>
                            </p>
                          </div>
                        </div>
                        <div>
                          {allConfirmed ? (
                            <SGBadge variant="success" label="Confirmado" />
                          ) : (
                            <SGBadge variant="warning" label="Alocado" />
                          )}
                        </div>
                      </div>

                      {/* Collapsible items table */}
                      {!isCollapsed && (
                        <div className="space-y-1">
                          {group.allocations.map((alloc) => {
                            const unitPrice = alloc.final_price ?? 0;
                            const skuSubtotal = unitPrice * alloc.allocated_quantity;

                            return (
                              <div
                                key={alloc.id}
                                className="flex items-center justify-between py-1.5 px-2 rounded-lg hover:bg-white/[0.03]"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="text-[13px] text-sg-text-primary">{alloc.sku}</span>
                                  {alloc.tool_type && (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-white/[0.06] text-sg-text-tertiary">
                                      {alloc.tool_type}
                                    </span>
                                  )}
                                  {alloc.bath_type && (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-white/[0.06] text-sg-text-tertiary">
                                      {alloc.bath_type}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-3">
                                  <span className="text-[13px] text-sg-text-secondary">
                                    {alloc.allocated_quantity} pcs
                                  </span>
                                  <span className="text-[13px] text-sg-text-secondary">
                                    US$ {unitPrice.toFixed(2)}/pc
                                  </span>
                                  <span className="text-[13px] text-sg-text-primary font-medium">
                                    US$ {skuSubtotal.toFixed(2)}
                                  </span>
                                  {alloc.status === "confirmed" ? (
                                    <SGBadge variant="success" label="Confirmado" />
                                  ) : (
                                    <SGBadge variant="warning" label="Alocado" />
                                  )}
                                </div>
                              </div>
                            );
                          })}

                          {/* Grouped tooling summary */}
                          {toolingAgg.size > 0 && (
                            <div className="border-t border-white/[0.05] mt-2 pt-2 px-2 space-y-0.5">
                              <span className="text-[11px] font-semibold text-sg-text-tertiary uppercase tracking-wide">
                                Tooling
                              </span>
                              {Array.from(toolingAgg.entries()).map(([name, total]) => (
                                <div key={name} className="flex items-center justify-between">
                                  <span className="text-[12px] text-sg-text-tertiary">{name}</span>
                                  <span className="text-[12px] text-sg-text-secondary mr-[90px]">
                                    US$ {total.toFixed(2)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Total row */}
                          <div className="flex items-center justify-between py-2 px-2 border-t border-white/[0.07] mt-2">
                            <span className="text-[13px] font-semibold text-sg-text-primary">Total</span>
                            <span className="text-[14px] font-semibold text-sg-text-primary mr-[90px]">
                              US$ {groupTotal.toFixed(2)}
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Confirm section — single date per supplier */}
                      {someUnconfirmed && (
                        <div className="flex items-center gap-3 border-t border-white/[0.07] pt-3">
                          <span className="text-[13px] text-sg-text-secondary">
                            Data prevista
                          </span>
                          <input
                            type="date"
                            value={expectedDates[group.supplierId] ?? ""}
                            onChange={(e) =>
                              setExpectedDates((prev) => ({
                                ...prev,
                                [group.supplierId]: e.target.value,
                              }))
                            }
                            className="h-9 bg-sg-surface border border-white/[0.07] rounded-md px-3 text-[14px] text-sg-text-primary"
                          />
                          <button
                            onClick={() => handleConfirmGroup(group, expectedDates[group.supplierId] ?? "")}
                            disabled={
                              !expectedDates[group.supplierId] ||
                              confirmAllocation.isPending
                            }
                            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 text-sg-text-primary transition-colors ${
                              !expectedDates[group.supplierId]
                                ? "opacity-40 cursor-not-allowed"
                                : ""
                            }`}
                          >
                            {confirmAllocation.isPending ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            Confirmar Todos
                          </button>
                        </div>
                      )}

                      {/* Message template — single message per supplier */}
                      <div className="space-y-2">
                        <div className="bg-sg-surface border border-white/[0.07] rounded-md p-3 text-[13px] text-sg-text-secondary whitespace-pre-wrap font-mono">
                          {message}
                        </div>
                        <button
                          onClick={() =>
                            copyToClipboard(message).then(() =>
                              toast.success("Mensagem copiada")
                            )
                          }
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 text-sg-text-primary transition-colors"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copiar Mensagem
                        </button>
                      </div>

                      {/* Payment section (only for fully confirmed suppliers) */}
                      {allConfirmed && (
                        <div className="border-t border-white/[0.07] pt-4">
                          <p className="text-[13px] font-semibold text-sg-text-secondary mb-3">
                            Pagamentos
                          </p>
                          {group.allocations.map((alloc) => (
                            <PaymentCard key={alloc.id} allocationId={alloc.id} />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
