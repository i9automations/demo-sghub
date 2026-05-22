import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { SGQuoteProcessItem } from "@/lib/sg-types";

/**
 * Fetches all items for a given quote process, ordered by creation date.
 * Disabled when processId is null.
 *
 * NOTE: Never delete all items for a process at once — sg_quote_invitation_items
 * has a FK dependency on sg_quote_process_items (Phase 13).
 */
export function useQuoteProcessItems(processId: string | null) {
  return useQuery<SGQuoteProcessItem[]>({
    queryKey: ["sg-quote-process-items", processId],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_quote_process_items")
        .select("*")
        .eq("process_id", processId!)
        .order("created_at");

      if (error) throw error;
      return (data || []) as SGQuoteProcessItem[];
    },
    enabled: processId !== null,
    staleTime: 2 * 60 * 1000,
  });
}

interface CreateProcessItemPayload {
  process_id: string;
  sku: string;
  quantity: number;
  bath_type?: string | null;
  tool_type?: string | null;
  is_sample?: boolean;
  notes?: string | null;
  image_url?: string | null;
}

/**
 * Adds a single item to a quote process. Returns the created row.
 */
export function useCreateProcessItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateProcessItemPayload) => {
      const now = new Date().toISOString();

      const { data, error } = await supabaseSG
        .from("sg_quote_process_items")
        .insert({
          process_id: payload.process_id,
          sku: payload.sku,
          quantity: payload.quantity,
          bath_type: payload.bath_type ?? null,
          tool_type: payload.tool_type ?? null,
          is_sample: payload.is_sample ?? false,
          notes: payload.notes ?? null,
          image_url: payload.image_url ?? null,
          created_at: now,
        })
        .select()
        .single();

      if (error) throw error;
      return data as SGQuoteProcessItem;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-process-items", variables.process_id] });
    },
    onError: (err: Error) => {
      console.error("[ProcessItems] Create error:", err);
      toast.error("Erro ao adicionar produto");
    },
  });
}

interface BulkCreatePayload {
  process_id: string;
  items: Array<{
    sku: string;
    quantity: number;
    bath_type?: string | null;
    tool_type?: string | null;
    is_sample?: boolean;
  }>;
}

/**
 * Bulk-inserts multiple items into a quote process.
 * Use for CSV import — avoids N+1 insert calls.
 */
export function useBulkCreateProcessItems() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: BulkCreatePayload) => {
      const now = new Date().toISOString();

      const rows = payload.items.map((item) => ({
        process_id: payload.process_id,
        sku: item.sku,
        quantity: item.quantity,
        bath_type: item.bath_type ?? null,
        tool_type: item.tool_type ?? null,
        is_sample: item.is_sample ?? false,
        notes: null,
        created_at: now,
      }));

      const { error } = await supabaseSG
        .from("sg_quote_process_items")
        .insert(rows);

      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-process-items", variables.process_id] });
    },
    onError: (err: Error) => {
      console.error("[ProcessItems] Bulk create error:", err);
      toast.error("Erro ao importar produtos");
    },
  });
}

/**
 * Updates a single field on a process item (e.g. tool_type).
 */
export function useUpdateProcessItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, process_id, ...fields }: { id: string; process_id: string; [key: string]: unknown }) => {
      const { id: _id, process_id: _pid, ...updateFields } = { id, process_id, ...fields };
      const { error } = await supabaseSG
        .from("sg_quote_process_items")
        .update(updateFields)
        .eq("id", id);

      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-process-items", variables.process_id] });
    },
    onError: (err: Error) => {
      console.error("[ProcessItems] Update error:", err);
      toast.error("Erro ao atualizar produto");
    },
  });
}

/**
 * Deletes a single item from a quote process by its ID.
 *
 * IMPORTANT: Do NOT delete all items for a process at once.
 * sg_quote_invitation_items has a FK dependency on individual process items.
 */
export function useDeleteProcessItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id }: { id: string; process_id: string }) => {
      const { error } = await supabaseSG
        .from("sg_quote_process_items")
        .delete()
        .eq("id", id);

      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-process-items", variables.process_id] });
    },
    onError: (err: Error) => {
      console.error("[ProcessItems] Delete error:", err);
      toast.error("Erro ao remover produto");
    },
  });
}
