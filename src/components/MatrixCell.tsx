import { useState, useCallback, useEffect } from "react";
import { X } from "lucide-react";
import { SGBadge } from "@/components/sg/SGBadge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { SGQuoteResponse, SGQuoteAllocation } from "@/lib/sg-types";
import type { UpsertAllocationPayload } from "@/hooks/useQuoteAllocations";

interface MatrixCellProps {
  invitation: { id: string; supplier_id: string; supplier_name: string };
  processItem: { id: string; sku: string; quantity: number };
  response: SGQuoteResponse | null;
  allocation: SGQuoteAllocation | null;
  isMinPrice: boolean;
  processId: string;
  onSave: (payload: UpsertAllocationPayload) => void;
  exchangeRate?: number | null;
}

interface Draft {
  price: string;
  quantity: string;
}

const STATUS_BADGE: Record<
  SGQuoteResponse["status"],
  { label: string; variant: "success" | "danger" | "warning" }
> = {
  accepted: { label: "Aceito", variant: "success" },
  rejected: { label: "Recusado", variant: "danger" },
  counter_proposal: { label: "Contraposta", variant: "warning" },
};

export function MatrixCell({
  invitation,
  processItem,
  response,
  allocation,
  isMinPrice,
  processId,
  onSave,
  exchangeRate,
}: MatrixCellProps) {
  const [editing, setEditing] = useState<boolean>(false);
  const [draft, setDraft] = useState<Draft>({ price: "", quantity: "" });
  const [quantityError, setQuantityError] = useState<string>("");

  // Reset edit state when response/allocation changes externally
  useEffect(() => {
    if (!editing) return;
    // keep draft as-is while editing
  }, [editing]);

  const startEdit = useCallback(() => {
    setDraft({
      price:
        allocation?.final_price?.toString() ??
        response?.proposed_price?.toString() ??
        "",
      quantity: allocation?.allocated_quantity?.toString() ?? "",
    });
    setQuantityError("");
    setEditing(true);
  }, [allocation, response]);

  const cancelEdit = useCallback(() => {
    setEditing(false);
    setQuantityError("");
  }, []);

  const handleSave = useCallback(() => {
    const price = parseFloat(draft.price) || null;
    const quantity = parseInt(draft.quantity) || 0;

    if (quantity <= 0) {
      setQuantityError("Informe uma quantidade maior que zero");
      return;
    }

    if (response?.available_qty != null && quantity > response.available_qty) {
      setQuantityError(`Maximo disponivel: ${response.available_qty}`);
      return;
    }

    onSave({
      process_id: processId,
      process_item_id: processItem.id,
      supplier_id: invitation.supplier_id,
      allocated_quantity: quantity,
      final_price: price,
    });

    setEditing(false);
    setQuantityError("");
  }, [draft, processId, processItem.id, invitation.supplier_id, onSave]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleSave();
      }
      if (e.key === "Escape") {
        cancelEdit();
      }
    },
    [handleSave, cancelEdit]
  );

  // ── No response: empty cell ────────────────────────────────────────────────
  if (!response && !editing) {
    return (
      <td className="px-3 py-2 text-white/20 text-center text-[length:var(--sg-text-xs)]">
        —
      </td>
    );
  }

  // ── Edit mode ──────────────────────────────────────────────────────────────
  if (editing) {
    return (
      <td className="p-2 bg-white/5 border border-white/20 rounded-lg min-w-[160px]">
        <div className="flex flex-col gap-1.5">
          <div>
            <p className="text-[length:var(--sg-text-xs)] text-white/40 mb-0.5">
              Preco final (US$)
            </p>
            <input
              type="number"
              step="0.01"
              value={draft.price}
              onChange={(e) => setDraft((d) => ({ ...d, price: e.target.value }))}
              onKeyDown={handleKeyDown}
              className="w-full rounded-lg border px-3 py-1.5 text-sm outline-none bg-[#1c1c1c] border-white/10 text-white"
              autoFocus
            />
          </div>
          <div>
            <p className="text-[length:var(--sg-text-xs)] text-white/40 mb-0.5">
              Qtd alocada
            </p>
            <input
              type="number"
              value={draft.quantity}
              onChange={(e) => {
                setDraft((d) => ({ ...d, quantity: e.target.value }));
                setQuantityError("");
              }}
              onKeyDown={handleKeyDown}
              className="w-full rounded-lg border px-3 py-1.5 text-sm outline-none bg-[#1c1c1c] border-white/10 text-white"
            />
            {quantityError && (
              <p className="text-[length:var(--sg-text-xs)] text-[var(--sg-danger)] mt-0.5">
                {quantityError}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <button
              onClick={handleSave}
              className="text-[length:var(--sg-text-xs)] font-semibold text-emerald-300 hover:text-emerald-200"
            >
              Salvar
            </button>
            <button
              onClick={cancelEdit}
              aria-label="Cancelar edicao"
              className="text-[length:var(--sg-text-xs)] text-white/40 hover:text-white/60"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </td>
    );
  }

  // ── Read mode ──────────────────────────────────────────────────────────────
  const displayPrice =
    allocation?.final_price ?? response?.proposed_price ?? null;
  const badge = response ? STATUS_BADGE[response.status] : null;

  const tdClassName = [
    "px-3 py-2 hover:bg-white/5 cursor-pointer transition-colors",
    isMinPrice ? "ring-1 ring-emerald-400/40 bg-emerald-400/5" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const cellContent = (
    <td className={tdClassName} onClick={startEdit}>
      <div className="flex flex-col gap-0.5 min-w-[120px]">
        <span className="text-[length:var(--sg-text-sm)] text-white/80">
          {displayPrice !== null
            ? `US$ ${displayPrice.toFixed(2)}`
            : "—"}
        </span>
        {displayPrice !== null && exchangeRate && (
          <span className="text-[length:var(--sg-text-xs)] text-white/30">
            R$ {(displayPrice * exchangeRate).toFixed(2).replace(".", ",")}
          </span>
        )}
        {response?.available_qty != null && response.available_qty < processItem.quantity && (
          <span className="text-[length:var(--sg-text-xs)] text-amber-400/80">
            Disponível: {response.available_qty}/{processItem.quantity}
          </span>
        )}
        <div className="flex items-center gap-1.5 flex-wrap">
          {badge && <SGBadge label={badge.label} variant={badge.variant} />}
          {response?.has_sample && (
            <SGBadge label="Sample" variant="info" />
          )}
        </div>
      </div>
    </td>
  );

  if (isMinPrice) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{cellContent}</TooltipTrigger>
        <TooltipContent>
          <span className="text-xs">Menor preco</span>
        </TooltipContent>
      </Tooltip>
    );
  }

  return cellContent;
}
