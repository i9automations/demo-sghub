import { useState, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Plus, Trash2, Package, CalendarIcon, ArrowLeft, FileText, Loader2,
  CalendarDays, BarChart3,
} from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";

import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from "@/components/ui/command";
import {
  Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

const formatUSD = (value: number | null | undefined) =>
  (value ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
import type { PurchaseOrder } from "@/lib/sg-types";
import { PURCHASE_ORDER_STATUS_CONFIG } from "@/lib/purchase-order-status";
import DeliveryCalendar from "@/components/supply/DeliveryCalendar";
import DeliveryBarChart from "@/components/supply/DeliveryBarChart";
import {
  usePurchaseOrders,
  useCreatePurchaseOrder,
  useUpdatePurchaseOrder,
  useStartProduction,
  useMarkInTransit,
  useMarkAwaitingCost,
  useMarkDelivered,
  useCancelPurchaseOrder,
  useDeletePurchaseOrder,
  useDuplicatePurchaseOrder,
  useSplitAndTransit,
} from "@/hooks/usePurchaseOrders";
import { useStock } from "@/hooks/useStock";
import { ALL_SUBCATEGORIAS, SUBCATEGORIA_TO_CATEGORIA, useSkuCategories, useUpsertSkuCategory } from "@/hooks/useSkuCategories";
import { useSkuCatalog, useUpsertSkuCatalog } from "@/hooks/useSkuCatalog";

// ── Types ──────────────────────────────────────────────────────

type PanelState =
  | { type: "empty" }
  | { type: "new" }
  | { type: "detail"; orderId: string };

type StatusFilter = "all" | PurchaseOrder["status"];

interface FormItem {
  sku: string;
  quantity: number;
  total_cost: number;
}

interface KnownSkuOption {
  sku: string;
  productName: string;
  totalStock?: number;
}

interface NewSkuFormState {
  sku: string;
  productName: string;
  subcategoria: string;
}

// ── Constants ──────────────────────────────────────────────────

const FILTER_BUTTONS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "Todos" },
  { key: "pending", label: "Pendentes" },
  { key: "em_producao", label: "Em Produção" },
  { key: "em_transito", label: "Em Trânsito" },
  { key: "aguardando_custo", label: "Aguardando Custo" },
  { key: "entregue", label: "Entregues" },
  { key: "cancelled", label: "Cancelados" },
];

// ── StatusBadge ────────────────────────────────────────────────

function StatusBadge({ status }: { status: PurchaseOrder["status"] }) {
  const cfg = PURCHASE_ORDER_STATUS_CONFIG[status];
  return (
    <span
      className="inline-flex items-center rounded px-2 py-0.5 text-sg-xs font-semibold"
      style={{
        borderLeft: `3px solid ${cfg.color}`,
        backgroundColor: cfg.bg,
        color: cfg.color,
      }}
    >
      {cfg.label}
    </span>
  );
}

// ── DatePicker ─────────────────────────────────────────────────

