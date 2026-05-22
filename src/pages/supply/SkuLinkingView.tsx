import { useState, useMemo, useEffect } from "react";
import { ChevronDown, ChevronRight, ChevronLeft, Plus, Trash2, Link, Unlink, Search, PowerOff, RefreshCw, Sparkles, X, Package, Edit3, Tag, Check } from "lucide-react";
import { toast } from "sonner";
import {
  Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useSkuHierarchy,
  useSetAsParent,
  useAssignToParent,
  useRemoveChild,
  useDeleteParent,
} from "@/hooks/useSkuHierarchy";
import { useStock } from "@/hooks/useStock";
import { useUnifiedSales } from "@/hooks/useUnifiedSales";
import { format, subDays } from "date-fns";
import { useSkuStatus, useUpsertSkuStatus } from "@/hooks/useSkuStatus";
import { useSkuKits, useCreateKit, useUpdateKit, useDeleteKit } from "@/hooks/useSkuKits";
import { useSkuCategories, useUpsertSkuCategory, useDeleteSkuCategory, SUBCATEGORIA_TO_CATEGORIA, ALL_SUBCATEGORIAS } from "@/hooks/useSkuCategories";
import { useSkuCost } from "@/hooks/useSkuCost";
import { usePurchaseOrders } from "@/hooks/usePurchaseOrders";
import { formatCurrency } from "@/lib/sg-utils";
import type { SkuKit } from "@/lib/sg-types";
import { InactivateSkuModal } from "@/components/InactivateSkuModal";

// ── ChildPopover (assign ungrouped SKU as child) ───────────────

