import { useState, useEffect, useMemo } from "react";
import {
  ArrowLeft,
  Plus,
  Trash2,
  Package,
  CalendarIcon,
  ChevronDown,
} from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";

import { formatCurrency } from "@/lib/sg-utils";
import type { PurchaseOrder } from "@/lib/sg-types";
import {
  useCreatePurchaseOrder,
  useUpdatePurchaseOrder,
  useStartProduction,
  useMarkInTransit,
  useMarkAwaitingCost,
  useMarkDelivered,
  useCancelPurchaseOrder,
  useDuplicatePurchaseOrder,
} from "@/hooks/usePurchaseOrders";

// -- Types ----------------------------------------------------------------

type DrawerView =
  | { type: "list" }
  | { type: "new" }
  | { type: "detail"; orderId: string };

type StatusFilter = "all" | PurchaseOrder["status"];

interface FormItem {
  sku: string;
  quantity: number;
  total_cost: number;
}

export interface PurchaseOrderDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orders: PurchaseOrder[];
  allSkus: { sku: string; productName: string }[];
}

// -- Constants ------------------------------------------------------------

const STATUS_CONFIG: Record<PurchaseOrder["status"], { label: string; twColor: string; twBg: string; twBorderL: string }> = {
  pending: { label: "Pendente", twColor: "text-sg-warning", twBg: "bg-sg-warning-bg", twBorderL: "border-l-sg-warning" },
  em_producao: { label: "Em Produção", twColor: "text-sg-info", twBg: "bg-sg-info-bg", twBorderL: "border-l-sg-info" },
  em_transito: { label: "Em Trânsito", twColor: "text-[#A78BFA]", twBg: "bg-[rgba(167,139,250,0.15)]", twBorderL: "border-l-[#A78BFA]" },
  aguardando_custo: { label: "Aguardando Custo", twColor: "text-[#FB923C]", twBg: "bg-[rgba(251,146,60,0.15)]", twBorderL: "border-l-[#FB923C]" },
  entregue: { label: "Entregue", twColor: "text-sg-success", twBg: "bg-sg-success-bg", twBorderL: "border-l-sg-success" },
  cancelled: { label: "Cancelado", twColor: "text-sg-danger", twBg: "bg-sg-danger-bg", twBorderL: "border-l-sg-danger" },
};

// -- Status Badge ---------------------------------------------------------

function StatusBadge({ status }: { status: PurchaseOrder["status"] }) {
  const cfg = STATUS_CONFIG[status];
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-2 py-0.5 text-sg-xs font-semibold border-l-[3px]",
        cfg.twColor, cfg.twBg, cfg.twBorderL
      )}
    >
      {cfg.label}
    </span>
  );
}

// -- Order List View ------------------------------------------------------

interface OrderListViewProps {
  orders: PurchaseOrder[];
  onNewOrder: () => void;
  onSelectOrder: (orderId: string) => void;
}