function DatePicker({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (d: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selectedDate = value ? new Date(value + "T00:00:00") : undefined;
  const displayText = selectedDate
    ? format(selectedDate, "dd/MM/yyyy", { locale: ptBR })
    : "Selecionar data";

  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          disabled={disabled}
          className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed hover:bg-white/[0.04] border-sg-border bg-sg-surface-alt ${selectedDate ? "text-sg-text-primary" : "text-sg-text-tertiary"}`}
        >
          <CalendarIcon className="h-3.5 w-3.5 opacity-60" />
          {displayText}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 w-auto bg-sg-surface border-sg-border"
        align="start"
      >
        <Calendar
          mode="single"
          selected={selectedDate}
          onSelect={(d) => {
            if (d) { onChange(format(d, "yyyy-MM-dd")); setOpen(false); }
          }}
          locale={ptBR}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}

// ── SkuAutocomplete ────────────────────────────────────────────

function SkuAutocomplete({
  allSkus,
  usedSkus,
  onSelect,
}: {
  allSkus: KnownSkuOption[];
  usedSkus: Set<string>;
  onSelect: (sku: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const available = useMemo(() => allSkus.filter((s) => !usedSkus.has(s.sku)), [allSkus, usedSkus]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="w-full flex items-center gap-3 px-6 py-3 border-t text-left transition-all duration-150 group border-sg-border-subtle"
        >
          <div
            className="h-5 w-5 rounded flex items-center justify-center shrink-0 transition-colors group-hover:bg-white/[0.12] bg-white/[0.06] text-white/[0.35]"
          >
            <Plus className="h-3 w-3" />
          </div>
          <span
            className="text-xs transition-colors group-hover:text-white/50 text-sg-text-tertiary"
          >
            Adicionar produto ao pedido...
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 w-[480px] bg-sg-surface border-sg-border"
        align="start"
      >
        <Command filter={(v, s) => (v.toLowerCase().includes(s.toLowerCase()) ? 1 : 0)}>
          <CommandInput
            placeholder="Buscar por código ou nome do produto..."
            value={inputValue}
            onValueChange={setInputValue}
            className="text-sg-text-primary text-[13px]"
          />
          <CommandList className="max-h-[280px]">
            <CommandEmpty
              className="py-6 text-center text-xs text-sg-text-tertiary"
            >
              Nenhum SKU encontrado
            </CommandEmpty>
            <CommandGroup>
              {available.map((s) => (
                <CommandItem
                  key={s.sku}
                  value={`${s.sku} ${s.productName}`}
                  onSelect={() => { onSelect(s.sku); setOpen(false); setInputValue(""); }}
                  className="cursor-pointer px-4 py-2.5"
                >
                  <div className="flex items-center justify-between w-full gap-4">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-sg-text-primary">{s.sku}</p>
                      <p className="text-sg-xs truncate mt-0.5 text-sg-text-tertiary">{s.productName}</p>
                    </div>
                    {s.totalStock !== undefined && (
                      <span
                        className={`text-[10px] font-semibold tabular-nums shrink-0 rounded px-1.5 py-0.5 ${
                          s.totalStock > 0
                            ? "bg-sg-success-bg text-sg-success"
                            : "bg-sg-danger-bg text-sg-danger"
                        }`}
                      >
                        {s.totalStock} em estoque
                      </span>
                    )}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function upsertItem(items: FormItem[], nextItem: FormItem) {
  const existing = items.find((item) => item.sku === nextItem.sku);
  if (!existing) return [...items, nextItem];

  return items.map((item) =>
    item.sku === nextItem.sku
      ? {
          ...item,
          quantity: item.quantity + nextItem.quantity,
          total_cost: item.total_cost + nextItem.total_cost,
        }
      : item
  );
}

function replaceItemSku(items: FormItem[], fromSku: string, toSku: string) {
  const source = items.find((item) => item.sku === fromSku);
  if (!source) return items;

  const withoutSource = items.filter((item) => item.sku !== fromSku);
  return upsertItem(withoutSource, { ...source, sku: toSku });
}

function NewSkuSheet({
  open,
  onOpenChange,
  form,
  onFormChange,
  onSave,
  isSaving,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: NewSkuFormState;
  onFormChange: (patch: Partial<NewSkuFormState>) => void;
  onSave: () => void;
  isSaving: boolean;
  error: string | null;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md bg-sg-surface border-sg-border text-sg-text-primary">
        <SheetHeader className="space-y-1">
          <SheetTitle className="text-sg-text-primary">Criar novo SKU</SheetTitle>
          <SheetDescription className="text-sg-text-secondary">
            Cadastre o SKU e já use ele neste pedido.
          </SheetDescription>
        </SheetHeader>

        <div className="mt-6 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-sg-text-secondary">Código SKU</label>
            <input
              value={form.sku}
              onChange={(e) => onFormChange({ sku: e.target.value.toUpperCase().trim() })}
              placeholder="Ex.: O-NOVO123"
              className="w-full rounded-lg border border-sg-border bg-sg-surface-alt px-3 py-2 text-sm outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-sg-text-secondary">Nome do produto</label>
            <input
              value={form.productName}
              onChange={(e) => onFormChange({ productName: e.target.value })}
              placeholder="Nome visível para identificação"
              className="w-full rounded-lg border border-sg-border bg-sg-surface-alt px-3 py-2 text-sm outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-sg-text-secondary">Subcategoria</label>
            <Select value={form.subcategoria} onValueChange={(value) => onFormChange({ subcategoria: value })}>
              <SelectTrigger className="border-sg-border bg-sg-surface-alt text-sg-text-primary">
                <SelectValue placeholder="Selecione a subcategoria" />
              </SelectTrigger>
              <SelectContent className="border-sg-border bg-sg-surface text-sg-text-primary">
                {ALL_SUBCATEGORIAS.map((subcategoria) => (
                  <SelectItem key={subcategoria} value={subcategoria}>
                    {subcategoria}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {error && (
            <div className="rounded-lg border border-sg-danger/30 bg-sg-danger/10 px-3 py-2 text-xs text-sg-danger">
              {error}
            </div>
          )}
        </div>

        <SheetFooter className="mt-6">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded-lg border border-sg-border px-4 py-2 text-sm text-sg-text-secondary"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={isSaving}
            className="rounded-lg bg-sg-warning/[0.15] px-4 py-2 text-sm font-semibold text-sg-warning disabled:opacity-50"
          >
            {isSaving ? "Salvando..." : "Salvar SKU"}
          </button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

// ── OrderFormPanel ─────────────────────────────────────────────

function OrderFormPanel({
  order,
  allSkus,
  onBack,
  onCreated,
}: {
  order: PurchaseOrder | null;
  allSkus: KnownSkuOption[];
  onBack: () => void;
  onCreated: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const isNew = order === null;
  // "aguardando_custo" is editable so the user can fill in the nationalization
  // costs (and adjust received quantities) before locking the order as "entregue".
  const isEditable =
    isNew ||
    order.status === "pending" ||
    order.status === "em_transito" ||
    order.status === "aguardando_custo";

  const [name, setName] = useState(order?.name ?? "");
  const [expectedAt, setExpectedAt] = useState(order?.expected_at ?? "");
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [items, setItems] = useState<FormItem[]>(
    order?.items.map((i) => ({ sku: i.sku, quantity: i.quantity, total_cost: i.total_cost })) ?? []
  );
  const [nameError, setNameError] = useState(false);
  const [dateError, setDateError] = useState(false);
  const [itemsError, setItemsError] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(false);
  const [cancelDialog, setCancelDialog] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  const [transitDialog, setTransitDialog] = useState(false);
  const [wantSplit, setWantSplit] = useState(false);
  // Maps SKU → quantity going to new order (part 2)
  const [splitQtys, setSplitQtys] = useState<Record<string, number>>({});
  const [isParsing, setIsParsing] = useState(false);
  const [linkingSku, setLinkingSku] = useState<string | null>(null);
  const [newSkuSheetOpen, setNewSkuSheetOpen] = useState(false);
  const [newSkuForm, setNewSkuForm] = useState<NewSkuFormState>({
    sku: "",
    productName: "",
    subcategoria: "",
  });
  const [newSkuError, setNewSkuError] = useState<string | null>(null);

  const createMutation = useCreatePurchaseOrder();
  const updateMutation = useUpdatePurchaseOrder();
  const startProductionMutation = useStartProduction();
  const markInTransitMutation = useMarkInTransit();
  const markAwaitingCostMutation = useMarkAwaitingCost();
  const markDeliveredMutation = useMarkDelivered();
  const cancelMutation = useCancelPurchaseOrder();
  const deleteMutation = useDeletePurchaseOrder();
  const duplicateMutation = useDuplicatePurchaseOrder();
  const splitAndTransitMutation = useSplitAndTransit();
  const upsertSkuCategory = useUpsertSkuCategory();
  const upsertSkuCatalog = useUpsertSkuCatalog();

  const isMutating =
    createMutation.isPending || updateMutation.isPending ||
    startProductionMutation.isPending || markInTransitMutation.isPending ||
    markAwaitingCostMutation.isPending || markDeliveredMutation.isPending ||
    cancelMutation.isPending ||
    deleteMutation.isPending || duplicateMutation.isPending ||
    upsertSkuCategory.isPending || upsertSkuCatalog.isPending;

  const skuMap = useMemo(() => {
    const m = new Map<string, string>();
    allSkus.forEach((s) => m.set(s.sku, s.productName));
    return m;
  }, [allSkus]);

  const usedSkus = useMemo(() => new Set(items.map((i) => i.sku)), [items]);
  const knownSkuSet = useMemo(() => new Set(allSkus.map((s) => s.sku)), [allSkus]);
  const unknownItems = useMemo(
    () => items.filter((item) => !knownSkuSet.has(item.sku)),
    [items, knownSkuSet]
  );
  const totalCost = useMemo(() => items.reduce((s, i) => s + i.total_cost, 0), [items]);

  function validate() {
    let ok = true;
    let message = "Preencha todos os campos obrigatórios";
    if (!name.trim()) { setNameError(true); ok = false; }
    if (!expectedAt) { setDateError(true); ok = false; }
    if (items.length === 0) { setItemsError(true); ok = false; }
    if (unknownItems.length > 0) {
      ok = false;
      message = "Resolva os SKUs desconhecidos antes de salvar o pedido.";
    }
    if (!ok) toast.error(message);
    return ok;
  }

  async function handleSave() {
    if (isEditable) {
      // Full save (new or pending): validate items too
      if (!validate()) return;
      const payload = { name: name.trim(), expected_at: expectedAt, notes: notes.trim() || null, items };
      if (isNew) {
        const result = await createMutation.mutateAsync(payload);
        toast.success("Pedido criado");
        onCreated(result.id);
      } else {
        await updateMutation.mutateAsync({ orderId: order.id, ...payload });
        toast.success("Pedido atualizado");
      }
    } else if (order) {
      // Light save: only name, date, notes (any status)
      if (!name.trim()) { setNameError(true); toast.error("Nome é obrigatório"); return; }
      if (!expectedAt) { setDateError(true); toast.error("Data é obrigatória"); return; }
      const { error } = await supabaseSG
        .from("sg_purchase_orders")
        .update({
          name: name.trim(),
          expected_at: expectedAt,
          notes: notes.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", order.id);
      if (error) { toast.error("Erro ao salvar"); return; }
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
      toast.success("Pedido atualizado");
    }
  }

  async function handleStartProduction(e?: React.MouseEvent) {
    e?.preventDefault();
    if (!order) return;
    try {
      await startProductionMutation.mutateAsync(order.id);
      toast.success("Pedido movido para produção");
      setConfirmDialog(false);
    } catch {
      // onError in the mutation already shows toast
    }
  }

  function handleMarkInTransit() {
    if (!order) return;
    setWantSplit(false);
    setSplitQtys({});
    setTransitDialog(true);
  }

  const splitSkuCount = Object.values(splitQtys).filter((q) => q > 0).length;
  const splitHasAll = splitSkuCount > 0 && items.every((i) => (splitQtys[i.sku] ?? 0) >= i.quantity);

  async function handleTransitConfirm(e?: React.MouseEvent) {
    e?.preventDefault();
    if (!order) return;
    try {
      if (wantSplit) {
        const entries = Object.entries(splitQtys).filter(([, q]) => q > 0);
        if (entries.length === 0) {
          toast.error("Selecione pelo menos um item para dividir.");
          return;
        }
        if (splitHasAll) {
          toast.error("Não é possível mover todos os itens — pelo menos 1 deve ficar no pedido original.");
          return;
        }
        const splitMap = new Map(entries);
        await splitAndTransitMutation.mutateAsync({ order, splitMap });
        toast.success("Pedido dividido e ambos marcados em trânsito");
      } else {
        await markInTransitMutation.mutateAsync(order.id);
        toast.success("Pedido marcado como em trânsito");
      }
      setTransitDialog(false);
    } catch {
      // onError in the mutation already shows toast
    }
  }

  function toggleSplitSku(sku: string, maxQty: number) {
    setSplitQtys((prev) => {
      const current = prev[sku] ?? 0;
      if (current > 0) {
        const next = { ...prev };
        delete next[sku];
        return next;
      }
      return { ...prev, [sku]: maxQty };
    });
  }

  function setSplitQty(sku: string, qty: number, maxQty: number) {
    setSplitQtys((prev) => ({ ...prev, [sku]: Math.max(0, Math.min(qty, maxQty)) }));
  }

  async function handleMarkAwaitingCost() {
    if (!order) return;
    try {
      await markAwaitingCostMutation.mutateAsync(order.id);
      toast.success("Mercadoria recebida -- aguardando custo de nacionalização");
    } catch {
      // onError in mutation already shows toast
    }
  }

  async function handleMarkDelivered() {
    if (!order) return;
    if (order.status === "em_transito") {
      const ok = window.confirm(
        "Este pedido ainda nao passou por 'Aguardando Custo'. Tem certeza que quer marcar como entregue diretamente? Os custos ja estao lancados corretamente?",
      );
      if (!ok) return;
    }
    await markDeliveredMutation.mutateAsync(order.id);
    toast.success("Pedido finalizado -- custos liberados para CMV");
  }

  async function handleCancel(e?: React.MouseEvent) {
    e?.preventDefault();
    if (!order) return;
    try {
      await cancelMutation.mutateAsync(order.id);
      toast.success("Pedido cancelado");
      setCancelDialog(false);
    } catch {
      // onError in the mutation already shows toast
    }
  }

  async function handleDelete() {
    if (!order) return;
    await deleteMutation.mutateAsync(order.id);
    toast.success("Pedido excluído");
    setDeleteDialog(false);
    onBack();
  }

  async function handleDuplicate() {
    if (!order) return;
    const newOrder = await duplicateMutation.mutateAsync({
      sourceOrder: order,
      newName: `${order.name} (cópia)`,
      newExpectedAt: order.expected_at,
    });
    onCreated(newOrder.id);
  }

  function openCreateSkuSheet(baseSku = "") {
    setNewSkuForm({
      sku: baseSku,
      productName: "",
      subcategoria: "",
    });
    setNewSkuError(null);
    setNewSkuSheetOpen(true);
  }

  function handleLinkUnknown(fromSku: string, toSku: string) {
    setItems((prev) => replaceItemSku(prev, fromSku, toSku));
    setLinkingSku(null);
    toast.success(`SKU ${fromSku} vinculado a ${toSku}`);
  }

  async function handleCreateSku() {
    const sku = newSkuForm.sku.trim().toUpperCase();
    const productName = newSkuForm.productName.trim();
    const subcategoria = newSkuForm.subcategoria;

    if (!sku || !productName || !subcategoria) {
      setNewSkuError("Preencha SKU, nome do produto e subcategoria.");
      return;
    }

    if (knownSkuSet.has(sku)) {
      setNewSkuError("Esse SKU já existe.");
      return;
    }

    try {
      const categoria = SUBCATEGORIA_TO_CATEGORIA[subcategoria];
      await upsertSkuCategory.mutateAsync([{ sku, categoria, subcategoria }]);
      await upsertSkuCatalog.mutateAsync({ sku, details: productName });
      setItems((prev) => prev.map((item) => item.sku === linkingSku ? { ...item, sku } : item));
      setLinkingSku(null);
      setNewSkuSheetOpen(false);
      toast.success(`SKU ${sku} criado com sucesso`);
    } catch (error) {
      console.error("[InvoiceView] Create SKU error:", error);
      setNewSkuError("Não foi possível criar o SKU agora.");
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setIsParsing(true);
    const isSpreadsheet = /\.(xlsx|xls|csv)$/i.test(file.name);
    try {
      let parsed: { sku: string; quantity: number; total_cost: number | null }[];

      if (isSpreadsheet) {
        const XLSX = await import("xlsx");
        const workbook = /\.(csv)$/i.test(file.name)
          ? XLSX.read(await file.text(), { type: "string" })
          : XLSX.read(await file.arrayBuffer(), { type: "array" });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });

        // Try direct header-based parse (fast path, no API call)
        if (rows.length > 0) {
          const normalize = (s: unknown) => String(s).toLowerCase().replace(/[\s_]/g, "");
          const headers = Object.keys(rows[0]).map(normalize);
          const skuIdx   = headers.findIndex(h => h.includes("sku") || h.includes("codigo") || h.includes("código") || h.includes("ref"));
          const qtyIdx   = headers.findIndex(h => h.includes("quant") || h.includes("qtd") || h.includes("qty"));
          const costIdx  = headers.findIndex(h => h.includes("custo") || h.includes("cost") || h.includes("valor") || h.includes("preco") || h.includes("preço") || h.includes("total"));

          if (skuIdx >= 0 && qtyIdx >= 0) {
            const origHeaders = Object.keys(rows[0]);
            const directItems = rows
              .map(row => ({
                sku: String(row[origHeaders[skuIdx]] ?? "").trim(),
                quantity: Math.max(1, Math.round(parseFloat(String(row[origHeaders[qtyIdx]] ?? "1")) || 1)),
                total_cost: costIdx >= 0 ? (parseFloat(String(row[origHeaders[costIdx]] ?? "0")) || 0) : 0,
              }))
              .filter(i => i.sku);

            if (directItems.length > 0) {
              const existingSkus = new Set(items.map((i) => i.sku));
              const newItems = directItems.filter(i => !existingSkus.has(i.sku));
              const duplicates = directItems.length - newItems.length;
              if (newItems.length === 0) { toast.warning("Nenhum item novo encontrado na planilha."); return; }
              setItems(prev => [...prev, ...newItems]);
              setItemsError(false);
              const missingCost = newItems.filter(i => i.total_cost === 0).length;
              if (missingCost > 0) toast.warning(`${newItems.length} itens importados. ${missingCost} sem valor — preencha manualmente.`);
              else toast.success(`${newItems.length} itens importados da planilha.`);
              if (duplicates > 0) toast.info(`${duplicates} SKU(s) já existiam e foram ignorados.`);
              return;
            }
          }
        }

        // Fallback: send CSV to server-side Edge Function
        const csv = XLSX.utils.sheet_to_csv(sheet);
        const { data: session } = await supabaseSG.auth.getSession();
        const token = session?.session?.access_token;
        const sgUrl = import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, "");
        const res = await fetch(`${sgUrl}/functions/v1/parse-invoice`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || "",
          },
          body: JSON.stringify({ type: "csv", content: csv }),
        });
        if (!res.ok) throw new Error(`Erro no servidor: ${res.status}`);
        const result = await res.json();
        parsed = result.items;
      } else {
        const arrayBuffer = await file.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);
        let binary = "";
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        const base64 = btoa(binary);

        const { data: session } = await supabaseSG.auth.getSession();
        const token = session?.session?.access_token;
        const sgUrl = import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, "");
        const res = await fetch(`${sgUrl}/functions/v1/parse-invoice`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || "",
          },
          body: JSON.stringify({ type: "pdf", content: base64 }),
        });
        if (!res.ok) throw new Error(`Erro no servidor: ${res.status}`);
        const result = await res.json();
        parsed = result.items;
      }

      if (!parsed || parsed.length === 0) throw new Error("Resposta inválida da IA");

      const existingSkus = new Set(items.map((i) => i.sku));
      const newItems = parsed
        .filter((i) => i.sku && !existingSkus.has(i.sku))
        .map((i) => ({ sku: String(i.sku), quantity: Math.max(1, Math.round(i.quantity || 1)), total_cost: i.total_cost ?? 0 }));
      const duplicates = parsed.filter((i) => existingSkus.has(i.sku)).length;

        const fileType = isSpreadsheet ? "planilha" : "PDF";
      if (newItems.length === 0) {
        toast.warning(`Nenhum item novo encontrado na ${fileType}.`);
        return;
      }
      setItems((prev) => [...prev, ...newItems]);
      setItemsError(false);
      const missingCost = newItems.filter((i) => i.total_cost === 0).length;
      if (missingCost > 0) {
        toast.warning(`${newItems.length} itens importados. ${missingCost} sem valor — preencha manualmente.`);
      } else {
        toast.success(`${newItems.length} itens importados do ${fileType}.`);
      }
      if (duplicates > 0) toast.info(`${duplicates} SKU(s) já existiam e foram ignorados.`);
    } catch (err) {
      console.error("[File Parse]", err);
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Erro ao processar arquivo: ${msg}`);
    } finally {
      setIsParsing(false);
    }
  }

  return (
    <>
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="flex-shrink-0 border-b px-6 pt-5 pb-4 space-y-3 border-sg-border">
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className="flex items-center justify-center rounded-lg h-7 w-7 transition-colors hover:bg-white/[0.06] text-sg-text-secondary"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex-1 min-w-0">
              <input
                type="text"
                placeholder="Nome do pedido *"
                value={name}
                onChange={(e) => { setName(e.target.value); if (e.target.value.trim()) setNameError(false); }}
                className={`w-full rounded-lg border px-3 py-1.5 text-sm font-semibold outline-none bg-sg-surface-alt text-sg-text-primary ${nameError ? "border-sg-danger" : "border-sg-border"}`}
              />
            </div>
            {order && <StatusBadge status={order.status} />}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs flex-shrink-0 text-sg-text-secondary">
              Previsão de entrega:
            </span>
            <DatePicker
              value={expectedAt}
              onChange={async (d) => {
                setExpectedAt(d);
                setDateError(false);
                // Persist date change immediately for existing orders (any status)
                if (order && d) {
                  try {
                    await supabaseSG
                      .from("sg_purchase_orders")
                      .update({ expected_at: d, updated_at: new Date().toISOString() })
                      .eq("id", order.id);
                  } catch {
                    // silent — will be saved on next full save
                  }
                }
              }}
            />
            {dateError && <span className="text-sg-xs text-sg-danger">Obrigatório</span>}
          </div>

          {order && (order.shipped_at || order.delivered_at) && (
            <div className="flex flex-wrap gap-3 text-xs text-sg-text-secondary">
              {order.shipped_at && <span>Em trânsito desde {format(new Date(order.shipped_at + "T00:00:00"), "dd/MM/yyyy", { locale: ptBR })}</span>}
              {order.delivered_at && <span>Entregue em {format(new Date(order.delivered_at + "T00:00:00"), "dd/MM/yyyy", { locale: ptBR })}</span>}
            </div>
          )}

          <textarea
            placeholder="Observações (opcional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none resize-none bg-sg-surface-alt border-sg-border text-sg-text-primary"
          />
        </div>

        {/* Items table */}
        <div className="flex-1 overflow-y-auto">
          {unknownItems.length > 0 && (
            <div className="mx-6 mt-4 rounded-xl border border-sg-warning/30 bg-sg-warning/10 p-4">
              <p className="text-xs font-semibold text-sg-warning">
                SKUs desconhecidos encontrados no pedido
              </p>
              <p className="mt-1 text-xs text-sg-text-secondary">
                Vincule a um SKU existente ou crie um novo cadastro antes de salvar.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {unknownItems.map((item) => (
                  <span key={item.sku} className="rounded-full bg-black/20 px-2.5 py-1 text-[11px] font-semibold text-sg-warning">
                    {item.sku}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div
            className="sticky top-0 grid text-sg-xs font-semibold px-6 py-2 border-b bg-sg-surface-header border-sg-border-subtle text-sg-text-tertiary"
            style={{
              gridTemplateColumns: "1fr 2fr 80px 110px 90px 36px",
            }}
          >
            <span>SKU</span>
            <span>Produto</span>
            <span className="text-right">Qtd</span>
            <span className="text-right">Custo Total (USD)</span>
            <span className="text-right">Custo Unit. (USD)</span>
            <span />
          </div>

          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2 text-sg-text-tertiary">
              <Package className="h-8 w-8 opacity-25" />
              <p className="text-xs">
                {itemsError ? "Adicione pelo menos um item" : "Nenhum item adicionado"}
              </p>
            </div>
          ) : (
            items.map((item, idx) => {
              const isUnknown = !knownSkuSet.has(item.sku);
              const productName = skuMap.get(item.sku) ?? (isUnknown ? "SKU não encontrado" : "—");
              const unitCost = item.quantity > 0 ? item.total_cost / item.quantity : 0;
              return (
                <div key={item.sku}>
                  <div
                    className={`grid items-center px-6 py-2 ${idx % 2 === 0 ? "bg-sg-surface-alt" : "bg-sg-bg"}`}
                    style={{
                      gridTemplateColumns: "1fr 2fr 80px 110px 90px 36px",
                    }}
                  >
                    <span className={`text-xs font-semibold truncate ${isUnknown ? "text-sg-warning" : "text-sg-text-primary"}`}>
                      {item.sku}
                    </span>
                    <span className={`text-sg-xs truncate pr-2 ${isUnknown ? "text-sg-warning/80" : "text-sg-text-secondary"}`}>
                      {productName}
                    </span>
                    {isEditable ? (
                      <input
                        type="number" min="0" step="1" value={item.quantity}
                        onChange={(e) => {
                          const q = parseFloat(e.target.value);
                          if (!isNaN(q) && q >= 0)
                            setItems((p) => p.map((i) => i.sku === item.sku ? { ...i, quantity: q } : i));
                        }}
                        className="w-full rounded border text-right px-2 py-1 text-xs outline-none tabular-nums bg-sg-surface-alt border-sg-border text-sg-text-primary"
                      />
                    ) : (
                      <span className="text-xs text-right tabular-nums text-sg-text-primary">
                        {item.quantity}
                      </span>
                    )}
                    {isEditable ? (
                      <input
                        type="number" min="0" step="0.01" value={item.total_cost}
                        onChange={(e) => {
                          const c = parseFloat(e.target.value.replace(",", "."));
                          if (!isNaN(c) && c >= 0)
                            setItems((p) => p.map((i) => i.sku === item.sku ? { ...i, total_cost: c } : i));
                        }}
                        className="w-full rounded border text-right px-2 py-1 text-xs outline-none tabular-nums bg-sg-surface-alt border-sg-border text-sg-text-primary"
                      />
                    ) : (
                      <span className="text-xs text-right tabular-nums text-sg-text-primary">
                        {formatUSD(item.total_cost)}
                      </span>
                    )}
                    {isEditable ? (
                      <input
                        type="number" min="0" step="0.01" value={unitCost}
                        onChange={(e) => {
                          const u = parseFloat(e.target.value.replace(",", "."));
                          if (!isNaN(u) && u >= 0)
                            setItems((p) => p.map((i) => i.sku === item.sku ? { ...i, total_cost: Math.round(u * i.quantity * 100) / 100 } : i));
                        }}
                        className="w-full rounded border text-right px-2 py-1 text-xs outline-none tabular-nums bg-sg-surface-alt border-sg-border text-sg-text-primary"
                      />
                    ) : (
                      <span className="text-sg-xs text-right tabular-nums text-sg-text-tertiary">
                        {formatUSD(unitCost)}
                      </span>
                    )}
                    {isEditable ? (
                      <button
                        onClick={() => setItems((p) => p.filter((i) => i.sku !== item.sku))}
                        className="flex items-center justify-center h-6 w-6 rounded transition-colors hover:bg-red-500/20 text-sg-text-tertiary"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : <span />}
                  </div>

                  {isEditable && isUnknown && (
                    <div className={`flex items-center gap-2 px-6 py-2 border-t border-sg-warning/20 ${idx % 2 === 0 ? "bg-sg-surface-alt" : "bg-sg-bg"}`}>
                      <span className="text-[11px] text-sg-warning">
                        SKU não encontrado.
                      </span>
                      <Popover open={linkingSku === item.sku} onOpenChange={(open) => setLinkingSku(open ? item.sku : null)}>
                        <PopoverTrigger asChild>
                          <button className="rounded-lg border border-sg-warning/30 px-2.5 py-1 text-[11px] font-semibold text-sg-warning">
                            Vincular
                          </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-[360px] p-0 bg-sg-surface border-sg-border" align="start">
                          <Command filter={(value, search) => (value.toLowerCase().includes(search.toLowerCase()) ? 1 : 0)}>
                            <CommandInput placeholder="Buscar SKU existente..." className="text-sg-text-primary text-[13px]" />
                            <CommandList className="max-h-[260px]">
                              <CommandEmpty className="py-6 text-center text-xs text-sg-text-tertiary">
                                Nenhum SKU encontrado
                              </CommandEmpty>
                              <CommandGroup>
                                {allSkus.map((sku) => (
                                  <CommandItem
                                    key={sku.sku}
                                    value={`${sku.sku} ${sku.productName}`}
                                    onSelect={() => handleLinkUnknown(item.sku, sku.sku)}
                                    className="cursor-pointer px-4 py-2.5"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-sg-text-primary">{sku.sku}</p>
                                      <p className="text-sg-xs truncate text-sg-text-tertiary">{sku.productName}</p>
                                    </div>
                                  </CommandItem>
                                ))}
                              </CommandGroup>
                            </CommandList>
                          </Command>
                        </PopoverContent>
                      </Popover>
                      <button
                        onClick={() => {
                          setLinkingSku(item.sku);
                          openCreateSkuSheet(item.sku);
                        }}
                        className="rounded-lg border border-sg-info/30 px-2.5 py-1 text-[11px] font-semibold text-sg-info"
                      >
                        Criar
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}

        </div>

        {/* Add item / import — fixed above footer */}
        {isEditable && (
          <div className="flex-shrink-0">
            <SkuAutocomplete
              allSkus={allSkus}
              usedSkus={usedSkus}
              onSelect={(sku) => { setItems((p) => [...p, { sku, quantity: 1, total_cost: 0 }]); setItemsError(false); }}
            />
            <div
              className="px-6 py-2 border-t flex items-center gap-2 border-sg-border-subtle"
            >
              <span className="text-sg-xs text-sg-text-tertiary">
                ou importe por PDF/Excel/CSV:
              </span>
              <label
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors border-[#C084FC60] text-[#C084FC] bg-[rgba(192,132,252,0.08)] ${isParsing ? "opacity-60 cursor-not-allowed" : "cursor-pointer hover:bg-white/[0.04]"}`}
              >
                {isParsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                {isParsing ? "Lendo arquivo..." : "Importar arquivo"}
                <input type="file" accept=".pdf,.xlsx,.xls,.csv" className="hidden" disabled={isParsing} onChange={handleFileUpload} />
              </label>
            </div>
          </div>
        )}

        {/* Footer */}
        <div
          className="flex-shrink-0 border-t px-6 py-4 border-sg-border bg-sg-surface"
        >
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-medium text-sg-text-secondary">
              Total do pedido (USD)
            </span>
            <span className="text-base font-semibold tabular-nums text-sg-text-primary">
              {formatUSD(totalCost)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleSave}
              disabled={isMutating}
              className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-sg-success/[0.15] text-sg-success hover:brightness-110 disabled:opacity-50"
            >
              {isMutating ? "Salvando..." : "Salvar"}
            </button>
            {order?.status === "pending" && (
              <>
                <button
                  onClick={() => setConfirmDialog(true)}
                  disabled={isMutating}
                  className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-sg-success/[0.15] text-sg-success hover:brightness-110 disabled:opacity-50"
                >
                  Confirmar Produção
                </button>
                <button
                  onClick={() => setCancelDialog(true)}
                  disabled={isMutating}
                  className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-sg-danger/[0.15] text-sg-danger hover:brightness-110 disabled:opacity-50"
                >
                  Cancelar Pedido
                </button>
              </>
            )}
            {order?.status === "em_producao" && (
              <>
                <button
                  onClick={handleMarkInTransit}
                  disabled={isMutating}
                  className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-sg-info/[0.15] text-sg-info hover:brightness-110 disabled:opacity-50"
                >
                  Marcar Trânsito
                </button>
                <button
                  onClick={() => setCancelDialog(true)}
                  disabled={isMutating}
                  className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-sg-danger/[0.15] text-sg-danger hover:brightness-110 disabled:opacity-50"
                >
                  Cancelar Pedido
                </button>
              </>
            )}
            {order?.status === "em_transito" && (
              <button
                onClick={handleMarkAwaitingCost}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-[rgba(251,146,60,0.15)] text-[#FB923C] hover:brightness-110 disabled:opacity-50"
              >
                Mercadoria Chegou
              </button>
            )}
            {order?.status === "aguardando_custo" && (
              <button
                onClick={handleMarkDelivered}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-sg-success/[0.15] text-sg-success hover:brightness-110 disabled:opacity-50"
                title="Confirma os custos de nacionalizacao e libera o pedido para o calculo de CMV"
              >
                Finalizar (lançar CMV)
              </button>
            )}
            {order?.status === "entregue" && (
              <button
                onClick={handleDuplicate}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-sg-warning/[0.15] text-sg-warning hover:brightness-110 disabled:opacity-50"
              >
                {isMutating ? "Duplicando..." : "Duplicar Pedido"}
              </button>
            )}
            {order?.status === "cancelled" && (
              <button
                onClick={() => setDeleteDialog(true)}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 text-xs font-semibold transition-colors bg-sg-danger/[0.15] text-sg-danger hover:brightness-110 disabled:opacity-50"
              >
                <Trash2 className="inline h-3.5 w-3.5 mr-1.5 -mt-0.5" />
                Excluir Pedido
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Confirm AlertDialog */}
      <AlertDialog open={confirmDialog} onOpenChange={setConfirmDialog}>
        <AlertDialogContent className="bg-sg-surface border-sg-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sg-text-primary">
              Confirmar início de produção de {items.length} item{items.length !== 1 ? "s" : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sg-text-secondary">
              {order?.name} — {formatUSD(totalCost)}<br />Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-sg-border text-sg-text-secondary">Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleStartProduction}
              disabled={startProductionMutation.isPending}
              style={{ backgroundColor: "rgba(74,222,128,0.20)", color: "#4ADE80" }}
            >
              {startProductionMutation.isPending ? "Confirmando..." : "Confirmar Produção"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Cancel AlertDialog */}
      <AlertDialog open={cancelDialog} onOpenChange={setCancelDialog}>
        <AlertDialogContent className="bg-sg-surface border-sg-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sg-text-primary">
              Cancelar pedido &apos;{order?.name}&apos;?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sg-text-secondary">
              Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-sg-border text-sg-text-secondary">Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleCancel}
              disabled={cancelMutation.isPending}
              style={{ backgroundColor: "rgba(248,113,113,0.20)", color: "#F87171" }}
            >
              {cancelMutation.isPending ? "Cancelando..." : "Cancelar Pedido"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Transit / Split AlertDialog */}
      <AlertDialog open={transitDialog} onOpenChange={setTransitDialog}>
        <AlertDialogContent className="bg-sg-surface border-sg-border max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sg-text-primary">
              Marcar em trânsito
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sg-text-secondary" asChild>
              <div>
                <p className="mb-3">{order?.name} — {items.length} ite{items.length !== 1 ? "ns" : "m"}</p>

                {!wantSplit ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-xs">Deseja dividir este pedido antes de marcar em trânsito?</p>
                    <div className="flex gap-2 mt-1">
                      <button
                        onClick={() => setWantSplit(true)}
                        className="flex-1 rounded-lg py-2 text-xs font-semibold border border-sg-border text-sg-text-primary hover:bg-white/[0.04] transition-colors"
                      >
                        Sim, dividir
                      </button>
                      <button
                        onClick={handleTransitConfirm}
                        disabled={markInTransitMutation.isPending}
                        className="flex-1 rounded-lg py-2 text-xs font-semibold bg-sg-info/[0.15] text-sg-info hover:brightness-110 transition-colors disabled:opacity-50"
                      >
                        {markInTransitMutation.isPending ? "Marcando..." : "Não, marcar tudo"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <p className="text-xs font-medium text-sg-text-primary">Selecione os itens e quantidades para o <span className="text-sg-info">novo pedido</span> (parte 2):</p>
                    <div className="max-h-60 overflow-y-auto rounded-lg border border-sg-border divide-y divide-sg-border-subtle">
                      {items.map((item) => {
                        const splitQty = splitQtys[item.sku] ?? 0;
                        const checked = splitQty > 0;
                        const remainQty = item.quantity - splitQty;
                        return (
                          <div key={item.sku} className="px-3 py-2 hover:bg-white/[0.03] transition-colors">
                            <label className="flex items-center gap-3 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSplitSku(item.sku, item.quantity)}
                                className="h-3.5 w-3.5 rounded accent-sg-info"
                              />
                              <span className="flex-1 text-xs font-mono text-sg-text-primary">{item.sku}</span>
                              <span className="text-xs text-sg-text-tertiary">total: {item.quantity}</span>
                            </label>
                            {checked && (
                              <div className="flex items-center gap-2 mt-1.5 ml-[26px]">
                                <span className="text-[11px] text-sg-text-tertiary whitespace-nowrap">Enviar:</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={item.quantity}
                                  value={splitQty}
                                  onChange={(e) => setSplitQty(item.sku, parseInt(e.target.value) || 0, item.quantity)}
                                  className="w-16 rounded border px-2 py-0.5 text-xs text-center bg-sg-surface-alt border-sg-border text-sg-text-primary"
                                />
                                <span className="text-[11px] text-sg-text-tertiary">
                                  de {item.quantity} — fica {remainQty} no original
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex justify-between text-[11px] text-sg-text-tertiary px-1 mt-1">
                      <span>Pedido original: {items.filter((i) => (i.quantity - (splitQtys[i.sku] ?? 0)) > 0).length} SKU(s)</span>
                      <span>Novo pedido: {splitSkuCount} SKU(s)</span>
                    </div>
                  </div>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {wantSplit && (
            <AlertDialogFooter>
              <AlertDialogCancel className="bg-transparent border-sg-border text-sg-text-secondary" onClick={() => setWantSplit(false)}>Voltar</AlertDialogCancel>
              <AlertDialogAction
                onClick={handleTransitConfirm}
                disabled={splitAndTransitMutation.isPending || splitSkuCount === 0 || splitHasAll}
                style={{ backgroundColor: "rgba(96,165,250,0.20)", color: "#60A5FA" }}
              >
                {splitAndTransitMutation.isPending ? "Dividindo..." : "Dividir e marcar trânsito"}
              </AlertDialogAction>
            </AlertDialogFooter>
          )}
        </AlertDialogContent>
      </AlertDialog>

      <NewSkuSheet
        open={newSkuSheetOpen}
        onOpenChange={(open) => {
          setNewSkuSheetOpen(open);
          if (!open) {
            setNewSkuError(null);
            setLinkingSku(null);
          }
        }}
        form={newSkuForm}
        onFormChange={(patch) => {
          setNewSkuForm((prev) => ({ ...prev, ...patch }));
          if (newSkuError) setNewSkuError(null);
        }}
        onSave={handleCreateSku}
        isSaving={upsertSkuCategory.isPending || upsertSkuCatalog.isPending}
        error={newSkuError}
      />

      {/* Delete AlertDialog */}
      <AlertDialog open={deleteDialog} onOpenChange={setDeleteDialog}>
        <AlertDialogContent className="bg-sg-surface border-sg-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sg-text-primary">
              Excluir pedido &apos;{order?.name}&apos;?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sg-text-secondary">
              O pedido será removido permanentemente do sistema. Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-sg-border text-sg-text-secondary">Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
              style={{ backgroundColor: "rgba(248,113,113,0.20)", color: "#F87171" }}
            >
              {deleteMutation.isPending ? "Excluindo..." : "Excluir Permanentemente"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ── Main InvoiceView ───────────────────────────────────────────

export default function InvoiceView() {
  const ordersQuery = usePurchaseOrders();
  const stockQuery = useStock();
  const skuCategories = useSkuCategories();
  const skuCatalog = useSkuCatalog();

  const [panelState, setPanelState] = useState<PanelState>({ type: "empty" });
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [chartMode, setChartMode] = useState<"calendar" | "bars">("calendar");

  const orders = ordersQuery.data ?? [];
  const allSkus = useMemo(() => {
    const map = new Map<string, KnownSkuOption>();

    for (const row of stockQuery.rows) {
      map.set(row.sku, {
        sku: row.sku,
        productName: row.productName,
        totalStock: row.totalStock,
      });
    }

    for (const row of skuCategories.data?.rows ?? []) {
      if (!map.has(row.sku)) {
        map.set(row.sku, {
          sku: row.sku,
          productName: skuCatalog.data?.get(row.sku) ?? row.sku,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => a.sku.localeCompare(b.sku));
  }, [stockQuery.rows, skuCategories.data?.rows, skuCatalog.data]);

  const filteredOrders = useMemo(() => {
    if (statusFilter === "all") return orders;
    return orders.filter((o) => o.status === statusFilter);
  }, [orders, statusFilter]);

  const currentOrder = useMemo(() => {
    if (panelState.type === "detail") return orders.find((o) => o.id === panelState.orderId) ?? null;
    return null;
  }, [panelState, orders]);

  const isLoading = ordersQuery.isLoading || stockQuery.isLoading || skuCategories.isLoading || skuCatalog.isLoading;

  return (
    <div className="flex flex-1 h-full min-h-0">
      {/* Left: Order List */}
      <div
        className="w-[360px] shrink-0 flex flex-col border-r border-sg-border"
      >
        {/* Header */}
        <div
          className="flex-shrink-0 flex items-center justify-between px-5 py-4 border-b border-sg-border"
        >
          <h2 className="text-base font-semibold text-sg-text-primary">
            Pedidos de Compra
          </h2>
          <button
            onClick={() => setPanelState({ type: "new" })}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors bg-sg-warning/[0.15] text-sg-warning hover:brightness-110"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Pedido
          </button>
        </div>

        {/* Filter tabs */}
        <div
          className="flex-shrink-0 flex flex-wrap gap-1 px-5 py-2 border-b border-sg-border-subtle"
        >
          {FILTER_BUTTONS.map((btn) => (
            <button
              key={btn.key}
              onClick={() => setStatusFilter(btn.key)}
              className={`rounded-md px-2.5 py-1 text-sg-xs font-medium transition-colors ${
                statusFilter === btn.key
                  ? "bg-sg-active-bg text-sg-text-primary"
                  : "text-sg-text-secondary"
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        {/* Orders */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {isLoading ? (
            [...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-xl bg-white/[0.06]" />
            ))
          ) : filteredOrders.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full py-16 gap-3 text-sg-text-tertiary">
              <Package className="h-10 w-10 opacity-30" />
              <p className="text-sm">Nenhum pedido encontrado</p>
            </div>
          ) : (
            filteredOrders.map((order) => {
              const totalCost = order.items.reduce((s, i) => s + i.total_cost, 0);
              const isSelected = panelState.type === "detail" && panelState.orderId === order.id;
              return (
                <button
                  key={order.id}
                  onClick={() => setPanelState({ type: "detail", orderId: order.id })}
                  className={`w-full text-left rounded-xl border p-4 transition-colors hover:bg-white/[0.04] ${
                    isSelected
                      ? "bg-white/[0.06] border-white/20"
                      : "bg-sg-surface-alt border-sg-border"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold truncate text-sg-text-primary">
                        {order.name}
                      </p>
                      <p className="text-sg-xs mt-0.5 text-sg-text-secondary">
                        Previsto para {format(new Date(order.expected_at + "T00:00:00"), "dd/MM/yyyy", { locale: ptBR })}
                        {" · "}{order.items.length} item{order.items.length !== 1 ? "s" : ""}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                      <StatusBadge status={order.status} />
                      <p className="text-xs font-semibold tabular-nums text-sg-text-primary">
                        {formatUSD(totalCost)}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Calendar+Chart / Order Form */}
      <div className="flex-1 min-w-0 flex flex-col">
        {panelState.type === "empty" ? (
          <div className="flex flex-col h-full">
            {/* View toggle */}
            <div className="flex-shrink-0 flex justify-end px-6 pt-4">
              <div className="flex rounded-lg border border-sg-border overflow-hidden">
                <button
                  onClick={() => setChartMode("calendar")}
                  className={`p-1.5 transition-colors ${
                    chartMode === "calendar"
                      ? "bg-white/10 text-sg-text-primary"
                      : "text-sg-text-tertiary hover:text-sg-text-secondary"
                  }`}
                  title="Calendário"
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => setChartMode("bars")}
                  className={`p-1.5 transition-colors ${
                    chartMode === "bars"
                      ? "bg-white/10 text-sg-text-primary"
                      : "text-sg-text-tertiary hover:text-sg-text-secondary"
                  }`}
                  title="Gráfico de barras"
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            {/* View content */}
            <div className="flex-1 min-h-0">
              {chartMode === "calendar" ? (
                <DeliveryCalendar
                  orders={orders}
                  onSelectOrder={(id) => setPanelState({ type: "detail", orderId: id })}
                />
              ) : (
                <DeliveryBarChart
                  orders={orders}
                  onSelectOrder={(id) => setPanelState({ type: "detail", orderId: id })}
                />
              )}
            </div>
          </div>
        ) : (
          <OrderFormPanel
            key={panelState.type === "detail" ? panelState.orderId : "new"}
            order={panelState.type === "new" ? null : (currentOrder ?? null)}
            allSkus={allSkus}
            onBack={() => setPanelState({ type: "empty" })}
            onCreated={(id) => setPanelState({ type: "detail", orderId: id })}
          />
        )}
      </div>
    </div>
  );
}
