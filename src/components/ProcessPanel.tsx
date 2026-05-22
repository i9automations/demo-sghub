import { useState, useRef, useMemo } from "react";
import { Plus, Trash2, Check, Loader2, ImageIcon, X } from "lucide-react";
import { supabaseSG } from "@/lib/supabase";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

import { SGBadge } from "@/components/sg/SGBadge";
import type { SGQuoteProcess, SGQuoteProcessItem } from "@/lib/sg-types";
import {
  useQuoteProcesses,
  useCreateQuoteProcess,
  useUpdateQuoteProcess,
  useDeleteQuoteProcess,
} from "@/hooks/useQuoteProcesses";
import {
  useQuoteProcessItems,
  useCreateProcessItem,
  useBulkCreateProcessItems,
  useDeleteProcessItem,
  useUpdateProcessItem,
} from "@/hooks/useQuoteProcessItems";
import { useSkuHierarchy } from "@/hooks/useSkuHierarchy";
import { useSkuCatalog, useUpsertSkuCatalog } from "@/hooks/useSkuCatalog";
import {
  parseCsvForProcess,
  type CsvParseResult,
} from "@/utils/parseCsvForProcess";
import InvitationPanel from "@/components/InvitationPanel";

// ── Types ───────────────────────────────────────────────────────

type PanelState =
  | { type: "empty" }
  | { type: "new" }
  | { type: "detail"; id: string };

// ── Constants ───────────────────────────────────────────────────

const PROCESS_STATUS_BADGE: Record<
  SGQuoteProcess["status"],
  { variant: "info" | "warning" | "success" | "danger"; label: string }
> = {
  open: { variant: "info", label: "Aberto" },
  quoting: { variant: "warning", label: "Em Cotacao" },
  finalized: { variant: "success", label: "Finalizado" },
  cancelled: { variant: "danger", label: "Cancelado" },
};

// ── EditableCatalogDetail ────────────────────────────────────────

function EditableCatalogDetail({
  sku,
  upsertCatalog,
}: {
  sku: string;
  upsertCatalog: ReturnType<typeof useUpsertSkuCatalog>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");

  if (!editing) {
    return (
      <button
        onClick={() => setEditing(true)}
        className="text-sg-xs text-white/25 hover:text-white/50 transition-colors italic"
      >
        + add description
      </button>
    );
  }

  return (
    <form
      className="flex items-center gap-1 mt-0.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) {
          upsertCatalog.mutate(
            { sku, details: value.trim() },
            {
              onSuccess: () => {
                setEditing(false);
                toast.success("Description saved");
              },
            }
          );
        }
      }}
    >
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="e.g. 40MM Silver case..."
        className="bg-white/[0.04] border border-white/10 rounded px-1.5 py-0.5 text-[10px] text-white/70 w-[180px] outline-none focus:border-white/25"
        onKeyDown={(e) => { if (e.key === "Escape") setEditing(false); }}
      />
      <button
        type="submit"
        disabled={!value.trim() || upsertCatalog.isPending}
        className="text-[10px] text-emerald-400 hover:text-emerald-300 disabled:opacity-40"
      >
        {upsertCatalog.isPending ? "..." : "Save"}
      </button>
    </form>
  );
}

// ── ProcessFormPanel ────────────────────────────────────────────

