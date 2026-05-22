import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface InactivateSkuModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  skus: { sku: string; productName: string }[];
  onConfirm: (reason: string | null) => void;
  isLoading?: boolean;
}

const REASONS = [
  "Descontinuado",
  "Fora de Linha",
  "Sazonalidade",
  "Sem Fornecedor",
  "Outro",
] as const;

export function InactivateSkuModal({
  open,
  onOpenChange,
  skus,
  onConfirm,
  isLoading = false,
}: InactivateSkuModalProps) {
  const [reason, setReason] = useState<string>("");
  const [otherText, setOtherText] = useState("");

  // Reset state every time the modal opens -- prevents stale "Outro" text
  useEffect(() => {
    if (open) {
      setReason("");
      setOtherText("");
    }
  }, [open]);

  const isBulk = skus.length > 1;

  const title = isBulk
    ? `Inativar ${skus.length} SKUs?`
    : skus.length === 1
    ? `Inativar SKU ${skus[0].sku} (${skus[0].productName})?`
    : "Inativar SKU?";

  function handleConfirm() {
    let finalReason: string | null = null;
    if (reason === "Outro") {
      finalReason = otherText.trim() || null;
    } else if (reason) {
      finalReason = reason;
    }
    onConfirm(finalReason);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md border bg-sg-surface border-sg-border">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-sg-text-primary">
            {title}
          </DialogTitle>
        </DialogHeader>

        {/* Bulk SKU list */}
        {isBulk && (
          <div className="overflow-y-auto max-h-[120px] rounded-lg border border-sg-border-subtle bg-sg-surface-header p-3 space-y-1">
            {skus.map((s) => (
              <div key={s.sku} className="flex items-center gap-2 text-sg-xs">
                <span className="font-medium text-sg-text-primary">
                  {s.sku}
                </span>
                <span className="truncate text-sg-text-secondary">
                  {s.productName}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Reason dropdown */}
        <div className="space-y-2">
          <p className="text-sg-xs text-sg-text-secondary">
            Motivo (opcional)
          </p>
          <Select value={reason} onValueChange={setReason}>
            <SelectTrigger
              className={cn(
                "h-9 text-sg-xs border bg-sg-surface-header border-sg-border",
                reason ? "text-sg-text-primary" : "text-sg-text-tertiary"
              )}
            >
              <SelectValue placeholder="Selecionar motivo..." />
            </SelectTrigger>
            <SelectContent className="bg-sg-surface-header border-sg-border">
              {REASONS.map((r) => (
                <SelectItem
                  key={r}
                  value={r}
                  className="text-sg-xs cursor-pointer text-sg-text-primary"
                >
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {reason === "Outro" && (
            <input
              type="text"
              placeholder="Descreva o motivo..."
              value={otherText}
              onChange={(e) => setOtherText(e.target.value)}
              className="w-full rounded-md border px-3 py-2 text-sg-xs outline-none bg-sg-surface-header border-sg-border text-sg-text-primary placeholder:text-sg-text-tertiary"
            />
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <button
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            className="rounded-lg border px-4 py-2 text-sg-xs font-medium transition-colors hover:bg-white/5 disabled:opacity-50 border-sg-border text-sg-text-secondary"
          >
            Cancelar
          </button>
          <button
            onClick={handleConfirm}
            disabled={isLoading}
            className="rounded-lg px-4 py-2 text-sg-xs font-medium transition-colors disabled:opacity-50 bg-red-500/20 text-red-400 hover:bg-red-500/30"
          >
            {isLoading ? "Inativando..." : "Inativar"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
