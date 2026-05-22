import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { SGQuoteProcess } from "@/lib/sg-types";

/**
 * Fetches all quote processes ordered by creation date (newest first).
 */
export function useQuoteProcesses() {
  return useQuery<SGQuoteProcess[]>({
    queryKey: ["sg-quote-processes"],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_quote_processes")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) throw error;
      return (data || []) as SGQuoteProcess[];
    },
    staleTime: 2 * 60 * 1000,
  });
}

interface CreateQuoteProcessPayload {
  name: string;
  status?: SGQuoteProcess["status"];
  notes?: string | null;
}

/**
 * Creates a new quote process. Returns the created row.
 */
export function useCreateQuoteProcess() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateQuoteProcessPayload) => {
      const now = new Date().toISOString();

      const { data, error } = await supabaseSG
        .from("sg_quote_processes")
        .insert({
          name: payload.name,
          status: payload.status ?? "open",
          notes: payload.notes ?? null,
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();

      if (error) throw error;
      return data as SGQuoteProcess;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-processes"] });
    },
    onError: (err: Error) => {
      console.error("[QuoteProcesses] Create error:", err);
      toast.error("Erro ao criar processo");
    },
  });
}

/**
 * Deletes a quote process and its dependent rows (items, invitations, etc.)
 */
export function useDeleteQuoteProcess() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      // Delete dependent rows first (invitation items → invitations → process items)
      // Then delete the process itself
      const { data: invitations } = await supabaseSG
        .from("sg_quote_invitations")
        .select("id")
        .eq("process_id", id);

      if (invitations && invitations.length > 0) {
        const invIds = invitations.map((inv) => inv.id);

        await supabaseSG
          .from("sg_quote_responses")
          .delete()
          .in("invitation_id", invIds);

        await supabaseSG
          .from("sg_quote_invitation_items")
          .delete()
          .in("invitation_id", invIds);

        await supabaseSG
          .from("sg_quote_invitations")
          .delete()
          .eq("process_id", id);
      }

      // Delete payments linked to allocations of this process
      const { data: allocations } = await supabaseSG
        .from("sg_quote_allocations")
        .select("id")
        .eq("process_id", id);

      if (allocations && allocations.length > 0) {
        const allocIds = allocations.map((a) => a.id);
        await supabaseSG
          .from("sg_quote_payments")
          .delete()
          .in("allocation_id", allocIds);
      }

      await supabaseSG
        .from("sg_quote_allocations")
        .delete()
        .eq("process_id", id);

      await supabaseSG
        .from("sg_quote_process_items")
        .delete()
        .eq("process_id", id);

      const { error } = await supabaseSG
        .from("sg_quote_processes")
        .delete()
        .eq("id", id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-processes"] });
    },
    onError: (err: Error) => {
      console.error("[QuoteProcesses] Delete error:", err);
      toast.error("Erro ao excluir processo");
    },
  });
}

interface UpdateQuoteProcessPayload {
  id: string;
  name?: string;
  status?: SGQuoteProcess["status"];
  notes?: string | null;
}

/**
 * Updates quote process fields. Automatically updates updated_at.
 */
export function useUpdateQuoteProcess() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, ...fields }: UpdateQuoteProcessPayload) => {
      const now = new Date().toISOString();

      const { error } = await supabaseSG
        .from("sg_quote_processes")
        .update({ ...fields, updated_at: now })
        .eq("id", id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-processes"] });
    },
    onError: (err: Error) => {
      console.error("[QuoteProcesses] Update error:", err);
      toast.error("Erro ao atualizar processo");
    },
  });
}
