import { useState } from "react";
import { Copy, Check, X, Plus, Loader2, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { SGBadge } from "@/components/sg/SGBadge";
import {
  useInvitations,
  useCreateInvitation,
  useDeleteInvitation,
} from "@/hooks/useInvitations";
import type { InvitationCreatedResult } from "@/hooks/useInvitations";
import { useSuppliers } from "@/hooks/useSuppliers";
import { useQuoteProcessItems } from "@/hooks/useQuoteProcessItems";

// ── InvitationPanel ────────────────────────────────────────────

export default function InvitationPanel({
  processId,
}: {
  processId: string;
}) {
  const [showForm, setShowForm] = useState(false);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(
    null
  );
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
    new Set()
  );
  const [createdResult, setCreatedResult] =
    useState<InvitationCreatedResult | null>(null);
  const [supplierPickerOpen, setSupplierPickerOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const invitations = useInvitations(processId);
  const createInvitation = useCreateInvitation();
  const deleteInvitation = useDeleteInvitation();
  const suppliers = useSuppliers();
  const processItems = useQuoteProcessItems(processId);

  const activeSuppliers = suppliers.data?.filter((s) => s.is_active) ?? [];
  const items = processItems.data ?? [];
  const selectedSupplier = activeSuppliers.find(
    (s) => s.id === selectedSupplierId
  );

  function handleToggleItem(itemId: string) {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  function handleSelectAll() {
    setSelectedItemIds(new Set(items.map((i) => i.id)));
  }

  function handleClearAll() {
    setSelectedItemIds(new Set());
  }

  function handleCopyUrl() {
    if (!createdResult) return;
    navigator.clipboard.writeText(createdResult.portal_url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast.success("Link copiado.");
  }

  function handleDismissResult() {
    setCreatedResult(null);
    setShowForm(false);
    setSelectedSupplierId(null);
    setSelectedItemIds(new Set());
  }

  function handleGenerateInvitation() {
    if (!selectedSupplierId || selectedItemIds.size === 0) return;
    createInvitation.mutate(
      {
        process_id: processId,
        supplier_id: selectedSupplierId,
        process_item_ids: Array.from(selectedItemIds),
      },
      {
        onSuccess: (result) => {
          setCreatedResult(result);
          toast.success("Convite gerado.");
        },
      }
    );
  }

  const existingInvitations = invitations.data ?? [];

  return (
    <div>
      {/* Section heading */}
      <div className="px-6 pt-6 pb-3 flex items-center justify-between">
        <p className="text-sg-base font-semibold text-sg-text-primary">
          Convites
        </p>
        {!showForm && !createdResult && (
          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold bg-sg-success/[0.15] text-sg-success"
          >
            <Plus className="h-3.5 w-3.5" />
            Convidar Fornecedor
          </button>
        )}
      </div>

      {/* Existing invitations list */}
      {invitations.isLoading ? (
        <div className="px-6 space-y-2 pb-3">
          {[...Array(2)].map((_, i) => (
            <Skeleton key={i} className="h-10 rounded-lg bg-white/[0.06]" />
          ))}
        </div>
      ) : existingInvitations.length === 0 ? (
        <p className="px-6 pb-3 text-xs text-sg-text-tertiary">
          Nenhum convite enviado para este processo.
        </p>
      ) : (
        <div className="px-6 pb-3 space-y-2">
          {existingInvitations.map((inv) => {
            const supplierName = inv.sg_suppliers?.name ?? "—";
            const itemCount = inv.sg_quote_invitation_items.length;
            const isConfirming = confirmDeleteId === inv.id;
            return (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-3 bg-white/5 rounded-lg px-3 py-2"
              >
                <span className="text-sg-base text-sg-text-primary truncate">
                  {supplierName}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <SGBadge
                    variant="info"
                    label={`${itemCount} produto${itemCount !== 1 ? "s" : ""}`}
                  />
                  <span className="text-sg-xs text-sg-text-tertiary">
                    {format(new Date(inv.created_at), "dd/MM/yyyy")}
                  </span>
                  {isConfirming ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          deleteInvitation.mutate(inv.id, {
                            onSuccess: () => {
                              setConfirmDeleteId(null);
                              toast.success("Convite excluído.");
                            },
                          });
                        }}
                        disabled={deleteInvitation.isPending}
                        className="text-xs font-semibold text-sg-error hover:underline"
                      >
                        {deleteInvitation.isPending ? "Excluindo..." : "Sim, excluir"}
                      </button>
                      <button
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-xs text-sg-text-tertiary hover:underline"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteId(inv.id)}
                      className="text-sg-text-tertiary hover:text-sg-error transition-colors"
                      title="Excluir convite"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Password reveal card — shown once after creation */}
      {createdResult && (
        <div className="bg-sg-surface-alt border border-sg-border rounded-lg mx-6 my-3 p-4">
          {/* Header */}
          <div className="flex items-center justify-between mb-3">
            <p className="text-sg-sm font-semibold text-sg-text-primary">
              Link gerado
            </p>
            <button
              aria-label="Fechar"
              onClick={handleDismissResult}
              className="text-sg-text-tertiary hover:text-sg-text-secondary transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* URL row */}
          <div className="flex items-center gap-2 mb-2">
            <p className="font-mono text-xs text-sg-info truncate flex-1">
              {createdResult.portal_url}
            </p>
            <button
              onClick={handleCopyUrl}
              className="shrink-0 transition-colors"
              title="Copiar link"
            >
              {copied ? (
                <Check className="h-4 w-4 text-sg-success" />
              ) : (
                <Copy className="h-4 w-4 text-sg-info" />
              )}
            </button>
          </div>

          {/* Copy button label */}
          <p className="text-sg-xs text-sg-text-secondary mb-2">
            Copiar link
          </p>

          {/* Warning */}
          <p className="text-sg-xs text-sg-warning">
            Copie o link agora. Ele não será exibido novamente.
          </p>
        </div>
      )}

      {/* Invitation creation form */}
      {showForm && !createdResult && (
        <>
          {/* No items guard */}
          {!processItems.isLoading && items.length === 0 ? (
            <p className="px-6 pb-4 text-xs text-sg-text-tertiary">
              Adicione produtos ao processo antes de convidar fornecedores.
            </p>
          ) : (
            <div className="px-6 pb-6 space-y-4">
              {/* Supplier picker */}
              <div>
                <label className="block text-sg-xs font-semibold text-sg-text-secondary mb-1.5">
                  Fornecedor
                </label>
                <Popover
                  open={supplierPickerOpen}
                  onOpenChange={setSupplierPickerOpen}
                >
                  <PopoverTrigger asChild>
                    <button className="w-full text-left rounded-lg border px-3 py-2 text-sm outline-none bg-sg-surface-alt border-sg-border text-sg-text-primary">
                      {selectedSupplier ? (
                        <span>{selectedSupplier.name}</span>
                      ) : (
                        <span className="text-sg-text-tertiary">
                          Selecionar fornecedor...
                        </span>
                      )}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    className="w-[360px] p-0 bg-sg-surface border-sg-border"
                    align="start"
                  >
                    <Command
                      filter={(value, search) =>
                        value.toLowerCase().includes(search.toLowerCase())
                          ? 1
                          : 0
                      }
                    >
                      <CommandInput placeholder="Buscar fornecedor..." />
                      <CommandList className="max-h-[240px]">
                        <CommandEmpty className="py-6 text-center text-xs text-sg-text-tertiary">
                          Nenhum fornecedor encontrado
                        </CommandEmpty>
                        <CommandGroup>
                          {activeSuppliers.map((s) => (
                            <CommandItem
                              key={s.id}
                              value={s.name}
                              onSelect={() => {
                                setSelectedSupplierId(s.id);
                                setSupplierPickerOpen(false);
                              }}
                              className="cursor-pointer px-4 py-2.5"
                            >
                              <span className="text-sg-text-primary">
                                {s.name}
                              </span>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>

              {/* Product checkboxes */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-sg-xs font-semibold text-sg-text-secondary">
                    Produtos a cotar
                  </label>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={handleSelectAll}
                      className="text-xs text-sg-info underline"
                    >
                      Selecionar todos
                    </button>
                    <button
                      onClick={handleClearAll}
                      className="text-xs text-sg-text-tertiary underline"
                    >
                      Limpar seleção
                    </button>
                  </div>
                </div>

                {processItems.isLoading ? (
                  <div className="space-y-2">
                    {[...Array(3)].map((_, i) => (
                      <Skeleton
                        key={i}
                        className="h-8 rounded-lg bg-white/[0.06]"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {items.map((item) => {
                      const checked = selectedItemIds.has(item.id);
                      return (
                        <label
                          key={item.id}
                          className="flex items-center gap-2 h-8 w-full cursor-pointer rounded-lg px-2 hover:bg-white/[0.03]"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => handleToggleItem(item.id)}
                          />
                          <span className="text-sg-sm text-sg-text-primary">
                            {item.sku} — {item.quantity} un.
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {/* Zero items selected warning */}
                {showForm && selectedItemIds.size === 0 && !processItems.isLoading && items.length > 0 && (
                  <p className="mt-1.5 text-xs text-sg-warning">
                    Selecione ao menos um produto.
                  </p>
                )}
              </div>

              {/* Generate invitation button */}
              <button
                onClick={handleGenerateInvitation}
                disabled={
                  selectedSupplierId === null ||
                  selectedItemIds.size === 0 ||
                  createInvitation.isPending
                }
                className="flex items-center gap-2 rounded-lg py-2 px-4 text-xs font-semibold bg-sg-success/[0.15] text-sg-success disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {createInvitation.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Gerando...
                  </>
                ) : (
                  "Gerar Convite"
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
