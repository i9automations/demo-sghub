import { useState, useMemo } from "react";
import { Plus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";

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
import { Skeleton } from "@/components/ui/skeleton";

import { supabaseSG } from "@/lib/supabase";
import type { SGSupplier } from "@/lib/sg-types";
import { SGBadge } from "@/components/sg/SGBadge";
import {
  useSuppliers,
  useCreateSupplier,
  useUpdateSupplier,
  useToggleSupplierActive,
} from "@/hooks/useSuppliers";

// ── Types ──────────────────────────────────────────────────────

type PanelState =
  | { type: "empty" }
  | { type: "new" }
  | { type: "detail"; id: string };

type ActiveFilter = "all" | "active" | "inactive";

// ── SupplierFormPanel ──────────────────────────────────────────

function SupplierFormPanel({
  supplier,
  onCreated,
  onBack,
}: {
  supplier: SGSupplier | null;
  onCreated: (id: string) => void;
  onBack: () => void;
}) {
  const isNew = supplier === null;

  const [name, setName] = useState(supplier?.name ?? "");
  const [contactName, setContactName] = useState(supplier?.contact_name ?? "");
  const [email, setEmail] = useState(supplier?.email ?? "");
  const [phone, setPhone] = useState(supplier?.phone ?? "");
  const [notes, setNotes] = useState(supplier?.notes ?? "");
  const [nameError, setNameError] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);

  const queryClient = useQueryClient();
  const createSupplier = useCreateSupplier();
  const updateSupplier = useUpdateSupplier();
  const toggleSupplierActive = useToggleSupplierActive();

  const isMutating =
    createSupplier.isPending ||
    updateSupplier.isPending ||
    toggleSupplierActive.isPending;

  async function handleSave() {
    if (!name.trim()) {
      setNameError(true);
      return;
    }
    const payload = {
      name: name.trim(),
      contact_name: contactName.trim() || null,
      email: email.trim() || null,
      phone: phone.trim() || null,
      notes: notes.trim() || null,
    };

    if (isNew) {
      const data = await createSupplier.mutateAsync(payload);
      toast.success("Fornecedor criado");
      onCreated(data.id);
    } else {
      await updateSupplier.mutateAsync({ id: supplier.id, ...payload });
      toast.success("Fornecedor atualizado");
    }
  }

  async function handleToggleActive() {
    if (!supplier) return;
    await toggleSupplierActive.mutateAsync({
      id: supplier.id,
      is_active: !supplier.is_active,
    });
    toast.success(supplier.is_active ? "Fornecedor desativado" : "Fornecedor ativado");
  }

  async function handleDelete() {
    if (!supplier) return;
    const { error } = await supabaseSG
      .from("sg_suppliers")
      .delete()
      .eq("id", supplier.id);
    if (error) {
      toast.error("Erro ao excluir fornecedor");
      return;
    }
    queryClient.invalidateQueries({ queryKey: ["sg-suppliers"] });
    toast.success("Fornecedor excluído");
    setDeleteDialog(false);
    onBack();
  }

  const inputCls =
    "w-full bg-white/5 border border-sg-border rounded-lg px-3 py-2 text-sg-sm text-sg-text-primary outline-none focus:border-sg-text-secondary";
  const labelCls = "text-sg-sm text-sg-text-secondary font-medium mb-1";

  return (
    <>
      <div className="flex flex-col h-full overflow-y-auto">
        {/* Header */}
        <div className="flex-shrink-0 border-b border-sg-border px-6 pt-5 pb-4">
          <h3 className="text-sg-base font-semibold text-sg-text-primary mb-1">
            {isNew ? "Novo Fornecedor" : supplier.name}
          </h3>
          {!isNew && (
            <div className="flex items-center gap-2">
              <SGBadge
                label={supplier.is_active ? "Ativo" : "Inativo"}
                variant={supplier.is_active ? "success" : "default"}
              />
            </div>
          )}
        </div>

        {/* Form */}
        <div className="flex-1 px-6 py-5 space-y-4">
          {/* Nome do Fornecedor */}
          <div>
            <label className={labelCls}>Nome do Fornecedor *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (e.target.value.trim()) setNameError(false);
              }}
              placeholder="Ex: Fornecedor ABC Ltda"
              className={`${inputCls} ${nameError ? "border-sg-danger" : ""}`}
            />
            {nameError && (
              <p className="text-sg-xs text-sg-danger mt-1">Nome e obrigatorio</p>
            )}
          </div>

          {/* Nome do Contato */}
          <div>
            <label className={labelCls}>Nome do Contato</label>
            <input
              type="text"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Ex: João Silva"
              className={inputCls}
            />
          </div>

          {/* E-mail */}
          <div>
            <label className={labelCls}>E-mail</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Ex: contato@fornecedor.com.br"
              className={inputCls}
            />
          </div>

          {/* Telefone */}
          <div>
            <label className={labelCls}>Telefone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Ex: (11) 99999-9999"
              className={inputCls}
            />
          </div>

          {/* Observacoes */}
          <div>
            <label className={labelCls}>Observacoes</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Informacoes adicionais sobre o fornecedor..."
              rows={3}
              className={`${inputCls} resize-none`}
            />
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex-shrink-0 border-t border-sg-border px-6 py-4 space-y-2">
          <button
            onClick={handleSave}
            disabled={isMutating}
            className="w-full flex items-center justify-center gap-2 bg-sg-success/[0.15] text-sg-success rounded-lg py-2 px-4 text-xs font-semibold disabled:opacity-50 transition-colors hover:brightness-110"
          >
            {isMutating && createSupplier.isPending || isMutating && updateSupplier.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : null}
            Salvar Fornecedor
          </button>

          {!isNew && (
            <div className="flex gap-2">
              <button
                onClick={handleToggleActive}
                disabled={isMutating}
                className={`flex-1 rounded-lg py-2 px-4 text-xs font-semibold transition-colors disabled:opacity-50 hover:brightness-110 ${
                  supplier.is_active
                    ? "bg-sg-danger/[0.15] text-sg-danger"
                    : "bg-sg-success/[0.15] text-sg-success"
                }`}
              >
                {toggleSupplierActive.isPending
                  ? "Aguarde..."
                  : supplier.is_active
                  ? "Desativar"
                  : "Ativar"}
              </button>
              <button
                onClick={() => setDeleteDialog(true)}
                disabled={isMutating}
                className="flex-1 rounded-lg py-2 px-4 text-xs font-semibold transition-colors disabled:opacity-50 hover:brightness-110 bg-sg-danger/[0.15] text-sg-danger"
              >
                Excluir
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Delete AlertDialog */}
      <AlertDialog open={deleteDialog} onOpenChange={setDeleteDialog}>
        <AlertDialogContent className="bg-sg-surface border-sg-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sg-text-primary">
              Excluir Fornecedor
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sg-text-secondary">
              &ldquo;{supplier?.name}&rdquo; sera removido permanentemente. Esta acao nao pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-transparent border-sg-border text-sg-text-secondary">
              Voltar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              style={{ backgroundColor: "rgba(248,113,113,0.20)", color: "#F87171" }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ── Main SupplierPanel ─────────────────────────────────────────

export default function SupplierPanel() {
  const suppliersQuery = useSuppliers();
  const suppliers = suppliersQuery.data ?? [];
  const isLoading = suppliersQuery.isLoading;

  const [panelState, setPanelState] = useState<PanelState>({ type: "empty" });
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>("all");

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase();
    let list = suppliers ?? [];
    if (activeFilter === "active") list = list.filter((s) => s.is_active);
    if (activeFilter === "inactive") list = list.filter((s) => !s.is_active);
    if (q)
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.contact_name ?? "").toLowerCase().includes(q)
      );
    return list;
  }, [suppliers, searchQuery, activeFilter]);

  const currentSupplier = useMemo(() => {
    if (panelState.type === "detail")
      return suppliers.find((s) => s.id === panelState.id) ?? null;
    return null;
  }, [panelState, suppliers]);

  const filterButtons: { key: ActiveFilter; label: string }[] = [
    { key: "all", label: "Todos" },
    { key: "active", label: "Ativos" },
    { key: "inactive", label: "Inativos" },
  ];

  return (
    <div className="flex flex-1 h-full min-h-0">
      {/* Left panel: supplier list */}
      <div className="w-[360px] shrink-0 flex flex-col border-r border-sg-border">
        {/* Header */}
        <div className="flex-shrink-0 flex items-center justify-between px-5 py-4 border-b border-sg-border">
          <h2 className="text-sg-xl font-semibold text-sg-text-primary">
            Fornecedores
          </h2>
          <button
            onClick={() => setPanelState({ type: "new" })}
            className="flex items-center gap-1.5 bg-sg-success/[0.15] text-sg-success rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors hover:brightness-110"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Fornecedor
          </button>
        </div>

        {/* Search */}
        <div className="flex-shrink-0 px-4 pt-3 pb-2">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar fornecedor..."
            className="w-full bg-white/5 border border-sg-border rounded-lg px-3 py-2 text-sg-sm text-sg-text-primary placeholder:text-sg-text-tertiary outline-none focus:border-sg-text-secondary"
          />
        </div>

        {/* Filter buttons */}
        <div className="flex-shrink-0 flex gap-1 px-4 pb-2 border-b border-sg-border-subtle">
          {filterButtons.map((btn) => (
            <button
              key={btn.key}
              onClick={() => setActiveFilter(btn.key)}
              className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                activeFilter === btn.key
                  ? "border-b-2 border-sg-text-primary text-sg-text-primary"
                  : "text-sg-text-tertiary hover:text-sg-text-secondary"
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        {/* Supplier list */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1">
          {isLoading ? (
            <>
              <Skeleton className="h-16 rounded-lg bg-white/[0.06]" />
              <Skeleton className="h-16 rounded-lg bg-white/[0.06]" />
              <Skeleton className="h-16 rounded-lg bg-white/[0.06]" />
            </>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full py-12 gap-2 text-sg-text-tertiary text-center">
              <p className="text-sm">Nenhum fornecedor encontrado</p>
              <p className="text-xs">
                Ajuste o filtro ou cadastre um novo fornecedor.
              </p>
            </div>
          ) : (
            filtered.map((s) => {
              const isSelected =
                panelState.type === "detail" && panelState.id === s.id;
              return (
                <div
                  key={s.id}
                  onClick={() => setPanelState({ type: "detail", id: s.id })}
                  className={`flex items-center justify-between gap-3 rounded-lg px-4 py-3 cursor-pointer transition-colors hover:bg-white/[0.04] ${
                    isSelected ? "bg-white/[0.06]" : ""
                  }`}
                >
                  <div className={`flex-1 min-w-0 ${!s.is_active ? "opacity-50" : ""}`}>
                    <p className="text-sg-base font-semibold truncate text-sg-text-primary">
                      {s.name}
                    </p>
                    {s.contact_name && (
                      <p className="text-sg-sm text-sg-text-tertiary truncate">
                        {s.contact_name}
                      </p>
                    )}
                  </div>
                  <SGBadge
                    label={s.is_active ? "Ativo" : "Inativo"}
                    variant={s.is_active ? "success" : "default"}
                  />
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right panel: form or empty state */}
      <div className="flex-1 min-w-0 flex flex-col">
        {panelState.type === "empty" ? (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-sg-text-tertiary">
            <p className="text-sm">
              Selecione um fornecedor para ver os detalhes
            </p>
          </div>
        ) : (
          <SupplierFormPanel
            key={panelState.type === "detail" ? panelState.id : "new"}
            supplier={
              panelState.type === "new" ? null : (currentSupplier ?? null)
            }
            onCreated={(id) => setPanelState({ type: "detail", id })}
            onBack={() => setPanelState({ type: "empty" })}
          />
        )}
      </div>
    </div>
  );
}
