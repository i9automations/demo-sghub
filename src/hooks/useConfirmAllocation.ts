import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { SGQuoteAllocation } from "@/lib/sg-types";

interface ConfirmAllocationPayload {
  allocation: SGQuoteAllocation;
  processName: string;
  supplierName: string;
  sku: string;
  expectedAt: string;
}

/**
 * Confirms a quote allocation by:
 * 1. Inserting a new PO in sg_purchase_orders (awaits the returned id)
 * 2. Updating the allocation FK purchase_order_id and status to "confirmed"
 *
 * The PO insert MUST complete before the FK update — never the reverse.
 * If PO insert fails, the allocation update is NOT attempted.
 */
export function useConfirmAllocation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (vars: ConfirmAllocationPayload) => {
      const { allocation, processName, supplierName, expectedAt } = vars;
      const now = new Date().toISOString();

      // Step 1: Insert PO — await id before updating allocation FK
      const { data: po, error: poError } = await supabaseSG
        .from("sg_purchase_orders")
        .insert({
          name: `${processName} — ${supplierName}`,
          expected_at: expectedAt,
          notes: `Gerado via QuoteFlow (alocacao ${allocation.id})`,
          status: "pending",
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();

      if (poError) throw poError;

      // Step 2: Update allocation FK — only after PO id is available
      const { error: allocError } = await supabaseSG
        .from("sg_quote_allocations")
        .update({ purchase_order_id: po.id, status: "confirmed" })
        .eq("id", allocation.id);

      if (allocError) throw allocError;

      return po;
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({
        queryKey: ["sg-quote-allocations-detail", vars.allocation.process_id],
      });
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
      toast.success("Alocacao confirmada e pedido criado");
    },
    onError: () => {
      toast.error("Erro ao confirmar alocacao");
    },
  });
}