function ProcessFormPanel({
  process,
  processId,
  parents,
  onDeleted,
  catalogMap,
  upsertCatalog,
}: {
  process: SGQuoteProcess | null;
  processId: string | null;
  parents: { parentSku: string; parentName: string }[];
  onDeleted: () => void;
  catalogMap: Map<string, string>;
  upsertCatalog: ReturnType<typeof useUpsertSkuCatalog>;
}) {
  const isNew = process === null;

  const [name, setName] = useState(process?.name ?? "");
  const [status, setStatus] = useState<SGQuoteProcess["status"]>(
    process?.status ?? "open"
  );
  const [notes, setNotes] = useState(process?.notes ?? "");
  const [nameError, setNameError] = useState(false);

  const createQuoteProcess = useCreateQuoteProcess();
  const updateQuoteProcess = useUpdateQuoteProcess();
  const deleteQuoteProcess = useDeleteQuoteProcess();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const isMutating =
    createQuoteProcess.isPending || updateQuoteProcess.isPending;

  // Items section state
  const [skuPickerOpen, setSkuPickerOpen] = useState(false);
  const [pendingSku, setPendingSku] = useState<string | null>(null);
  const [addQty, setAddQty] = useState(1);
  const [addBathType, setAddBathType] = useState("");
  const [addToolType, setAddToolType] = useState("");
  const [addIsSample, setAddIsSample] = useState(false);
  const [csvResult, setCsvResult] = useState<CsvParseResult | null>(null);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const itemsQuery = useQuoteProcessItems(processId);
  const createProcessItem = useCreateProcessItem();
  const bulkCreateProcessItems = useBulkCreateProcessItems();
  const deleteProcessItem = useDeleteProcessItem();
  const updateProcessItem = useUpdateProcessItem();

  const items: SGQuoteProcessItem[] = itemsQuery.data ?? [];

  async function handleSave() {
    if (!name.trim()) {
      setNameError(true);
      toast.error("Nome do processo e obrigatorio");
      return;
    }
    const payload = {
      name: name.trim(),
      status,
      notes: notes.trim() || null,
    };
    if (isNew) {
      createQuoteProcess.mutate(payload, {
        onSuccess: () => {
          toast.success("Processo criado");
        },
      });
    } else if (processId) {
      updateQuoteProcess.mutate(
        { id: processId, ...payload },
        {
          onSuccess: () => toast.success("Processo atualizado"),
        }
      );
    }
  }

  function handleSelectSku(sku: string) {
    setPendingSku(sku);
    setSkuPickerOpen(false);
    setAddQty(1);
    setAddBathType("");
    setAddToolType("");
    setAddIsSample(false);
  }

  async function handleAddItem() {
    if (!pendingSku || !processId) return;

    // Try to fetch image from Nuvemshop
    let imageUrl: string | null = null;
    try {
      const { data } = await supabaseSG.functions.invoke("nuvemshop-product-image", {
        body: { sku: pendingSku },
      });
      if (data?.image_url) imageUrl = data.image_url;
    } catch {
      // Silently continue without image
    }

    createProcessItem.mutate(
      {
        process_id: processId,
        sku: pendingSku,
        quantity: addQty,
        bath_type: addBathType || null,
        tool_type: addToolType || null,
        is_sample: addIsSample,
        notes: null,
        image_url: imageUrl,
      },
      {
        onSuccess: () => {
          setPendingSku(null);
          setAddQty(1);
          setAddBathType("");
          setAddToolType("");
          setAddIsSample(false);
        },
      }
    );
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const parentSkuSet = new Set(parents.map((p) => p.parentSku));
    const result = await parseCsvForProcess(file, parentSkuSet);
    setCsvResult(result);
  }

  const parentNameMap = useMemo(() => {
    const m = new Map<string, string>();
    parents.forEach((p) => m.set(p.parentSku, p.parentName));
    return m;
  }, [parents]);

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      {/* Process Form */}
      <div className="px-6 pt-5 pb-4">
        {/* Name */}
        <div className="mb-4">
          <label className="block text-sg-xs font-semibold text-sg-text-secondary mb-1.5">
            Nome do Processo
          </label>
          <input
            type="text"
            placeholder="Nome do processo *"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (e.target.value.trim()) setNameError(false);
            }}
            className={`w-full rounded-lg border px-3 py-2 text-sm outline-none bg-sg-surface-alt text-sg-text-primary placeholder:text-sg-text-tertiary ${
              nameError ? "border-sg-danger" : "border-sg-border"
            }`}
          />
        </div>

        {/* Status */}
        <div className="mb-4">
          <label className="block text-sg-xs font-semibold text-sg-text-secondary mb-1.5">
            Status
          </label>
          <Select
            value={status}
            onValueChange={(v) => setStatus(v as SGQuoteProcess["status"])}
          >
            <SelectTrigger className="w-full bg-sg-surface-alt border-sg-border text-sg-text-primary text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-sg-surface border-sg-border">
              <SelectItem value="open" className="text-sg-text-primary text-sm">
                Aberto
              </SelectItem>
              <SelectItem
                value="quoting"
                className="text-sg-text-primary text-sm"
              >
                Em Cotacao
              </SelectItem>
              <SelectItem
                value="finalized"
                className="text-sg-text-primary text-sm"
              >
                Finalizado
              </SelectItem>
              <SelectItem
                value="cancelled"
                className="text-sg-text-primary text-sm"
              >
                Cancelado
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Notes */}
        <div className="mb-4">
          <label className="block text-sg-xs font-semibold text-sg-text-secondary mb-1.5">
            Observacoes
          </label>
          <textarea
            placeholder="Observacoes (opcional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            className="w-full rounded-lg border px-3 py-2 text-sm outline-none resize-none bg-sg-surface-alt border-sg-border text-sg-text-primary placeholder:text-sg-text-tertiary"
          />
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleSave}
            disabled={isMutating}
            className="rounded-lg py-2 px-4 text-xs font-semibold bg-sg-success/[0.15] text-sg-success disabled:opacity-50"
          >
            {isMutating ? "Salvando..." : "Salvar Processo"}
          </button>

          {!isNew && processId && (
            <>
              {!showDeleteConfirm ? (
                <button
                  onClick={() => setShowDeleteConfirm(true)}
                  className="rounded-lg py-2 px-4 text-xs font-semibold bg-red-500/[0.10] text-red-400 hover:bg-red-500/[0.20] transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5 inline mr-1" />
                  Excluir
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-red-400">Tem certeza?</span>
                  <button
                    onClick={() => {
                      deleteQuoteProcess.mutate(processId, {
                        onSuccess: () => {
                          toast.success("Processo excluido");
                          onDeleted();
                        },
                      });
                    }}
                    disabled={deleteQuoteProcess.isPending}
                    className="rounded-lg py-1.5 px-3 text-xs font-semibold bg-red-500/[0.15] text-red-400 disabled:opacity-50"
                  >
                    {deleteQuoteProcess.isPending ? "Excluindo..." : "Sim, excluir"}
                  </button>
                  <button
                    onClick={() => setShowDeleteConfirm(false)}
                    className="text-xs text-sg-text-tertiary underline"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Items Section — only in detail mode */}
      {processId && (
        <div className="border-t border-sg-border mt-2 pt-4">
          <div className="px-6 mb-3">
            <p className="text-sg-base font-semibold text-sg-text-primary">
              Produtos do Processo
            </p>
          </div>

          {/* Items Table */}
          {itemsQuery.isLoading ? (
            <div className="px-6 space-y-2">
              {[...Array(3)].map((_, i) => (
                <Skeleton key={i} className="h-10 rounded-lg bg-white/[0.06]" />
              ))}
            </div>
          ) : items.length === 0 && !pendingSku ? (
            <div className="px-6 py-6 text-center text-sg-text-tertiary text-sm">
              <p>Nenhum produto adicionado</p>
              <p className="text-xs mt-1">
                Adicione produtos individualmente ou importe via CSV.
              </p>
            </div>
          ) : (
            <>
              {/* Table header */}
              {items.length > 0 && (
                <div className="sticky top-0 grid text-sg-xs font-semibold px-6 py-2 border-b bg-sg-surface-header border-sg-border-subtle text-sg-text-tertiary"
                  style={{ gridTemplateColumns: "1fr 80px 130px 36px" }}
                >
                  <span>SKU</span>
                  <span className="text-center">Qtd</span>
                  <span className="text-center">Tooling</span>
                  <span />
                </div>
              )}

              {/* Table rows */}
              {items.map((item, idx) => {
                const parentName = parentNameMap.get(item.sku);
                const catalogDetails = catalogMap.get(item.sku);
                return (
                  <div
                    key={item.id}
                    className={`grid items-center px-6 py-2.5 ${
                      idx % 2 === 0 ? "bg-sg-surface-alt" : ""
                    }`}
                    style={{ gridTemplateColumns: "1fr 80px 130px 36px" }}
                  >
                    <div className="flex items-center gap-2">
                      {item.image_url ? (
                        <img src={item.image_url} alt="" className="w-7 h-7 rounded object-cover shrink-0 cursor-pointer hover:ring-1 hover:ring-white/20 transition-all" onClick={() => setZoomImg(item.image_url)} />
                      ) : (
                        <div className="w-7 h-7 rounded bg-white/5 flex items-center justify-center shrink-0">
                          <ImageIcon className="w-3.5 h-3.5 text-white/15" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sg-sm font-medium text-sg-text-primary">
                          {item.sku}
                        </p>
                        {parentName && (
                          <p className="text-sg-xs text-sg-text-tertiary truncate">
                            {parentName}
                          </p>
                        )}
                        {catalogDetails ? (
                          <p className="text-[10px] text-white/30 truncate italic" title={catalogDetails}>
                            {catalogDetails}
                          </p>
                        ) : (
                          <EditableCatalogDetail sku={item.sku} upsertCatalog={upsertCatalog} />
                        )}
                      </div>
                    </div>
                    <span className="text-sg-sm text-center text-sg-text-primary">
                      {item.quantity}
                    </span>
                    <div className="flex justify-center">
                      <Select
                        value={item.tool_type || "none"}
                        onValueChange={(val) => updateProcessItem.mutate({ id: item.id, process_id: processId, tool_type: val === "none" ? null : val })}
                      >
                        <SelectTrigger className="h-7 w-[120px] text-[10px] bg-white/[0.04] border-white/10">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Don't have</SelectItem>
                          <SelectItem value="black_tool">Black tool</SelectItem>
                          <SelectItem value="blue_tool">Blue tool</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <button
                      onClick={() =>
                        deleteProcessItem.mutate({
                          id: item.id,
                          process_id: processId,
                        })
                      }
                      className="flex items-center justify-center h-6 w-6 rounded transition-colors text-sg-text-tertiary hover:text-sg-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}

              {/* Tooling summary */}
              {(() => {
                const toolCounts = items.reduce((acc, it) => {
                  if (it.tool_type) {
                    acc[it.tool_type] = (acc[it.tool_type] || 0) + it.quantity;
                  }
                  return acc;
                }, {} as Record<string, number>);
                const toolLabels: Record<string, string> = { black_tool: "Black tool", blue_tool: "Blue tool" };
                const entries = Object.entries(toolCounts);
                if (entries.length === 0) return null;
                return (
                  <div className="px-6 py-3 border-t border-sg-border-subtle">
                    <p className="text-sg-xs font-semibold text-sg-text-tertiary mb-1.5">TOOLING TOTAL</p>
                    <div className="flex gap-4">
                      {entries.map(([key, qty]) => (
                        <span key={key} className="text-sg-sm text-sg-text-primary">
                          {toolLabels[key] || key}: <span className="font-semibold">{qty}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </>
          )}

          {/* Add Product Row */}
          <div className="px-6 py-3 border-t border-sg-border-subtle flex items-center justify-between gap-4">
            {/* Left: SKU picker */}
            <div className="flex-1 min-w-0">
              <Popover open={skuPickerOpen} onOpenChange={setSkuPickerOpen}>
                <PopoverTrigger asChild>
                  <button className="flex items-center gap-2 text-sg-sm text-sg-text-tertiary hover:text-sg-text-secondary">
                    <div className="h-5 w-5 rounded bg-white/[0.06] flex items-center justify-center">
                      <Plus className="h-3 w-3" />
                    </div>
                    Adicionar produto ao processo...
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-[480px] p-0 bg-sg-surface border-sg-border"
                  align="start"
                >
                  <Command
                    filter={(value, search) =>
                      value.toLowerCase().includes(search.toLowerCase()) ? 1 : 0
                    }
                  >
                    <CommandInput placeholder="Buscar por codigo ou nome do produto..." />
                    <CommandList className="max-h-[280px]">
                      <CommandEmpty className="py-6 text-center text-xs text-sg-text-tertiary">
                        Nenhum SKU encontrado
                      </CommandEmpty>
                      <CommandGroup>
                        {parents.map((p) => (
                          <CommandItem
                            key={p.parentSku}
                            value={`${p.parentSku} ${p.parentName}`}
                            onSelect={() => handleSelectSku(p.parentSku)}
                            className="cursor-pointer px-4 py-2.5"
                          >
                            <span className="font-medium text-sg-text-primary">
                              {p.parentSku}
                            </span>
                            <span className="ml-2 text-sg-text-tertiary text-xs">
                              {p.parentName}
                            </span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>

              {/* Inline add form when SKU is selected */}
              {pendingSku && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-sg-sm font-medium text-sg-text-primary">
                    {pendingSku}
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={addQty}
                    onChange={(e) =>
                      setAddQty(Math.max(1, parseInt(e.target.value) || 1))
                    }
                    className="w-16 rounded border px-2 py-1 text-xs outline-none bg-sg-surface-alt border-sg-border text-sg-text-primary"
                    placeholder="Qtd"
                  />
                  <label className="flex items-center gap-1.5 text-xs text-sg-text-secondary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!addToolType}
                      onChange={(e) => setAddToolType(e.target.checked ? "black_tool" : "")}
                      className="rounded"
                    />
                    Tooling
                  </label>
                  {addToolType && (
                    <select
                      value={addToolType}
                      onChange={(e) => setAddToolType(e.target.value)}
                      className="rounded border px-2 py-1 text-[10px] outline-none bg-sg-surface-alt border-sg-border text-sg-text-primary"
                    >
                      <option value="black_tool">Black tool</option>
                      <option value="blue_tool">Blue tool</option>
                    </select>
                  )}
                  <button
                    onClick={handleAddItem}
                    disabled={createProcessItem.isPending}
                    className="rounded-lg px-3 py-1.5 text-xs font-semibold bg-sg-success/[0.15] text-sg-success disabled:opacity-50"
                  >
                    {createProcessItem.isPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      "Adicionar"
                    )}
                  </button>
                  <button
                    onClick={() => setPendingSku(null)}
                    className="text-xs text-sg-text-tertiary underline"
                  >
                    cancelar
                  </button>
                </div>
              )}
            </div>

            {/* Right: Import CSV button */}
            <div className="shrink-0">
              <button
                title="Colunas esperadas: sku (ou SKU, codigo, ref), quantidade (ou qtd, quantity). Uma linha por produto."
                onClick={() => fileInputRef.current?.click()}
                className="border border-[#C084FC60] text-[#C084FC] bg-[rgba(192,132,252,0.08)] rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                Importar CSV
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv"
                className="hidden"
                onChange={handleFileSelect}
              />
            </div>
          </div>

          {/* CSV Rejection Summary */}
          {csvResult && (
            <div className="bg-sg-surface-alt rounded-lg border border-sg-border mx-6 my-3 p-4">
              {csvResult.rejected.length > 0 && (
                <>
                  <p className="text-sg-sm font-semibold text-sg-text-primary mb-2">
                    {csvResult.rejected.length} linha(s) ignorada(s)
                  </p>
                  <table className="w-full mb-3">
                    <thead>
                      <tr className="text-left text-sg-xs font-semibold text-sg-text-tertiary">
                        <th className="pb-1 pr-3">Linha</th>
                        <th className="pb-1 pr-3">SKU</th>
                        <th className="pb-1">Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {csvResult.rejected.map((r, i) => (
                        <tr
                          key={i}
                          className="text-sg-xs text-sg-text-secondary"
                        >
                          <td className="py-0.5 pr-3">{r.row}</td>
                          <td className="py-0.5 pr-3 font-mono">{r.sku}</td>
                          <td className="py-0.5">{r.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              <p className="text-sg-sm text-sg-success">
                {csvResult.valid.length} produto(s) valido(s)
              </p>

              {csvResult.valid.length > 0 && (
                <button
                  onClick={() => {
                    if (!processId) return;
                    bulkCreateProcessItems.mutate(
                      {
                        process_id: processId,
                        items: csvResult.valid,
                      },
                      {
                        onSuccess: () => {
                          toast.success(
                            `${csvResult.valid.length} produto(s) importado(s)`
                          );
                          setCsvResult(null);
                        },
                      }
                    );
                  }}
                  disabled={bulkCreateProcessItems.isPending}
                  className="w-full rounded-lg py-2 text-xs font-semibold bg-sg-success/[0.15] text-sg-success mt-3 disabled:opacity-50"
                >
                  {bulkCreateProcessItems.isPending
                    ? "Importando..."
                    : `Importar ${csvResult.valid.length} produto(s)`}
                </button>
              )}

              <div className="text-center mt-2">
                <span
                  onClick={() => setCsvResult(null)}
                  className="text-sg-text-tertiary text-xs underline cursor-pointer"
                >
                  Cancelar importacao
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Invitation section — only show for existing processes (not new) */}
      {processId && (
        <>
          <div className="border-t border-sg-border mx-6 my-4" />
          <InvitationPanel processId={processId} />
        </>
      )}

      {/* Image zoom modal */}
      {zoomImg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80" onClick={() => setZoomImg(null)}>
          <button onClick={() => setZoomImg(null)} className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors">
            <X className="w-5 h-5 text-white" />
          </button>
          <img src={zoomImg} alt="" className="max-w-[90vw] max-h-[85vh] rounded-xl object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}

// ── Main ProcessPanel ───────────────────────────────────────────

export default function ProcessPanel() {
  const [panelState, setPanelState] = useState<PanelState>({ type: "empty" });

  const processesQuery = useQuoteProcesses();
  const hierarchyQuery = useSkuHierarchy();
  const catalogQuery = useSkuCatalog();
  const upsertCatalog = useUpsertSkuCatalog();

  const processes = processesQuery.data ?? [];
  const parents = hierarchyQuery.data?.parents ?? [];

  const isLoading = processesQuery.isLoading;

  const currentProcess = useMemo(() => {
    if (panelState.type === "detail") {
      return processes.find((p) => p.id === panelState.id) ?? null;
    }
    return null;
  }, [panelState, processes]);

  const processId =
    panelState.type === "detail" ? panelState.id : null;

  return (
    <div className="flex flex-1 h-full min-h-0">
      {/* Left: Process List */}
      <div className="w-[360px] shrink-0 flex flex-col border-r border-sg-border">
        {/* Header */}
        <div className="flex-shrink-0 flex items-center justify-between px-5 py-4 border-b border-sg-border">
          <h2 className="text-sg-xl font-semibold text-sg-text-primary">
            Processos
          </h2>
          <button
            onClick={() => setPanelState({ type: "new" })}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold bg-sg-success/[0.15] text-sg-success"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Processo
          </button>
        </div>

        {/* Process list */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {isLoading ? (
            [...Array(3)].map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-lg bg-white/[0.06]" />
            ))
          ) : processes.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full py-16 gap-2 text-sg-text-tertiary text-center">
              <p className="text-sm">Nenhum processo encontrado</p>
              <p className="text-xs">
                Crie um processo para iniciar uma rodada de cotacao.
              </p>
            </div>
          ) : (
            processes.map((p) => {
              const badge = PROCESS_STATUS_BADGE[p.status];
              const isSelected =
                panelState.type === "detail" && panelState.id === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => setPanelState({ type: "detail", id: p.id })}
                  className={`w-full text-left rounded-xl border px-4 py-3 transition-colors hover:bg-white/[0.04] ${
                    isSelected
                      ? "bg-white/[0.06] border-white/20"
                      : "bg-sg-surface-alt border-sg-border"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-sg-base font-semibold text-sg-text-primary truncate">
                        {p.name}
                      </p>
                      <p className="text-sg-xs text-sg-text-tertiary mt-0.5">
                        {format(new Date(p.created_at), "dd/MM/yyyy")}
                      </p>
                    </div>
                    <SGBadge variant={badge.variant} label={badge.label} />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Process Detail / Empty */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {panelState.type === "empty" ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-sg-text-tertiary">
            <p className="text-sm">
              Selecione um processo para ver os detalhes
            </p>
          </div>
        ) : (
          <ProcessFormPanel
            key={panelState.type === "detail" ? panelState.id : "new"}
            process={
              panelState.type === "new" ? null : (currentProcess ?? null)
            }
            processId={processId}
            parents={parents}
            onDeleted={() => setPanelState({ type: "empty" })}
            catalogMap={catalogQuery.data ?? new Map()}
            upsertCatalog={upsertCatalog}
          />
        )}
      </div>
    </div>
  );
}
