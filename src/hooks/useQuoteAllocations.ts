import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import { toast } from "sonner";

export interface UpsertAllocationPayload {
  process_id: string;
  process_item_id: string;
  supplier_id: string;
  allocated_quantity: number;
  final_price: number | null;
}

/**
 * Upserts an allocation record into sg_quote_allocations.
 * Uses onConflict "process_item_id,supplier_id" to overwrite existing allocations
 * for the same item+supplier combination without creating duplicates.
 *
 * IMPORTANT: status is always hardcoded to "allocated".
 * "accepted"/"rejected"/"counter_proposal" are response statuses, NOT allocation statuses.
 */
export function useUpsertAllocation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: UpsertAllocationPayload) => {
      // Check if allocation already exists for this item+supplier
      const { data: existing, error: selectErr } = await supabaseSG
        .from("sg_quote_allocations")
        .select("id")
        .eq("process_item_id", payload.process_item_id)
        .eq("supplier_id", payload.supplier_id)
        .maybeSingle();
      if (selectErr) throw selectErr;

      if (existing) {
        // Update existing allocation
        const { error } = await supabaseSG
          .from("sg_quote_allocations")
          .update({
            allocated_quantity: payload.allocated_quantity,
            final_price: payload.final_price,
            status: "allocated" as const,
          })
          .eq("id", existing.id);
        if (error) throw error;
      } else {
        // Insert new allocation
        const { error } = await supabaseSG
          .from("sg_quote_allocations")
          .insert({
            ...payload,
            status: "allocated" as const,
            created_at: new Date().toISOString(),
          });
        if (error) throw error;
      }
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({
        queryKey: ["sg-quote-allocations", vars.process_id],
      });
      toast.success("Alocacao salva");
    },
    onError: (err) => {
      console.error("Allocation error:", err);
      toast.error(`Erro ao salvar alocacao: ${(err as Error).message}`);
    },
  });
}