function AssignChildPopover({
  parentSku,
  parentName,
  availableSkus,
  onAssign,
  disabled,
}: {
  parentSku: string;
  parentName: string;
  availableSkus: { sku: string; productName: string }[];
  onAssign: (parentSku: string, parentName: string, childSku: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          disabled={disabled}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-sg-warning-bg text-sg-warning hover:brightness-110 disabled:opacity-50"
        >
          <Plus className="h-3 w-3" />
          Adicionar Filho
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 w-[300px] bg-sg-surface border-sg-border"
        align="start"
      >
        <Command filter={(v, s) => (v.toLowerCase().includes(s.toLowerCase()) ? 1 : 0)}>
          <CommandInput
            placeholder="Buscar SKU..."
            className="text-xs text-sg-text-primary"
          />
          <CommandList className="max-h-[200px]">
            <CommandEmpty
              className="py-4 text-center text-xs text-sg-text-tertiary"
            >
              Nenhum SKU disponível
            </CommandEmpty>
            <CommandGroup>
              {availableSkus.map((s) => (
                <CommandItem
                  key={s.sku}
                  value={s.sku}
                  onSelect={() => {
                    onAssign(parentSku, parentName, s.sku);
                    setOpen(false);
                  }}
                  className="cursor-pointer"
                >
                  <div>
                    <p className="text-xs font-semibold text-sg-text-primary">{s.sku}</p>
                    <p className="text-[10px] truncate text-sg-text-tertiary">{s.productName}</p>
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

// ── KitComponentPopover ───────────────────────────────────────

function KitComponentPopover({
  availableSkus,
  usedSkus,
  onSelect,
  disabled,
}: {
  availableSkus: { sku: string; productName: string }[];
  usedSkus: Set<string>;
  onSelect: (sku: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const filtered = useMemo(() => availableSkus.filter((s) => !usedSkus.has(s.sku)), [availableSkus, usedSkus]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          disabled={disabled}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-[#C084FC]/[0.15] text-[#C084FC] hover:brightness-110 disabled:opacity-50"
        >
          <Plus className="h-3 w-3" />
          Adicionar SKU
        </button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-[300px] bg-sg-surface border-sg-border" align="start">
        <Command filter={(v, s) => (v.toLowerCase().includes(s.toLowerCase()) ? 1 : 0)}>
          <CommandInput placeholder="Buscar SKU pai..." className="text-xs text-sg-text-primary" />
          <CommandList className="max-h-[200px]">
            <CommandEmpty className="py-4 text-center text-xs text-sg-text-tertiary">
              Nenhum SKU disponivel
            </CommandEmpty>
            <CommandGroup>
              {filtered.map((s) => (
                <CommandItem
                  key={s.sku}
                  value={`${s.sku} ${s.productName}`}
                  onSelect={() => { onSelect(s.sku); setOpen(false); }}
                  className="cursor-pointer"
                >
                  <div>
                    <p className="text-xs font-semibold text-sg-text-primary">{s.sku}</p>
                    <p className="text-[10px] truncate text-sg-text-tertiary">{s.productName}</p>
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

// ── KitFormDialog ────────────────────────────────────────────

interface KitFormState {
  kitSku: string;
  kitName: string;
  components: { parent_sku: string; quantity: number }[];
}

function KitFormPanel({
  kit,
  allParentSkus,
  costMap,
  kitSkuOptions,
  onSave,
  onCancel,
  isSaving,
}: {
  kit: SkuKit | null;
  allParentSkus: { sku: string; productName: string }[];
  costMap: Map<string, { weightedAvgCost: number }>;
  kitSkuOptions: { sku: string; productName: string }[];
  onSave: (form: KitFormState) => void;
  onCancel: () => void;
  isSaving: boolean;
}) {
  const [form, setForm] = useState<KitFormState>(() => ({
    kitSku: kit?.kit_sku ?? "",
    kitName: kit?.kit_name ?? "",
    components: kit?.components.map((c) => ({ parent_sku: c.parent_sku, quantity: c.quantity })) ?? [],
  }));

  const [kitSkuPopoverOpen, setKitSkuPopoverOpen] = useState(false);

  const usedSkus = useMemo(() => new Set(form.components.map((c) => c.parent_sku)), [form.components]);
  const skuNameMap = useMemo(() => new Map(allParentSkus.map((s) => [s.sku, s.productName])), [allParentSkus]);

  const totalCost = useMemo(() => {
    return form.components.reduce((sum, c) => {
      const cost = costMap.get(c.parent_sku);
      return sum + (cost ? cost.weightedAvgCost * c.quantity : 0);
    }, 0);
  }, [form.components, costMap]);

  function handleSubmit() {
    if (!form.kitSku.trim() || form.components.length < 2) {
      return;
    }
    onSave(form);
  }

  const isEditing = !!kit;

  return (
    <div className="rounded-xl border overflow-hidden border-[#C084FC]/40 bg-[#C084FC]/[0.03]">
      <div className="px-4 py-3 border-b border-[#C084FC]/[0.15] flex items-center justify-between">
        <span className="text-sm font-semibold text-sg-text-primary">
          {kit ? "Editar Kit" : "Novo Kit"}
        </span>
        <button onClick={onCancel} className="text-sg-text-tertiary hover:text-sg-text-primary">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="p-4 space-y-3">
        <div>
          <label className="text-sg-xs text-sg-text-tertiary mb-1 block">SKU do Kit *</label>
          {isEditing ? (
            <div className="rounded-lg border px-3 py-1.5 text-xs bg-sg-surface-alt border-sg-border text-sg-text-primary opacity-60">
              <span className="font-semibold">{form.kitSku}</span>
              <span className="ml-2 text-sg-text-tertiary">{form.kitName}</span>
            </div>
          ) : (
            <Popover open={kitSkuPopoverOpen} onOpenChange={setKitSkuPopoverOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none bg-sg-surface-alt border-sg-border text-left flex items-center justify-between"
                  style={{ color: form.kitSku ? undefined : "var(--sg-text-tertiary)" }}
                >
                  {form.kitSku ? (
                    <span className="text-sg-text-primary">
                      <span className="font-semibold">{form.kitSku}</span>
                      <span className="ml-2 text-sg-text-tertiary">{form.kitName}</span>
                    </span>
                  ) : (
                    <span>Selecionar SKU KIT...</span>
                  )}
                  <ChevronDown className="h-3 w-3 text-sg-text-tertiary shrink-0" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="p-0 w-[500px] bg-sg-surface border-sg-border" align="start">
                <Command filter={(v, s) => (v.toLowerCase().includes(s.toLowerCase()) ? 1 : 0)}>
                  <CommandInput placeholder="Filtrar SKUs KIT..." className="text-xs text-sg-text-primary" />
                  <CommandList className="max-h-[250px]">
                    <CommandEmpty className="py-4 text-center text-xs text-sg-text-tertiary">
                      Nenhum SKU KIT disponível
                    </CommandEmpty>
                    <CommandGroup>
                      {kitSkuOptions.map((s) => (
                        <CommandItem
                          key={s.sku}
                          value={`${s.sku} ${s.productName}`}
                          onSelect={() => {
                            setForm((p) => ({ ...p, kitSku: s.sku, kitName: s.productName }));
                            setKitSkuPopoverOpen(false);
                          }}
                          className="cursor-pointer"
                        >
                          <div>
                            <p className="text-xs font-semibold text-sg-text-primary">{s.sku}</p>
                            <p className="text-[10px] truncate text-sg-text-tertiary">{s.productName}</p>
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          )}
        </div>

        {/* Components list */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-sg-xs text-sg-text-tertiary">Componentes (min. 2 SKUs pais)</label>
            <KitComponentPopover
              availableSkus={allParentSkus}
              usedSkus={usedSkus}
              onSelect={(sku) => setForm((p) => ({ ...p, components: [...p.components, { parent_sku: sku, quantity: 1 }] }))}
              disabled={isSaving}
            />
          </div>

          {form.components.length === 0 ? (
            <div className="rounded-lg border border-dashed py-4 text-center text-sg-xs border-sg-border text-sg-text-tertiary">
              Adicione pelo menos 2 SKUs pais
            </div>
          ) : (
            <div className="rounded-lg border overflow-hidden border-sg-border divide-y divide-sg-border-subtle">
              {form.components.map((comp, idx) => {
                const cost = costMap.get(comp.parent_sku);
                const unitCost = cost?.weightedAvgCost ?? 0;
                return (
                  <div key={comp.parent_sku} className={`flex items-center gap-3 px-3 py-2 ${idx % 2 === 0 ? "bg-sg-surface-alt" : "bg-sg-bg"}`}>
                    <div className="flex-1 min-w-0">
                      <span className="text-xs font-semibold text-sg-text-primary">{comp.parent_sku}</span>
                      <span className="text-sg-xs ml-2 text-sg-text-tertiary">{skuNameMap.get(comp.parent_sku) ?? ""}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sg-xs text-sg-text-tertiary">{formatCurrency(unitCost)}/un</span>
                      <span className="text-sg-xs text-sg-text-tertiary">&times;</span>
                      <input
                        type="number"
                        min="1"
                        value={comp.quantity}
                        onChange={(e) => {
                          const q = parseInt(e.target.value);
                          if (!isNaN(q) && q >= 1) {
                            setForm((p) => ({
                              ...p,
                              components: p.components.map((c) =>
                                c.parent_sku === comp.parent_sku ? { ...c, quantity: q } : c
                              ),
                            }));
                          }
                        }}
                        className="w-14 rounded border text-center px-1 py-0.5 text-xs outline-none bg-sg-surface-alt border-sg-border text-sg-text-primary"
                      />
                      <span className="text-sg-xs font-medium text-sg-text-secondary w-16 text-right">
                        {formatCurrency(unitCost * comp.quantity)}
                      </span>
                      <button
                        onClick={() => setForm((p) => ({ ...p, components: p.components.filter((c) => c.parent_sku !== comp.parent_sku) }))}
                        className="flex items-center justify-center h-6 w-6 rounded hover:bg-red-500/20 text-sg-text-tertiary"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Total + Actions */}
        <div className="flex items-center justify-between pt-2 border-t border-sg-border-subtle">
          <div>
            <span className="text-sg-xs text-sg-text-tertiary">Custo total do kit: </span>
            <span className="text-xs font-semibold text-sg-text-primary">{formatCurrency(totalCost)}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onCancel}
              className="rounded-lg px-3 py-1.5 text-sg-xs font-medium bg-sg-surface-alt text-sg-text-secondary hover:brightness-110"
            >
              Cancelar
            </button>
            <button
              onClick={handleSubmit}
              disabled={isSaving || form.components.length < 2 || !form.kitSku.trim()}
              className="rounded-lg px-3 py-1.5 text-sg-xs font-medium bg-[#C084FC]/[0.15] text-[#C084FC] hover:brightness-110 disabled:opacity-50"
            >
              {isSaving ? "Salvando..." : "Salvar Kit"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Constants ──────────────────────────────────────────────────
const GROUPS_PAGE_SIZE = 10;
const INDIVIDUALS_PAGE_SIZE = 100;

// ── Pagination controls ────────────────────────────────────────
function PaginationBar({
  page,
  totalPages,
  totalItems,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  onPageChange: (p: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <div
      className="flex items-center justify-between rounded-lg px-4 py-2 mt-2 bg-sg-surface"
    >
      <span className="text-sg-xs text-sg-text-tertiary">
        {totalItems} ite{totalItems !== 1 ? "ns" : "m"}
      </span>
      <div className="flex items-center gap-3">
        <button
          onClick={() => onPageChange(page - 1)}
          disabled={page === 0}
          className="flex items-center justify-center h-6 w-6 rounded transition-colors hover:bg-sg-hover-bg disabled:opacity-30 text-sg-text-secondary"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-sg-xs font-medium text-sg-text-secondary">
          Página {page + 1} de {totalPages}
        </span>
        <button
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages - 1}
          className="flex items-center justify-center h-6 w-6 rounded transition-colors hover:bg-sg-hover-bg disabled:opacity-30 text-sg-text-secondary"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <span className="text-sg-xs w-16" />
    </div>
  );
}

// ── Main SkuLinkingView ────────────────────────────────────────

export default function SkuLinkingView() {
  const hierarchyQuery = useSkuHierarchy();
  const skuStatus = useSkuStatus();
  const stockQuery = useStock({ skuStatusMap: skuStatus.data });
  const kitsQuery = useSkuKits();
  const createKitMutation = useCreateKit();
  const updateKitMutation = useUpdateKit();
  const deleteKitMutation = useDeleteKit();
  const { data: purchaseOrders = [] } = usePurchaseOrders();
  const costMap = useSkuCost(purchaseOrders);
  const setAsParentMutation = useSetAsParent();
  const assignToParentMutation = useAssignToParent();
  const removeChildMutation = useRemoveChild();
  const deleteParentMutation = useDeleteParent();
  const upsertStatus = useUpsertSkuStatus();

  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [inactivateModal, setInactivateModal] = useState<{ sku: string; productName: string } | null>(null);
  const [inactivateGroupModal, setInactivateGroupModal] = useState<{ parentSku: string; parentName: string; children: string[] } | null>(null);
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Set<string>>(new Set());
  const [isApplyingAll, setIsApplyingAll] = useState(false);
  const [suggestionsSearch, setSuggestionsSearch] = useState("");
  const [linkingTab, setLinkingTab] = useState<"parents" | "kits" | "categories">("parents");
  const categoriesQuery = useSkuCategories();
  const upsertCategory = useUpsertSkuCategory();
  const deleteCategory = useDeleteSkuCategory();

  const [kitFormOpen, setKitFormOpen] = useState(false);
  const [editingKit, setEditingKit] = useState<SkuKit | null>(null);
  const [kitSearch, setKitSearch] = useState("");
  const [expandedKits, setExpandedKits] = useState<Set<string>>(new Set());
  const [kitPage, setKitPage] = useState(1);
  const KITS_PER_PAGE = 10;
  const [groupsSearch, setGroupsSearch] = useState("");
  const [catSearch, setCatSearch] = useState("");
  const [catFilterCategoria, setCatFilterCategoria] = useState<string>("all");
  const [catFilterStatus, setCatFilterStatus] = useState<"all" | "categorized" | "uncategorized">("all");
  // Hide SKUs without sales in the last 90 days from the categorization view by
  // default — they're effectively dormant and clutter the list. Toggle exposes them.
  const [catShowInactive, setCatShowInactive] = useState(false);
  const [catPage, setCatPage] = useState(0);
  const [editingCatSku, setEditingCatSku] = useState<string | null>(null);
  const [editingSubcategoria, setEditingSubcategoria] = useState<string>("");
  const [groupsPage, setGroupsPage] = useState(0);
  const [individualsPage, setIndividualsPage] = useState(0);

  const isLoading = hierarchyQuery.isLoading || stockQuery.isLoading || skuStatus.isLoading || kitsQuery.isLoading || categoriesQuery.isLoading;
  const isMutating =
    setAsParentMutation.isPending ||
    assignToParentMutation.isPending ||
    removeChildMutation.isPending ||
    deleteParentMutation.isPending ||
    upsertStatus.isPending ||
    createKitMutation.isPending ||
    updateKitMutation.isPending ||
    deleteKitMutation.isPending;

  // Helper: determine if a SKU is active (absent from map = active by convention)
  function isSkuActive(sku: string) {
    const entry = skuStatus.data?.get(sku);
    return !entry || entry.is_active;
  }

  // SKUs not in any group (not parent, not child, not a kit) — includes both active and inactive
  const ungroupedSkus = useMemo(() => {
    const childToParentMap = hierarchyQuery.data?.childToParentMap ?? new Map();
    const parentSkus = new Set((hierarchyQuery.data?.parents ?? []).map((p) => p.parentSku));
    const kitSkus = new Set((kitsQuery.data ?? []).map((k) => k.kit_sku));
    return stockQuery.rows
      .filter((r) => !childToParentMap.has(r.sku) && !parentSkus.has(r.sku) && !kitSkus.has(r.sku))
      .map((r) => ({
        sku: r.sku,
        productName: r.productName,
        isActive: isSkuActive(r.sku),
      }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockQuery.rows, hierarchyQuery.data, skuStatus.data, kitsQuery.data]);

  // Active-only list used in AssignChildPopover (never offer inactive SKUs as children)
  const activeUngroupedSkus = useMemo(
    () => ungroupedSkus.filter((s) => s.isActive),
    [ungroupedSkus]
  );

  // M4 — Auto-detect -P\d+ variants and suggest parent-child groupings
  type AutoLinkGroup = { baseSku: string; baseProductName: string; variants: string[] };
  const autoLinkSuggestions = useMemo((): AutoLinkGroup[] => {
    // Do not compute suggestions if hierarchy data is not yet available — returning
    // early here prevents grouped/parent SKUs from leaking into recommendations
    // when hierarchyQuery.data is undefined (e.g. initial load, refetch, or error).
    if (!hierarchyQuery.data) return [];

    const childToParentMap = hierarchyQuery.data.childToParentMap;
    const parentSkus = new Set(hierarchyQuery.data.parents.map((p) => p.parentSku));
    const allSkuMap = new Map(stockQuery.rows.map((r) => [r.sku, r]));

    const groupMap = new Map<string, AutoLinkGroup>();

    for (const row of stockQuery.rows) {
      // Skip inactive SKUs (use pre-computed isActive from useStock for consistency)
      if (!row.isActive) continue;
      // Skip SKUs already assigned as children in an existing group
      if (childToParentMap.has(row.sku)) continue;
      // Skip SKUs already defined as group parents
      if (parentSkus.has(row.sku)) continue;

      // Match -P\d+ variants (e.g. CRS-P14) or marketplace suffixes (e.g. CG40-SHOPEE)
      const match = row.sku.match(/^(.+)-(?:P\d+|SHOPEE|MLSAINT|SHEIN|ZTN)$/i);
      if (!match) continue;

      const baseSku = match[1];
      // Skip if the proposed parent is already a child of another group
      if (childToParentMap.has(baseSku)) continue;
      // Skip if the user dismissed this suggestion
      if (dismissedSuggestions.has(baseSku)) continue;

      const baseRow = allSkuMap.get(baseSku);
      // Skip if the proposed parent SKU exists in stock but is inactive
      if (baseRow && !baseRow.isActive) continue;

      const existing = groupMap.get(baseSku) ?? {
        baseSku,
        baseProductName: baseRow?.productName ?? baseSku,
        variants: [],
      };
      existing.variants.push(row.sku);
      groupMap.set(baseSku, existing);
    }

    return Array.from(groupMap.values()).sort((a, b) => b.variants.length - a.variants.length);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockQuery.rows, hierarchyQuery.data, skuStatus.data, dismissedSuggestions]);

  async function handleApplyAllSuggestions() {
    if (autoLinkSuggestions.length === 0) return;
    setIsApplyingAll(true);
    const currentParents = new Set(hierarchyQuery.data?.parents.map((p) => p.parentSku) ?? []);
    let applied = 0;
    for (const group of autoLinkSuggestions) {
      try {
        // Only create parent if it doesn't already exist as a group
        if (!currentParents.has(group.baseSku)) {
          await setAsParentMutation.mutateAsync({ sku: group.baseSku, productName: group.baseProductName });
        }
        await assignToParentMutation.mutateAsync({
          parentSku: group.baseSku,
          parentName: group.baseProductName,
          childSkus: group.variants,
        });
        applied++;
      } catch {
        // continue with next group
      }
    }
    toast.success(`${applied} grupo${applied !== 1 ? "s" : ""} vinculado${applied !== 1 ? "s" : ""} automaticamente`);
    setIsApplyingAll(false);
  }

  async function handleApplySuggestion(group: AutoLinkGroup) {
    const currentParents = new Set(hierarchyQuery.data?.parents.map((p) => p.parentSku) ?? []);
    try {
      // Only create parent if it doesn't already exist as a group
      if (!currentParents.has(group.baseSku)) {
        await setAsParentMutation.mutateAsync({ sku: group.baseSku, productName: group.baseProductName });
      }
      await assignToParentMutation.mutateAsync({
        parentSku: group.baseSku,
        parentName: group.baseProductName,
        childSkus: group.variants,
      });
      toast.success(`Grupo ${group.baseSku} vinculado`);
    } catch {
      toast.error(`Erro ao vincular grupo ${group.baseSku}`);
    }
  }

  const filteredUngrouped = useMemo(() => {
    const base = showInactive ? ungroupedSkus : ungroupedSkus.filter((s) => s.isActive);
    if (!search.trim()) return base;
    const q = search.toLowerCase();
    return base.filter(
      (s) => s.sku.toLowerCase().includes(q) || s.productName.toLowerCase().includes(q)
    );
  }, [ungroupedSkus, search, showInactive]);

  // Filtered auto-link suggestions (by search)
  const filteredSuggestions = useMemo(() => {
    if (!suggestionsSearch.trim()) return autoLinkSuggestions;
    const q = suggestionsSearch.toLowerCase();
    return autoLinkSuggestions.filter(
      (g) => g.baseSku.toLowerCase().includes(q) || g.variants.some((v) => v.toLowerCase().includes(q))
    );
  }, [autoLinkSuggestions, suggestionsSearch]);

  const parents = hierarchyQuery.data?.parents ?? [];

  // Filtered & paginated groups
  const filteredParents = useMemo(() => {
    if (!groupsSearch.trim()) return parents;
    const q = groupsSearch.toLowerCase();
    return parents.filter(
      (p) => p.parentSku.toLowerCase().includes(q) || p.parentName.toLowerCase().includes(q)
    );
  }, [parents, groupsSearch]);

  const groupsTotalPages = Math.max(1, Math.ceil(filteredParents.length / GROUPS_PAGE_SIZE));
  const paginatedParents = filteredParents.slice(groupsPage * GROUPS_PAGE_SIZE, (groupsPage + 1) * GROUPS_PAGE_SIZE);

  // Paginated ungrouped
  const individualsTotalPages = Math.max(1, Math.ceil(filteredUngrouped.length / INDIVIDUALS_PAGE_SIZE));
  const paginatedUngrouped = filteredUngrouped.slice(individualsPage * INDIVIDUALS_PAGE_SIZE, (individualsPage + 1) * INDIVIDUALS_PAGE_SIZE);

  // Reset pages when data changes
  useEffect(() => { setGroupsPage(0); }, [filteredParents.length]);
  useEffect(() => { setIndividualsPage(0); }, [search, showInactive]);

  function toggleGroup(parentSku: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(parentSku)) next.delete(parentSku);
      else next.add(parentSku);
      return next;
    });
  }

  async function handleSetAsParent(sku: string, productName: string) {
    await setAsParentMutation.mutateAsync({ sku, productName });
    toast.success("SKU definido como pai");
  }

  function handleAssign(parentSku: string, parentName: string, childSku: string) {
    const childInfo = stockQuery.rows.find((r) => r.sku === childSku);
    assignToParentMutation.mutate(
      { parentSku, parentName, childSkus: [childSku] },
      {
        onSuccess: () => {
          toast.success(`${childSku} adicionado ao grupo ${parentName}`);
          setExpandedGroups((p) => new Set([...p, parentSku]));
        },
      }
    );
    void childInfo;
  }

  function handleRemoveChild(childSku: string) {
    removeChildMutation.mutate(childSku, {
      onSuccess: () => toast.success(`${childSku} removido do grupo`),
    });
  }

  function handleDeleteGroup(parentSku: string) {
    deleteParentMutation.mutate(parentSku, {
      onSuccess: () => {
        toast.success("Agrupamento desfeito");
        setExpandedGroups((p) => { const n = new Set(p); n.delete(parentSku); return n; });
      },
    });
  }

  function handleInactivateConfirm(reason: string | null) {
    if (!inactivateModal) return;
    upsertStatus.mutate(
      [
        {
          sku: inactivateModal.sku,
          is_active: false,
          deactivated_at: new Date().toISOString(),
          reason,
          updated_at: new Date().toISOString(),
        },
      ],
      {
        onSuccess: () => {
          toast.success(`SKU ${inactivateModal.sku} inativado`);
          setInactivateModal(null);
        },
      }
    );
  }

  function handleReactivate(sku: string) {
    upsertStatus.mutate(
      [
        {
          sku,
          is_active: true,
          deactivated_at: null,
          reason: null,
          updated_at: new Date().toISOString(),
        },
      ],
      {
        onSuccess: () => toast.success(`SKU ${sku} reativado`),
      }
    );
  }

  // All parent SKUs available for kit components (grouped parents + individual SKUs with stock)
  const allParentSkusForKits = useMemo(() => {
    const parents = hierarchyQuery.data?.parents ?? [];
    // Include both hierarchy parents and ungrouped SKUs
    const parentList = parents.map((p) => ({ sku: p.parentSku, productName: p.parentName }));
    const ungroupedActive = ungroupedSkus.filter((s) => s.isActive).map((s) => ({ sku: s.sku, productName: s.productName }));
    return [...parentList, ...ungroupedActive];
  }, [hierarchyQuery.data, ungroupedSkus]);

  const kits = kitsQuery.data ?? [];

  // SKUs eligible for kit creation: contains "KIT" or ends with -BCG / -BCS (box combo suffixes)
  const kitSkuOptions = useMemo(() => {
    const existingKitSkus = new Set(kits.map((k) => k.kit_sku));
    return stockQuery.rows
      .filter((r) => {
        if (existingKitSkus.has(r.sku)) return false;
        const upper = r.sku.toUpperCase();
        return upper.includes("KIT") || upper.endsWith("-BCG") || upper.endsWith("-BCS");
      })
      .map((r) => ({ sku: r.sku, productName: r.productName }));
  }, [stockQuery.rows, kits]);

  // ── Categorização data ───────────────────────────────────────────
  const CAT_PAGE_SIZE = 50;
  const catMap = categoriesQuery.data?.map ?? new Map();

  // 90-day sales lookback: which SKUs have actually moved recently?
  const range90d = useMemo(() => ({
    startDate: format(subDays(new Date(), 89), "yyyy-MM-dd"),
    endDate: format(new Date(), "yyyy-MM-dd"),
  }), []);
  const sales90d = useUnifiedSales(range90d);
  const skusWithSales90d = useMemo(() => {
    const set = new Set<string>();
    for (const s of sales90d.skuSummary) {
      if (s.totalQty > 0) set.add(s.sku);
    }
    return set;
  }, [sales90d.skuSummary]);

  const allSkusForCategories = useMemo(() => {
    return stockQuery.rows
      .filter((r) => isSkuActive(r.sku))
      .map((r) => {
        const cat = catMap.get(r.sku);
        return {
          sku: r.sku,
          productName: r.productName,
          categoria: cat?.categoria ?? null,
          subcategoria: cat?.subcategoria ?? null,
          hasSales90d: skusWithSales90d.has(r.sku),
        };
      })
      .sort((a, b) => a.sku.localeCompare(b.sku));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockQuery.rows, categoriesQuery.data, skuStatus.data, skusWithSales90d]);

  const uniqueCategorias = useMemo(() => {
    const set = new Set<string>();
    for (const s of allSkusForCategories) {
      if (s.categoria) set.add(s.categoria);
    }
    return Array.from(set).sort();
  }, [allSkusForCategories]);

  const filteredCatSkus = useMemo(() => {
    let list = allSkusForCategories;
    // Hide dormant (no sales in 90d) SKUs unless the toggle is on
    if (!catShowInactive) {
      list = list.filter((s) => s.hasSales90d);
    }
    if (catFilterCategoria !== "all") {
      list = list.filter((s) => s.categoria === catFilterCategoria);
    }
    if (catFilterStatus === "categorized") {
      list = list.filter((s) => s.categoria !== null);
    } else if (catFilterStatus === "uncategorized") {
      list = list.filter((s) => s.categoria === null);
    }
    if (catSearch.trim()) {
      const q = catSearch.toLowerCase();
      list = list.filter(
        (s) => s.sku.toLowerCase().includes(q) || s.productName.toLowerCase().includes(q)
      );
    }
    return list;
  }, [allSkusForCategories, catFilterCategoria, catFilterStatus, catSearch, catShowInactive]);

  const catTotalPages = Math.max(1, Math.ceil(filteredCatSkus.length / CAT_PAGE_SIZE));
  const paginatedCatSkus = filteredCatSkus.slice(catPage * CAT_PAGE_SIZE, (catPage + 1) * CAT_PAGE_SIZE);

  useEffect(() => { setCatPage(0); }, [catSearch, catFilterCategoria, catFilterStatus, catShowInactive]);

  // Counts respect the inactive toggle so the "Categorizados / Sem categoria"
  // numbers match what's actually visible.
  const catSummary = useMemo(() => {
    const visible = catShowInactive
      ? allSkusForCategories
      : allSkusForCategories.filter((s) => s.hasSales90d);
    const total = visible.length;
    const categorized = visible.filter((s) => s.categoria !== null).length;
    const inactiveTotal = allSkusForCategories.filter((s) => !s.hasSales90d).length;
    return { total, categorized, uncategorized: total - categorized, inactiveTotal };
  }, [allSkusForCategories, catShowInactive]);

  async function handleSetCategory(sku: string, subcategoria: string) {
    const categoria = SUBCATEGORIA_TO_CATEGORIA[subcategoria];
    if (!categoria) return;
    await upsertCategory.mutateAsync([{ sku, categoria, subcategoria }]);
    toast.success(`${sku} → ${subcategoria}`);
    setEditingCatSku(null);
    setEditingSubcategoria("");
  }

  async function handleRemoveCategory(sku: string) {
    await deleteCategory.mutateAsync(sku);
    toast.success(`Categoria removida de ${sku}`);
  }

  const filteredKits = useMemo(() => {
    if (!kitSearch.trim()) return kits;
    const q = kitSearch.toLowerCase();
    return kits.filter((k) => k.kit_sku.toLowerCase().includes(q) || k.kit_name.toLowerCase().includes(q));
  }, [kits, kitSearch]);

  const kitTotalPages = Math.max(1, Math.ceil(filteredKits.length / KITS_PER_PAGE));
  const paginatedKits = filteredKits.slice((kitPage - 1) * KITS_PER_PAGE, kitPage * KITS_PER_PAGE);

  // Reset page when search changes
  useEffect(() => { setKitPage(1); }, [kitSearch]);

  async function handleSaveKit(form: KitFormState) {
    if (editingKit) {
      await updateKitMutation.mutateAsync({
        kitId: editingKit.id,
        kit_sku: form.kitSku,
        kit_name: form.kitName,
        components: form.components,
      });
      toast.success("Kit atualizado");
    } else {
      await createKitMutation.mutateAsync({
        kit_sku: form.kitSku,
        kit_name: form.kitName,
        components: form.components,
      });
      toast.success("Kit criado");
    }
    setKitFormOpen(false);
    setEditingKit(null);
  }

  async function handleDeleteKit(kitId: string) {
    await deleteKitMutation.mutateAsync(kitId);
    toast.success("Kit excluido");
  }

  function handleInactivateGroupConfirm(reason: string | null) {
    if (!inactivateGroupModal) return;
    const allSkus = [inactivateGroupModal.parentSku, ...inactivateGroupModal.children];
    const now = new Date().toISOString();
    upsertStatus.mutate(
      allSkus.map((sku) => ({
        sku,
        is_active: false,
        deactivated_at: now,
        reason,
        updated_at: now,
      })),
      {
        onSuccess: () => {
          toast.success(`Grupo ${inactivateGroupModal.parentSku} inativado (${allSkus.length} SKUs)`);
          setInactivateGroupModal(null);
        },
      }
    );
  }

  return (
    <div className="p-8 max-w-[1100px] mx-auto">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-sg-text-primary">
          Vínculo de SKUs
        </h1>
        <p className="text-sm mt-1 text-sg-text-tertiary">
          Agrupe SKUs variantes (ex: P, M, G) sob um pai para consolidar estoque e vendas.
        </p>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-16 rounded-xl bg-black/[0.06]" />)}
        </div>
      ) : (
        <>
          {/* M4 — Auto-link suggestions banner */}
          {autoLinkSuggestions.length > 0 && linkingTab !== "kits" && (
            <section className="mb-6">
              <div
                className="rounded-xl border overflow-hidden border-sg-warning/40 bg-sg-warning/[0.04]"
              >
                {/* Banner header */}
                <div
                  className="flex items-center justify-between px-4 py-3 border-b gap-3 border-sg-warning/[0.15]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Sparkles className="h-4 w-4 shrink-0 text-sg-warning" />
                    <span className="text-sm font-semibold shrink-0 text-sg-text-primary">
                      {autoLinkSuggestions.length} grupo{autoLinkSuggestions.length !== 1 ? "s" : ""} detectado{autoLinkSuggestions.length !== 1 ? "s" : ""} automaticamente
                    </span>
                    <span className="text-sg-xs shrink-0 text-sg-text-tertiary">
                      · padrão -P#
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div
                      className="flex items-center gap-2 rounded-lg border px-2.5 py-1 border-sg-warning/25 bg-sg-warning/[0.06]"
                    >
                      <Search className="h-3 w-3 text-sg-warning" />
                      <input
                        type="text"
                        placeholder="Filtrar SKU..."
                        value={suggestionsSearch}
                        onChange={(e) => setSuggestionsSearch(e.target.value)}
                        className="bg-transparent outline-none text-xs w-32 text-sg-text-primary"
                      />
                    </div>
                    <button
                      onClick={handleApplyAllSuggestions}
                      disabled={isMutating || isApplyingAll}
                      className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors bg-sg-warning/[0.15] text-sg-warning hover:brightness-110 disabled:opacity-50"
                    >
                      <Sparkles className="h-3 w-3" />
                      {isApplyingAll ? "Aplicando..." : "Aplicar Todos"}
                    </button>
                  </div>
                </div>

                {/* Suggestion rows */}
                <div className="divide-y divide-sg-warning/[0.08]">
                  {filteredSuggestions.slice(0, 8).map((group) => (
                    <div key={group.baseSku} className="flex items-center justify-between px-4 py-2.5">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="shrink-0">
                          <span className="text-xs font-semibold text-sg-text-primary">
                            {group.baseSku}
                          </span>
                        </div>
                        <span className="text-sg-xs shrink-0 text-sg-text-tertiary">&rarr;</span>
                        <span className="text-sg-xs truncate text-sg-text-secondary">
                          {group.variants.join(", ")}
                        </span>
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold shrink-0 bg-sg-warning-bg text-sg-warning"
                        >
                          {group.variants.length} filho{group.variants.length !== 1 ? "s" : ""}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 ml-3">
                        <button
                          onClick={() => handleApplySuggestion(group)}
                          disabled={isMutating || isApplyingAll}
                          className="rounded-lg px-2.5 py-1 text-sg-xs font-medium transition-colors bg-sg-warning-bg text-sg-warning hover:brightness-110 disabled:opacity-50"
                        >
                          Aplicar
                        </button>
                        <button
                          onClick={() => setDismissedSuggestions((prev) => new Set([...prev, group.baseSku]))}
                          disabled={isMutating || isApplyingAll}
                          className="flex items-center justify-center h-6 w-6 rounded transition-colors hover:bg-sg-hover-bg disabled:opacity-50 text-sg-text-tertiary"
                          title="Ignorar sugestão"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {filteredSuggestions.length > 8 && (
                    <div className="px-4 py-2 text-center text-sg-xs text-sg-text-tertiary">
                      + {filteredSuggestions.length - 8} outros grupos · clique em "Aplicar Todos" para vincular
                    </div>
                  )}
                  {suggestionsSearch && filteredSuggestions.length === 0 && (
                    <div className="px-4 py-3 text-center text-sg-xs text-sg-text-tertiary">
                      Nenhum grupo encontrado para "{suggestionsSearch}"
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* Groups & Kits section with tab toggle */}
          <section className="mb-8">
            {/* Header: tabs on their own row, per-tab filters stacked below —
                3 tabs + up to 4 filter controls never fit on one line. */}
            <div className="flex flex-col gap-3 mb-4">
              <div className="flex items-center gap-1 flex-wrap">
                {/* Tab: SKU's Pais */}
                <button
                  onClick={() => setLinkingTab("parents")}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 transition-colors"
                  style={{
                    background: linkingTab === "parents" ? "rgba(251,191,36,0.12)" : "transparent",
                    color: linkingTab === "parents" ? "#FBBF24" : "var(--sg-text-tertiary)",
                    boxShadow: linkingTab === "parents" ? "0 0 0 1px rgba(251,191,36,0.3)" : "none",
                  }}
                >
                  <Link className="h-4 w-4" />
                  <span className="text-sm font-semibold">SKU's Pais</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{
                      background: linkingTab === "parents" ? "rgba(251,191,36,0.15)" : "var(--sg-active-bg)",
                      color: linkingTab === "parents" ? "#FBBF24" : "var(--sg-text-tertiary)",
                    }}
                  >
                    {parents.length}
                  </span>
                </button>

                {/* Tab: Kits */}
                <button
                  onClick={() => setLinkingTab("kits")}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 transition-colors"
                  style={{
                    background: linkingTab === "kits" ? "rgba(192,132,252,0.12)" : "transparent",
                    color: linkingTab === "kits" ? "#C084FC" : "var(--sg-text-tertiary)",
                    boxShadow: linkingTab === "kits" ? "0 0 0 1px rgba(192,132,252,0.3)" : "none",
                  }}
                >
                  <Package className="h-4 w-4" />
                  <span className="text-sm font-semibold">Kits</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{
                      background: linkingTab === "kits" ? "rgba(192,132,252,0.15)" : "var(--sg-active-bg)",
                      color: linkingTab === "kits" ? "#C084FC" : "var(--sg-text-tertiary)",
                    }}
                  >
                    {kits.length}
                  </span>
                </button>

                {/* Tab: Categorização */}
                <button
                  onClick={() => setLinkingTab("categories")}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 transition-colors"
                  style={{
                    background: linkingTab === "categories" ? "rgba(52,211,153,0.12)" : "transparent",
                    color: linkingTab === "categories" ? "#34D399" : "var(--sg-text-tertiary)",
                    boxShadow: linkingTab === "categories" ? "0 0 0 1px rgba(52,211,153,0.3)" : "none",
                  }}
                >
                  <Tag className="h-4 w-4" />
                  <span className="text-sm font-semibold">Categorização</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{
                      background: linkingTab === "categories" ? "rgba(52,211,153,0.15)" : "var(--sg-active-bg)",
                      color: linkingTab === "categories" ? "#34D399" : "var(--sg-text-tertiary)",
                    }}
                  >
                    {catSummary.categorized}/{catSummary.total}
                  </span>
                </button>
              </div>

              {/* Right-side controls change per tab */}
              {linkingTab === "parents" && (
                parents.length > 0 && (
                  <div
                    className="flex items-center gap-2 rounded-lg border px-3 py-1.5 border-sg-border bg-sg-surface-alt self-start"
                  >
                    <Search className="h-3.5 w-3.5 text-sg-text-tertiary" />
                    <input
                      type="text"
                      placeholder="Buscar grupo..."
                      value={groupsSearch}
                      onChange={(e) => setGroupsSearch(e.target.value)}
                      className="bg-transparent outline-none text-xs w-40 text-sg-text-primary"
                    />
                  </div>
                )
              )}
              {linkingTab === "kits" && (
                <div className="flex items-center gap-2 self-start">
                  {kits.length > 0 && (
                    <div className="flex items-center gap-2 rounded-lg border px-3 py-1.5 border-sg-border bg-sg-surface-alt">
                      <Search className="h-3.5 w-3.5 text-sg-text-tertiary" />
                      <input
                        type="text"
                        placeholder="Buscar kit..."
                        value={kitSearch}
                        onChange={(e) => setKitSearch(e.target.value)}
                        className="bg-transparent outline-none text-xs w-32 text-sg-text-primary"
                      />
                    </div>
                  )}
                  <button
                    onClick={() => { setEditingKit(null); setKitFormOpen(true); }}
                    disabled={isMutating}
                    className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors bg-[#C084FC]/[0.15] text-[#C084FC] hover:brightness-110 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Novo Kit
                  </button>
                </div>
              )}
              {linkingTab === "categories" && (
                <div className="flex items-center gap-2 flex-wrap self-start">
                  <select
                    value={catFilterStatus}
                    onChange={(e) => setCatFilterStatus(e.target.value as "all" | "categorized" | "uncategorized")}
                    className="rounded-lg border px-2 py-1.5 text-xs bg-sg-surface-alt border-sg-border text-sg-text-primary outline-none"
                  >
                    <option value="all">Todos</option>
                    <option value="categorized">Categorizados</option>
                    <option value="uncategorized">Sem categoria</option>
                  </select>
                  <select
                    value={catFilterCategoria}
                    onChange={(e) => setCatFilterCategoria(e.target.value)}
                    className="rounded-lg border px-2 py-1.5 text-xs bg-sg-surface-alt border-sg-border text-sg-text-primary outline-none"
                  >
                    <option value="all">Todas categorias</option>
                    {uniqueCategorias.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2 rounded-lg border px-3 py-1.5 border-sg-border bg-sg-surface-alt">
                    <Search className="h-3.5 w-3.5 text-sg-text-tertiary" />
                    <input
                      type="text"
                      placeholder="Buscar SKU..."
                      value={catSearch}
                      onChange={(e) => setCatSearch(e.target.value)}
                      className="bg-transparent outline-none text-xs w-40 text-sg-text-primary"
                    />
                  </div>
                  <label
                    className="flex items-center gap-2 cursor-pointer rounded-lg border px-3 py-1.5 border-sg-border bg-sg-surface-alt"
                    title="Mostrar SKUs sem vendas nos ultimos 90 dias (escondidos por padrao)"
                  >
                    <Switch
                      checked={catShowInactive}
                      onCheckedChange={setCatShowInactive}
                      className="data-[state=checked]:bg-[#C8A960]"
                    />
                    <span className="text-xs text-sg-text-secondary whitespace-nowrap">
                      Inativos
                      {catSummary.inactiveTotal > 0 && (
                        <span className="ml-1.5 text-[10px] tabular-nums text-sg-text-tertiary">
                          ({catSummary.inactiveTotal})
                        </span>
                      )}
                    </span>
                  </label>
                </div>
              )}
            </div>

            {/* SKU's Pais content */}
            {linkingTab === "parents" && (
              <>
                {parents.length === 0 ? (
                  <div
                    className="rounded-xl border p-6 flex flex-col items-center gap-2 border-sg-border-subtle bg-sg-surface"
                  >
                    <Link className="h-8 w-8 opacity-20 text-sg-text-tertiary" />
                    <p className="text-xs text-sg-text-tertiary">
                      Nenhum grupo criado. Defina um SKU como pai abaixo.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-2">
                      {paginatedParents.map((parent) => {
                        const isExpanded = expandedGroups.has(parent.parentSku);
                        const realChildren = parent.children.filter((c) => c !== parent.parentSku);
                        return (
                          <div
                            key={parent.parentSku}
                            className="rounded-xl border overflow-hidden border-sg-border bg-sg-surface"
                          >
                            {/* Group header */}
                            <div
                              className="flex items-center gap-3 px-4 py-3 bg-sg-surface-header"
                            >
                              <button
                                onClick={() => toggleGroup(parent.parentSku)}
                                className="flex items-center gap-2 flex-1 min-w-0 text-left"
                              >
                                {isExpanded
                                  ? <ChevronDown className="h-4 w-4 shrink-0 text-sg-text-tertiary" />
                                  : <ChevronRight className="h-4 w-4 shrink-0 text-sg-text-tertiary" />
                                }
                                <div className="min-w-0">
                                  <span className="text-xs font-semibold text-sg-text-primary">
                                    {parent.parentSku}
                                  </span>
                                  <span className="text-sg-xs ml-2 text-sg-text-tertiary">
                                    {parent.parentName}
                                  </span>
                                </div>
                                <span
                                  className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0 bg-sg-surface-alt text-sg-text-tertiary"
                                >
                                  {realChildren.length} filho{realChildren.length !== 1 ? "s" : ""}
                                </span>
                              </button>

                              <div className="flex items-center gap-2 shrink-0">
                                <AssignChildPopover
                                  parentSku={parent.parentSku}
                                  parentName={parent.parentName}
                                  availableSkus={activeUngroupedSkus}
                                  onAssign={handleAssign}
                                  disabled={isMutating}
                                />
                                <button
                                  onClick={() => setInactivateGroupModal({ parentSku: parent.parentSku, parentName: parent.parentName, children: realChildren })}
                                  disabled={isMutating}
                                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-sg-danger/10 text-sg-danger hover:brightness-110 disabled:opacity-50"
                                >
                                  <PowerOff className="h-3 w-3" />
                                  Inativar
                                </button>
                                <button
                                  onClick={() => handleDeleteGroup(parent.parentSku)}
                                  disabled={isMutating}
                                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-sg-danger-bg text-sg-danger hover:brightness-110 disabled:opacity-50"
                                >
                                  <Unlink className="h-3 w-3" />
                                  Desfazer Grupo
                                </button>
                              </div>
                            </div>

                            {/* Children */}
                            {isExpanded && realChildren.length > 0 && (
                              <div className="divide-y divide-sg-border-subtle">
                                {realChildren.map((childSku) => {
                                  const childRow = stockQuery.rows.find((r) => r.sku === childSku);
                                  return (
                                    <div
                                      key={childSku}
                                      className="flex items-center justify-between px-10 py-2.5 bg-sg-surface-alt"
                                    >
                                      <div>
                                        <span className="text-xs font-medium text-sg-text-primary">
                                          {childSku}
                                        </span>
                                        {childRow && (
                                          <span className="text-sg-xs ml-2 text-sg-text-tertiary">
                                            {childRow.productName}
                                          </span>
                                        )}
                                      </div>
                                      <button
                                        onClick={() => handleRemoveChild(childSku)}
                                        disabled={isMutating}
                                        className="flex items-center justify-center h-6 w-6 rounded transition-colors hover:bg-red-500/20 disabled:opacity-50 text-sg-text-tertiary"
                                        title="Remover do grupo"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                            {isExpanded && realChildren.length === 0 && (
                              <div className="px-10 py-3">
                                <p className="text-sg-xs text-sg-text-tertiary">
                                  Nenhum filho atribuído. Use "Adicionar Filho" para vincular SKUs.
                                </p>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <PaginationBar
                      page={groupsPage}
                      totalPages={groupsTotalPages}
                      totalItems={filteredParents.length}
                      onPageChange={setGroupsPage}
                    />
                  </>
                )}
              </>
            )}

            {/* Kits content */}
            {linkingTab === "kits" && (
              <>
                {kitFormOpen && (
                  <div className="mb-3">
                    <KitFormPanel
                      kit={editingKit}
                      allParentSkus={allParentSkusForKits}
                      kitSkuOptions={kitSkuOptions}
                      costMap={costMap}
                      onSave={handleSaveKit}
                      onCancel={() => { setKitFormOpen(false); setEditingKit(null); }}
                      isSaving={createKitMutation.isPending || updateKitMutation.isPending}
                    />
                  </div>
                )}

                {kits.length === 0 && !kitFormOpen ? (
                  <div className="rounded-xl border p-6 flex flex-col items-center gap-2 border-sg-border-subtle bg-sg-surface">
                    <Package className="h-8 w-8 opacity-20 text-sg-text-tertiary" />
                    <p className="text-xs text-sg-text-tertiary">
                      Nenhum kit criado. Combine SKUs pais para formar kits.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {paginatedKits.map((kit) => {
                      const kitCost = kit.components.reduce((sum, c) => {
                        const cost = costMap.get(c.parent_sku);
                        return sum + (cost ? cost.weightedAvgCost * c.quantity : 0);
                      }, 0);
                      const isExpanded = expandedKits.has(kit.id);

                      return (
                        <div
                          key={kit.id}
                          className="rounded-xl border overflow-hidden border-sg-border bg-sg-surface"
                        >
                          <div
                            className="flex items-center gap-3 px-4 py-3 bg-sg-surface-header cursor-pointer select-none"
                            onClick={() => setExpandedKits((prev) => {
                              const next = new Set(prev);
                              if (next.has(kit.id)) next.delete(kit.id);
                              else next.add(kit.id);
                              return next;
                            })}
                          >
                            <div className="flex-1 min-w-0 flex items-center gap-2">
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-sg-text-tertiary" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-sg-text-tertiary" />
                              )}
                              <span className="text-xs font-semibold text-sg-text-primary">
                                {kit.kit_sku}
                              </span>
                              <span className="text-sg-xs text-sg-text-tertiary">
                                {kit.kit_name}
                              </span>
                              <span className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold bg-[#C084FC]/[0.1] text-[#C084FC]">
                                {kit.components.length} componente{kit.components.length !== 1 ? "s" : ""}
                              </span>
                              <span className="text-sg-xs font-medium text-sg-text-secondary">
                                {formatCurrency(kitCost)}
                              </span>
                            </div>

                            <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                              <button
                                onClick={() => { setEditingKit(kit); setKitFormOpen(true); }}
                                disabled={isMutating}
                                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-sg-info-bg text-sg-info hover:brightness-110 disabled:opacity-50"
                              >
                                <Edit3 className="h-3 w-3" />
                                Editar
                              </button>
                              <button
                                onClick={() => handleDeleteKit(kit.id)}
                                disabled={isMutating}
                                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-sg-danger-bg text-sg-danger hover:brightness-110 disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                                Excluir
                              </button>
                            </div>
                          </div>

                          {/* Component details — collapsible */}
                          {isExpanded && (
                            <div className="divide-y divide-sg-border-subtle">
                              {kit.components.map((comp) => {
                                const cost = costMap.get(comp.parent_sku);
                                const unitCost = cost?.weightedAvgCost ?? 0;
                                const skuRow = stockQuery.rows.find((r) => r.sku === comp.parent_sku);
                                return (
                                  <div
                                    key={comp.id}
                                    className="flex items-center justify-between px-6 py-2 bg-sg-surface-alt"
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-medium text-sg-text-primary">
                                        {comp.parent_sku}
                                      </span>
                                      {skuRow && (
                                        <span className="text-sg-xs text-sg-text-tertiary">
                                          {skuRow.productName}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-3 text-sg-xs">
                                      <span className="text-sg-text-tertiary">
                                        {comp.quantity} &times; {formatCurrency(unitCost)}
                                      </span>
                                      <span className="font-medium text-sg-text-secondary">
                                        = {formatCurrency(unitCost * comp.quantity)}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Pagination */}
                    {kitTotalPages > 1 && (
                      <div className="flex items-center justify-between pt-3">
                        <span className="text-sg-xs text-sg-text-tertiary">
                          {filteredKits.length} kit{filteredKits.length !== 1 ? "s" : ""} · página {kitPage} de {kitTotalPages}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => setKitPage((p) => Math.max(1, p - 1))}
                            disabled={kitPage === 1}
                            className="flex items-center justify-center h-7 w-7 rounded-lg transition-colors hover:bg-sg-hover-bg disabled:opacity-30 text-sg-text-secondary"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          {Array.from({ length: kitTotalPages }, (_, i) => i + 1).map((p) => (
                            <button
                              key={p}
                              onClick={() => setKitPage(p)}
                              className="h-7 min-w-[28px] rounded-lg px-1.5 text-sg-xs font-medium transition-colors"
                              style={{
                                background: p === kitPage ? "rgba(192,132,252,0.15)" : "transparent",
                                color: p === kitPage ? "#C084FC" : "var(--sg-text-tertiary)",
                              }}
                            >
                              {p}
                            </button>
                          ))}
                          <button
                            onClick={() => setKitPage((p) => Math.min(kitTotalPages, p + 1))}
                            disabled={kitPage === kitTotalPages}
                            className="flex items-center justify-center h-7 w-7 rounded-lg transition-colors hover:bg-sg-hover-bg disabled:opacity-30 text-sg-text-secondary"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Categorização content */}
            {linkingTab === "categories" && (
              <>
                {/* Summary cards */}
                <div className="grid grid-cols-3 gap-3 mb-4">
                  <div className="rounded-xl border p-3 border-sg-border bg-sg-surface">
                    <p className="text-sg-xs text-sg-text-tertiary">Total SKUs</p>
                    <p className="text-lg font-bold text-sg-text-primary">{catSummary.total}</p>
                  </div>
                  <div className="rounded-xl border p-3 border-sg-border bg-sg-surface">
                    <p className="text-sg-xs text-sg-text-tertiary">Categorizados</p>
                    <p className="text-lg font-bold text-[#34D399]">{catSummary.categorized}</p>
                  </div>
                  <div className="rounded-xl border p-3 border-sg-border bg-sg-surface">
                    <p className="text-sg-xs text-sg-text-tertiary">Sem categoria</p>
                    <p className="text-lg font-bold text-[#F59E0B]">{catSummary.uncategorized}</p>
                  </div>
                </div>

                {/* Category breakdown by categoria */}
                <div className="flex flex-wrap gap-2 mb-4">
                  {uniqueCategorias.map((cat) => {
                    const count = allSkusForCategories.filter((s) => s.categoria === cat).length;
                    return (
                      <button
                        key={cat}
                        onClick={() => setCatFilterCategoria(catFilterCategoria === cat ? "all" : cat)}
                        className="rounded-full px-3 py-1 text-[11px] font-semibold transition-colors"
                        style={{
                          background: catFilterCategoria === cat ? "rgba(52,211,153,0.15)" : "var(--sg-active-bg)",
                          color: catFilterCategoria === cat ? "#34D399" : "var(--sg-text-tertiary)",
                          boxShadow: catFilterCategoria === cat ? "0 0 0 1px rgba(52,211,153,0.3)" : "none",
                        }}
                      >
                        {cat} ({count})
                      </button>
                    );
                  })}
                </div>

                {/* Table */}
                <div className="rounded-xl border overflow-hidden border-sg-border">
                  <div
                    className="grid text-sg-xs font-semibold px-4 py-2.5 bg-sg-surface-header text-sg-text-tertiary"
                    style={{ gridTemplateColumns: "1fr 2fr 1fr 1.2fr auto" }}
                  >
                    <span>SKU</span>
                    <span>Produto</span>
                    <span>Categoria</span>
                    <span>Subcategoria</span>
                    <span />
                  </div>

                  {filteredCatSkus.length === 0 ? (
                    <div className="py-8 flex flex-col items-center gap-2 text-sg-text-tertiary">
                      <p className="text-xs">Nenhum SKU encontrado</p>
                    </div>
                  ) : (
                    paginatedCatSkus.map((s, idx) => (
                      <div
                        key={s.sku}
                        className={`grid items-center px-4 py-2 ${idx % 2 === 0 ? "bg-sg-surface-alt" : "bg-sg-bg"}`}
                        style={{ gridTemplateColumns: "1fr 2fr 1fr 1.2fr auto" }}
                      >
                        <span className="text-xs font-semibold text-sg-text-primary">{s.sku}</span>
                        <span className="text-sg-xs truncate pr-4 text-sg-text-secondary">{s.productName}</span>

                        {editingCatSku === s.sku ? (
                          <>
                            <span className="text-sg-xs text-sg-text-tertiary">
                              {editingSubcategoria ? SUBCATEGORIA_TO_CATEGORIA[editingSubcategoria] ?? "—" : "—"}
                            </span>
                            <select
                              value={editingSubcategoria}
                              onChange={(e) => setEditingSubcategoria(e.target.value)}
                              className="rounded-lg border px-2 py-1 text-[11px] bg-sg-surface-alt border-sg-border text-sg-text-primary outline-none"
                              autoFocus
                            >
                              <option value="">Selecionar...</option>
                              {ALL_SUBCATEGORIAS.map((sub) => (
                                <option key={sub} value={sub}>{sub}</option>
                              ))}
                            </select>
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => editingSubcategoria && handleSetCategory(s.sku, editingSubcategoria)}
                                disabled={!editingSubcategoria || upsertCategory.isPending}
                                className="rounded-lg p-1.5 text-[#34D399] bg-[#34D399]/10 hover:brightness-110 disabled:opacity-30"
                              >
                                <Check className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => { setEditingCatSku(null); setEditingSubcategoria(""); }}
                                className="rounded-lg p-1.5 text-sg-text-tertiary bg-sg-active-bg hover:brightness-110"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <span className={`text-sg-xs font-medium ${s.categoria ? "text-sg-text-secondary" : "text-sg-text-tertiary"}`}>
                              {s.categoria ?? "—"}
                            </span>
                            <span className={`text-sg-xs ${s.subcategoria ? "text-sg-text-secondary" : "text-sg-text-tertiary"}`}>
                              {s.subcategoria ?? "—"}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => { setEditingCatSku(s.sku); setEditingSubcategoria(s.subcategoria ?? ""); }}
                                className="rounded-lg p-1.5 text-sg-text-tertiary bg-sg-active-bg hover:text-[#34D399] hover:bg-[#34D399]/10 transition-colors"
                              >
                                <Edit3 className="h-3 w-3" />
                              </button>
                              {s.categoria && (
                                <button
                                  onClick={() => handleRemoveCategory(s.sku)}
                                  disabled={deleteCategory.isPending}
                                  className="rounded-lg p-1.5 text-sg-text-tertiary bg-sg-active-bg hover:text-sg-danger hover:bg-sg-danger/10 transition-colors disabled:opacity-50"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    ))
                  )}
                </div>
                <PaginationBar
                  page={catPage}
                  totalPages={catTotalPages}
                  totalItems={filteredCatSkus.length}
                  onPageChange={setCatPage}
                />
              </>
            )}
          </section>

          {/* Ungrouped SKUs — only visible on "parents" tab */}
          {linkingTab === "parents" && <section>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Unlink className="h-4 w-4 text-sg-text-tertiary" />
                <h2 className="text-sm font-semibold text-sg-text-primary">
                  SKUs Individuais
                </h2>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-sg-surface-alt text-sg-text-tertiary"
                >
                  {filteredUngrouped.length}
                </span>
              </div>

              {/* Search + Mostrar inativos toggle */}
              <div className="flex items-center gap-3">
                {/* Mostrar inativos */}
                <label
                  className="flex items-center gap-2 cursor-pointer select-none"
                >
                  <Switch
                    checked={showInactive}
                    onCheckedChange={setShowInactive}
                    className="h-4 w-7"
                  />
                  <span className="text-sg-xs text-sg-text-tertiary">
                    Mostrar inativos
                  </span>
                </label>

                {/* Search */}
                <div
                  className="flex items-center gap-2 rounded-lg border px-3 py-1.5 border-sg-border bg-sg-surface-alt"
                >
                  <Search className="h-3.5 w-3.5 text-sg-text-tertiary" />
                  <input
                    type="text"
                    placeholder="Buscar SKU..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="bg-transparent outline-none text-xs w-40 text-sg-text-primary"
                  />
                </div>
              </div>
            </div>

            <div
              className="rounded-xl border overflow-hidden border-sg-border"
            >
              {/* Table header */}
              <div
                className="grid text-sg-xs font-semibold px-4 py-2.5 bg-sg-surface-header text-sg-text-tertiary"
                style={{
                  gridTemplateColumns: "1fr 2fr auto",
                }}
              >
                <span>SKU</span>
                <span>Produto</span>
                <span />
              </div>

              {filteredUngrouped.length === 0 ? (
                <div className="py-8 flex flex-col items-center gap-2 text-sg-text-tertiary">
                  <p className="text-xs">
                    {search ? "Nenhum SKU encontrado" : "Todos os SKUs já estão agrupados"}
                  </p>
                </div>
              ) : (
                paginatedUngrouped.map((s, idx) => (
                  <div
                    key={s.sku}
                    className={`grid items-center px-4 py-2.5 ${idx % 2 === 0 ? "bg-sg-surface-alt" : "bg-sg-bg"}`}
                    style={{
                      gridTemplateColumns: "1fr 2fr auto",
                      opacity: s.isActive ? 1 : 0.6,
                    }}
                  >
                    {/* SKU + INATIVO badge */}
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-sg-text-primary">
                        {s.sku}
                      </span>
                      {!s.isActive && (
                        <span
                          className="rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wide bg-sg-danger/[0.15] text-sg-danger"
                        >
                          INATIVO
                        </span>
                      )}
                    </div>

                    <span className="text-sg-xs truncate pr-4 text-sg-text-secondary">
                      {s.productName}
                    </span>

                    {/* Action buttons */}
                    <div className="flex items-center gap-2">
                      {s.isActive && (
                        <button
                          onClick={() => handleSetAsParent(s.sku, s.productName)}
                          disabled={isMutating}
                          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-sg-info-bg text-sg-info hover:brightness-110 disabled:opacity-50"
                        >
                          <Link className="h-3 w-3" />
                          Definir como Pai
                        </button>
                      )}
                      {s.isActive ? (
                        <button
                          onClick={() => setInactivateModal({ sku: s.sku, productName: s.productName })}
                          disabled={isMutating}
                          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-sg-danger/10 text-sg-danger hover:brightness-110 disabled:opacity-50"
                        >
                          <PowerOff className="h-3 w-3" />
                          Inativar
                        </button>
                      ) : (
                        <button
                          onClick={() => handleReactivate(s.sku)}
                          disabled={isMutating}
                          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sg-xs font-medium transition-colors bg-sg-success/10 text-sg-success hover:brightness-110 disabled:opacity-50"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Reativar
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
            <PaginationBar
              page={individualsPage}
              totalPages={individualsTotalPages}
              totalItems={filteredUngrouped.length}
              onPageChange={setIndividualsPage}
            />
          </section>}
        </>
      )}

      {/* Inactivate single SKU modal */}
      <InactivateSkuModal
        open={!!inactivateModal}
        onOpenChange={(open) => { if (!open) setInactivateModal(null); }}
        skus={inactivateModal ? [inactivateModal] : []}
        onConfirm={handleInactivateConfirm}
        isLoading={upsertStatus.isPending}
      />

      {/* Inactivate group modal */}
      <InactivateSkuModal
        open={!!inactivateGroupModal}
        onOpenChange={(open) => { if (!open) setInactivateGroupModal(null); }}
        skus={inactivateGroupModal ? [{ sku: inactivateGroupModal.parentSku, productName: `${inactivateGroupModal.parentName} (grupo: ${inactivateGroupModal.children.length + 1} SKUs)` }] : []}
        onConfirm={handleInactivateGroupConfirm}
        isLoading={upsertStatus.isPending}
      />
    </div>
  );
}