function OrderListView({ orders, onNewOrder, onSelectOrder }: OrderListViewProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const filteredOrders = useMemo(() => {
    if (statusFilter === "all") return orders;
    return orders.filter((o) => o.status === statusFilter);
  }, [orders, statusFilter]);

  const filterButtons: { key: StatusFilter; label: string }[] = [
    { key: "all", label: "Todos" },
    { key: "pending", label: "Pendentes" },
    { key: "em_producao", label: "Em Produção" },
    { key: "em_transito", label: "Em Trânsito" },
    { key: "aguardando_custo", label: "Aguardando Custo" },
    { key: "entregue", label: "Entregues" },
    { key: "cancelled", label: "Cancelados" },
  ];

  return (
    <div className="flex flex-col h-full">
      {/* Fixed header */}
      <div className="flex-shrink-0 flex items-center justify-between px-5 py-4 border-b border-sg-border">
        <h2 className="text-sg-base font-semibold text-sg-text-primary">
          Pedidos de Reposicao
        </h2>
        <button
          onClick={onNewOrder}
          className="flex items-center gap-1.5 rounded-lg px-4 py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 bg-sg-warning-bg text-sg-warning"
        >
          <Plus className="h-3.5 w-3.5" />
          Novo Pedido
        </button>
      </div>

      {/* Filter tabs */}
      <div className="flex-shrink-0 flex gap-1 px-5 py-2 border-b border-sg-border-subtle">
        {filterButtons.map((btn) => (
          <button
            key={btn.key}
            onClick={() => setStatusFilter(btn.key)}
            className={cn(
              "rounded-md px-3 py-2 min-h-[44px] text-sg-xs font-medium transition-colors",
              statusFilter === btn.key
                ? "bg-sg-active-bg text-sg-text-primary"
                : "text-sg-text-secondary hover:bg-sg-hover-bg"
            )}
          >
            {btn.label}
          </button>
        ))}
      </div>

      {/* Scrollable order list */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
        {filteredOrders.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full py-16 gap-3 text-sg-text-tertiary">
            <Package className="h-10 w-10 opacity-30" />
            <p className="text-sg-sm">
              Nenhum pedido de reposicao
            </p>
          </div>
        ) : (
          filteredOrders.map((order) => {
            const totalCost = order.items.reduce(
              (sum, item) => sum + item.total_cost,
              0
            );
            const formattedDate = order.expected_at
              ? format(new Date(order.expected_at + "T00:00:00"), "dd/MM/yyyy", {
                  locale: ptBR,
                })
              : "\u2014";

            return (
              <button
                key={order.id}
                onClick={() => onSelectOrder(order.id)}
                className="w-full text-left rounded-xl border p-4 transition-colors hover:bg-white/[0.04] bg-sg-surface-alt border-sg-border"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-sg-sm font-semibold truncate text-sg-text-primary">
                      {order.name}
                    </p>
                    <p className="text-sg-xs mt-0.5 text-sg-text-secondary">
                      Previsto para {formattedDate} · {order.items.length} item
                      {order.items.length !== 1 ? "s" : ""}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                    <StatusBadge status={order.status} />
                    <p className="text-sg-xs font-semibold tabular-nums text-sg-text-primary">
                      {formatCurrency(totalCost)}
                    </p>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

// -- SKU Autocomplete -----------------------------------------------------

interface SkuAutocompleteProps {
  allSkus: { sku: string; productName: string }[];
  usedSkus: Set<string>;
  onSelect: (sku: string) => void;
}

function SkuAutocomplete({ allSkus, usedSkus, onSelect }: SkuAutocompleteProps) {
  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");

  const availableSkus = useMemo(
    () => allSkus.filter((s) => !usedSkus.has(s.sku)),
    [allSkus, usedSkus]
  );

  function handleSelect(sku: string) {
    onSelect(sku);
    setOpen(false);
    setInputValue("");
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="flex items-center gap-2 rounded-lg border px-4 py-2 min-h-[44px] text-sg-xs font-medium transition-colors hover:bg-sg-hover-bg border-sg-border text-sg-text-secondary bg-transparent"
        >
          <Plus className="h-3.5 w-3.5" />
          Adicionar item
          <ChevronDown className="h-3 w-3 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 w-[320px] bg-sg-surface border border-sg-border"
        align="start"
      >
        <Command
          filter={(value, search) =>
            value.toLowerCase().includes(search.toLowerCase()) ? 1 : 0
          }
        >
          <CommandInput
            placeholder="Buscar por codigo SKU..."
            value={inputValue}
            onValueChange={setInputValue}
            className="text-sg-xs text-sg-text-primary"
          />
          <CommandList className="max-h-[220px]">
            <CommandEmpty className="py-4 text-center text-sg-xs text-sg-text-tertiary">
              Nenhum SKU encontrado
            </CommandEmpty>
            <CommandGroup>
              {availableSkus.map((s) => (
                <CommandItem
                  key={s.sku}
                  value={s.sku}
                  onSelect={() => handleSelect(s.sku)}
                  className="cursor-pointer"
                >
                  <div>
                    <p className="text-sg-xs font-semibold text-sg-text-primary">
                      {s.sku}
                    </p>
                    <p className="text-sg-xs truncate text-sg-text-tertiary">
                      {s.productName}
                    </p>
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

// -- Date Picker ----------------------------------------------------------

interface DatePickerProps {
  value: string; // ISO YYYY-MM-DD
  onChange: (date: string) => void;
  disabled?: boolean;
}

function DatePicker({ value, onChange, disabled }: DatePickerProps) {
  const [open, setOpen] = useState(false);

  const selectedDate = value ? new Date(value + "T00:00:00") : undefined;
  const displayText = selectedDate
    ? format(selectedDate, "dd/MM/yyyy", { locale: ptBR })
    : "Selecionar data";

  function handleSelect(date: Date | undefined) {
    if (date) {
      onChange(format(date, "yyyy-MM-dd"));
      setOpen(false);
    }
  }

  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          disabled={disabled}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-4 py-2 min-h-[44px] text-sg-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed hover:bg-sg-hover-bg border-sg-border bg-sg-surface-alt",
            selectedDate ? "text-sg-text-primary" : "text-sg-text-tertiary"
          )}
        >
          <CalendarIcon className="h-3.5 w-3.5 opacity-60" />
          {displayText}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 w-auto bg-sg-surface border border-sg-border"
        align="start"
      >
        <Calendar
          mode="single"
          selected={selectedDate}
          onSelect={handleSelect}
          locale={ptBR}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}

// -- Order Detail / Edit View ---------------------------------------------

interface OrderDetailViewProps {
  order: PurchaseOrder | null; // null = new order
  allSkus: { sku: string; productName: string }[];
  onBack: () => void;
  onNewOrderCreated: (newOrderId: string) => void;
}

function OrderDetailView({
  order,
  allSkus,
  onBack,
  onNewOrderCreated,
}: OrderDetailViewProps) {
  const isNew = order === null;
  // "aguardando_custo" is editable so the user can fill in the nationalization
  // costs (and tweak received quantities) before locking the order as "entregue".
  const isEditable = isNew || order.status === "pending" || order.status === "aguardando_custo";

  // Form state -- initialise from order or blank
  const [name, setName] = useState(order?.name ?? "");
  const [expectedAt, setExpectedAt] = useState(order?.expected_at ?? "");
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [items, setItems] = useState<FormItem[]>(
    order?.items.map((i) => ({
      sku: i.sku,
      quantity: i.quantity,
      total_cost: i.total_cost,
    })) ?? []
  );
  const [nameError, setNameError] = useState(false);
  const [dateError, setDateError] = useState(false);
  const [itemsError, setItemsError] = useState(false);

  // AlertDialog state
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);

  // Mutations
  const createMutation = useCreatePurchaseOrder();
  const updateMutation = useUpdatePurchaseOrder();
  const confirmMutation = useStartProduction();
  const inTransitMutation = useMarkInTransit();
  const awaitingCostMutation = useMarkAwaitingCost();
  const deliveredMutation = useMarkDelivered();
  const cancelMutation = useCancelPurchaseOrder();
  const duplicateMutation = useDuplicatePurchaseOrder();

  const isMutating =
    createMutation.isPending ||
    updateMutation.isPending ||
    confirmMutation.isPending ||
    inTransitMutation.isPending ||
    awaitingCostMutation.isPending ||
    deliveredMutation.isPending ||
    cancelMutation.isPending ||
    duplicateMutation.isPending;

  // Build SKU lookup map for product name resolution
  const skuMap = useMemo(() => {
    const m = new Map<string, string>();
    allSkus.forEach((s) => m.set(s.sku, s.productName));
    return m;
  }, [allSkus]);

  const usedSkus = useMemo(() => new Set(items.map((i) => i.sku)), [items]);

  const totalCost = useMemo(
    () => items.reduce((sum, i) => sum + i.total_cost, 0),
    [items]
  );

  function handleAddSku(sku: string) {
    setItems((prev) => [...prev, { sku, quantity: 1, total_cost: 0 }]);
    setItemsError(false);
  }

  function handleRemoveItem(sku: string) {
    setItems((prev) => prev.filter((i) => i.sku !== sku));
  }

  function handleQuantityChange(sku: string, value: string) {
    const qty = parseFloat(value);
    if (!isNaN(qty) && qty >= 0) {
      setItems((prev) =>
        prev.map((i) => (i.sku === sku ? { ...i, quantity: qty } : i))
      );
    }
  }

  function handleCostChange(sku: string, value: string) {
    const cost = parseFloat(value.replace(",", "."));
    if (!isNaN(cost) && cost >= 0) {
      setItems((prev) =>
        prev.map((i) => (i.sku === sku ? { ...i, total_cost: cost } : i))
      );
    }
  }

  function validate(): boolean {
    let valid = true;
    if (!name.trim()) {
      setNameError(true);
      valid = false;
    }
    if (!expectedAt) {
      setDateError(true);
      valid = false;
    }
    if (items.length === 0) {
      setItemsError(true);
      valid = false;
    }
    if (!valid) {
      toast.error("Preencha todos os campos obrigatorios");
    }
    return valid;
  }

  async function handleSave() {
    if (!validate()) return;

    const payload = {
      name: name.trim(),
      expected_at: expectedAt,
      notes: notes.trim() || null,
      items,
    };

    try {
      if (isNew) {
        const result = await createMutation.mutateAsync(payload);
        toast.success("Pedido criado");
        onNewOrderCreated(result.id);
      } else {
        await updateMutation.mutateAsync({
          orderId: order.id,
          ...payload,
        });
        toast.success("Pedido atualizado");
      }
    } catch {
      toast.error("Erro ao salvar pedido. Tente novamente.");
    }
  }

  async function handleConfirmOrder() {
    if (!order) return;
    try {
      await confirmMutation.mutateAsync(order.id);
      toast.success("Pedido movido para produção");
      setConfirmDialogOpen(false);
    } catch {
      toast.error("Erro ao iniciar produção. Tente novamente.");
    }
  }

  async function handleMarkInTransitOrder() {
    if (!order) return;
    try {
      await inTransitMutation.mutateAsync(order.id);
      toast.success("Pedido marcado em trânsito");
    } catch {
      toast.error("Erro ao marcar pedido em trânsito. Tente novamente.");
    }
  }

  async function handleMarkAwaitingCostOrder() {
    if (!order) return;
    try {
      await awaitingCostMutation.mutateAsync(order.id);
      toast.success("Mercadoria recebida -- aguardando custo de nacionalização");
    } catch {
      toast.error("Erro ao registrar chegada da mercadoria. Tente novamente.");
    }
  }

  async function handleMarkDeliveredOrder() {
    if (!order) return;
    // Guard: if the user is jumping from em_transito straight to entregue (old
    // flow), nudge them toward the new flow by warning once.
    if (order.status === "em_transito") {
      const ok = window.confirm(
        "Este pedido ainda nao passou por 'Aguardando Custo'. Tem certeza que quer marcar como entregue diretamente? Os custos ja estao lancados corretamente?",
      );
      if (!ok) return;
    }
    try {
      await deliveredMutation.mutateAsync(order.id);
      toast.success("Pedido finalizado -- custos liberados para CMV");
    } catch {
      toast.error("Erro ao marcar pedido como entregue. Tente novamente.");
    }
  }

  async function handleCancelOrder() {
    if (!order) return;
    try {
      await cancelMutation.mutateAsync(order.id);
      toast.success("Pedido cancelado");
      setCancelDialogOpen(false);
    } catch {
      toast.error("Erro ao cancelar pedido. Tente novamente.");
    }
  }

  async function handleDuplicate() {
    if (!order) return;
    try {
      const newOrder = await duplicateMutation.mutateAsync({
        sourceOrder: order,
        newName: `${order.name} (copia)`,
        newExpectedAt: order.expected_at,
      });
      onNewOrderCreated(newOrder.id);
    } catch {
      toast.error("Erro ao duplicar pedido. Tente novamente.");
    }
  }

  return (
    <>
      <div className="flex flex-col h-full">
        {/* Fixed header */}
        <div className="flex-shrink-0 border-b border-sg-border px-5 pt-4 pb-3 space-y-3">
          {/* Back + title row */}
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className="flex items-center justify-center rounded-lg h-7 w-7 transition-colors hover:bg-white/[0.06] text-sg-text-secondary"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex-1 min-w-0">
              {isEditable ? (
                <input
                  type="text"
                  placeholder="Nome do pedido *"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (e.target.value.trim()) setNameError(false);
                  }}
                  className={cn(
                    "w-full rounded-lg border px-3 py-2.5 min-h-[44px] text-sg-sm font-semibold outline-none bg-sg-surface-alt text-sg-text-primary",
                    nameError ? "border-sg-danger" : "border-sg-border"
                  )}
                />
              ) : (
                <p className="text-sg-sm font-semibold truncate text-sg-text-primary">
                  {order?.name}
                </p>
              )}
            </div>
            {order && <StatusBadge status={order.status} />}
          </div>

          {/* Date + status row */}
          <div className="flex items-center gap-3">
            <span className="text-sg-xs flex-shrink-0 text-sg-text-secondary">
              Previsao de entrega:
            </span>
            <DatePicker
              value={expectedAt}
              onChange={(d) => {
                setExpectedAt(d);
                setDateError(false);
              }}
              disabled={!isEditable}
            />
            {dateError && (
              <span className="text-sg-xs text-sg-danger">
                Obrigatorio
              </span>
            )}
          </div>

          {/* Notes */}
          {isEditable ? (
            <textarea
              placeholder="Observacoes (opcional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="w-full rounded-lg border px-3 py-2.5 min-h-[44px] text-sg-xs outline-none resize-none bg-sg-surface-alt border-sg-border text-sg-text-primary placeholder:text-sg-text-tertiary"
            />
          ) : order?.notes ? (
            <p className="text-sg-xs rounded-lg border px-3 py-1.5 border-sg-border-subtle text-sg-text-primary opacity-70">
              {order.notes}
            </p>
          ) : null}
        </div>

        {/* Scrollable items table */}
        <div className="flex-1 overflow-y-auto">
          {/* Table header */}
          <div
            className="sticky top-0 grid grid-cols-[1fr_2fr_80px_100px_90px_36px] text-sg-xs font-semibold px-5 py-2 border-b bg-sg-surface-header border-sg-border-subtle text-sg-text-tertiary"
          >
            <span>SKU</span>
            <span>Produto</span>
            <span className="text-right">Qtd</span>
            <span className="text-right">Custo Total</span>
            <span className="text-right">Custo Unit.</span>
            <span />
          </div>

          {/* Item rows */}
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 gap-2 text-sg-text-tertiary">
              <Package className="h-8 w-8 opacity-25" />
              <p className="text-sg-xs">
                {itemsError
                  ? "Adicione pelo menos um item"
                  : "Nenhum item adicionado"}
              </p>
              {itemsError && (
                <p className="text-sg-xs text-sg-danger">
                  Obrigatorio
                </p>
              )}
            </div>
          ) : (
            items.map((item, idx) => {
              const productName = skuMap.get(item.sku) ?? "\u2014";
              const unitCost =
                item.quantity > 0 ? item.total_cost / item.quantity : 0;
              const isEven = idx % 2 === 0;

              return (
                <div
                  key={item.sku}
                  className={cn(
                    "grid grid-cols-[1fr_2fr_80px_100px_90px_36px] items-center px-5 py-2",
                    isEven ? "bg-sg-surface-alt" : "bg-sg-bg"
                  )}
                >
                  <span className="text-sg-xs font-semibold truncate text-sg-text-primary">
                    {item.sku}
                  </span>
                  <span className="text-sg-xs truncate pr-2 text-sg-text-secondary">
                    {productName}
                  </span>

                  {/* Quantity */}
                  {isEditable ? (
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={item.quantity}
                      onChange={(e) => handleQuantityChange(item.sku, e.target.value)}
                      className="w-full rounded border text-right px-2 py-1 text-sg-xs outline-none tabular-nums bg-sg-surface-alt border-sg-border text-sg-text-primary"
                    />
                  ) : (
                    <span className="text-sg-xs text-right tabular-nums text-sg-text-primary">
                      {item.quantity}
                    </span>
                  )}

                  {/* Total Cost */}
                  {isEditable ? (
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.total_cost}
                      onChange={(e) => handleCostChange(item.sku, e.target.value)}
                      className="w-full rounded border text-right px-2 py-1 text-sg-xs outline-none tabular-nums bg-sg-surface-alt border-sg-border text-sg-text-primary"
                    />
                  ) : (
                    <span className="text-sg-xs text-right tabular-nums text-sg-text-primary">
                      {formatCurrency(item.total_cost)}
                    </span>
                  )}

                  {/* Unit Cost (read-only display) */}
                  <span className="text-sg-xs text-right tabular-nums text-sg-text-tertiary">
                    {formatCurrency(unitCost)}
                  </span>

                  {/* Remove button */}
                  {isEditable ? (
                    <button
                      onClick={() => handleRemoveItem(item.sku)}
                      className="flex items-center justify-center h-6 w-6 rounded transition-colors hover:bg-red-500/20 text-sg-text-tertiary"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })
          )}

          {/* Add item button (only when editable) */}
          {isEditable && (
            <div className="px-5 py-3">
              <SkuAutocomplete
                allSkus={allSkus}
                usedSkus={usedSkus}
                onSelect={handleAddSku}
              />
            </div>
          )}
        </div>

        {/* Fixed footer */}
        <div className="flex-shrink-0 border-t border-sg-border px-5 py-4 bg-sg-surface">
          {/* Total */}
          <div className="flex items-center justify-between mb-3">
            <span className="text-sg-xs font-medium text-sg-text-secondary">
              Total do pedido
            </span>
            <span className="text-sg-base font-semibold tabular-nums text-sg-text-primary">
              {formatCurrency(totalCost)}
            </span>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2">
            {/* NEW or PENDING -- Save */}
            {isEditable && (
              <button
                onClick={handleSave}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50 bg-sg-success-bg text-sg-success"
              >
                {isMutating ? "Salvando..." : "Salvar"}
              </button>
            )}

            {/* PENDING (existing) -- Confirm + Cancel */}
            {order && order.status === "pending" && (
              <>
                <button
                  onClick={() => setConfirmDialogOpen(true)}
                  disabled={isMutating}
                  className="flex-1 rounded-lg py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50 bg-sg-success-bg text-sg-success"
                >
                  Confirmar Produção
                </button>
                <button
                  onClick={() => setCancelDialogOpen(true)}
                  disabled={isMutating}
                  className="flex-1 rounded-lg py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50 bg-sg-danger-bg text-sg-danger"
                >
                  Cancelar Pedido
                </button>
              </>
            )}

            {/* CONFIRMED -- Duplicate */}
            {order && order.status === "em_producao" && (
              <>
                <button
                  onClick={handleMarkInTransitOrder}
                  disabled={isMutating}
                  className="flex-1 rounded-lg py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50 bg-sg-info-bg text-sg-info"
                >
                  Marcar Trânsito
                </button>
                <button
                  onClick={() => setCancelDialogOpen(true)}
                  disabled={isMutating}
                  className="flex-1 rounded-lg py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50 bg-sg-danger-bg text-sg-danger"
                >
                  Cancelar Pedido
                </button>
              </>
            )}

            {order && order.status === "em_transito" && (
              <button
                onClick={handleMarkAwaitingCostOrder}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50 bg-[rgba(251,146,60,0.15)] text-[#FB923C]"
              >
                Mercadoria Chegou
              </button>
            )}

            {order && order.status === "aguardando_custo" && (
              <button
                onClick={handleMarkDeliveredOrder}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50 bg-sg-success-bg text-sg-success"
                title="Confirma os custos de nacionalizacao e libera o pedido para o calculo de CMV"
              >
                Finalizar (lançar CMV)
              </button>
            )}

            {order && order.status === "entregue" && (
              <button
                onClick={handleDuplicate}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 min-h-[44px] text-sg-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-50 bg-sg-warning-bg text-sg-warning"
              >
                {isMutating ? "Duplicando..." : "Duplicar Pedido"}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Confirm Receipt AlertDialog */}
      <AlertDialog open={confirmDialogOpen} onOpenChange={setConfirmDialogOpen}>
        <AlertDialogContent className="bg-sg-surface border-sg-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sg-text-primary">
              Confirmar produção de {items.length} item
              {items.length !== 1 ? "s" : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sg-text-secondary">
              {order?.name} &mdash; {formatCurrency(totalCost)}
              <br />
              Esta acao nao pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-sg-border text-sg-text-secondary">
              Voltar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmOrder}
              disabled={confirmMutation.isPending}
              className="bg-sg-success-bg text-sg-success"
            >
              {confirmMutation.isPending ? "Confirmando..." : "Confirmar Produção"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Cancel Order AlertDialog */}
      <AlertDialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <AlertDialogContent className="bg-sg-surface border-sg-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sg-text-primary">
              Cancelar pedido &apos;{order?.name}&apos;?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sg-text-secondary">
              Esta acao nao pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-sg-border text-sg-text-secondary">
              Voltar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleCancelOrder}
              disabled={cancelMutation.isPending}
              className="bg-sg-danger-bg text-sg-danger"
            >
              {cancelMutation.isPending ? "Cancelando..." : "Cancelar Pedido"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// -- Main Drawer ----------------------------------------------------------

export default function PurchaseOrderDrawer({
  open,
  onOpenChange,
  orders,
  allSkus,
}: PurchaseOrderDrawerProps) {
  const [view, setView] = useState<DrawerView>({ type: "list" });

  // Reset to list view every time drawer opens
  useEffect(() => {
    if (open) {
      setView({ type: "list" });
    }
  }, [open]);

  // Resolve the current order from the orders array
  const currentOrder = useMemo(() => {
    if (view.type === "detail") {
      return orders.find((o) => o.id === view.orderId) ?? null;
    }
    return null;
  }, [view, orders]);

  function handleSelectOrder(orderId: string) {
    setView({ type: "detail", orderId });
  }

  function handleNewOrder() {
    setView({ type: "new" });
  }

  function handleBack() {
    setView({ type: "list" });
  }

  function handleNewOrderCreated(newOrderId: string) {
    setView({ type: "detail", orderId: newOrderId });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-[700px] sm:max-w-[700px] p-0 flex flex-col bg-sg-surface border-l border-sg-border"
      >
        {view.type === "list" ? (
          <OrderListView
            orders={orders}
            onNewOrder={handleNewOrder}
            onSelectOrder={handleSelectOrder}
          />
        ) : (
          <OrderDetailView
            order={view.type === "new" ? null : (currentOrder ?? null)}
            allSkus={allSkus}
            onBack={handleBack}
            onNewOrderCreated={handleNewOrderCreated}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
