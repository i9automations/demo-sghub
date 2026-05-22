import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { SGQuoteInvitation } from "@/lib/sg-types";
import { generateInvitationPassword } from "@/utils/generateInvitationPassword";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CreateInvitationPayload {
  process_id: string;
  supplier_id: string;
  process_item_ids: string[];
}

export interface InvitationCreatedResult {
  invitation_id: string;
  plain_password: string;
  portal_url: string;
}

/**
 * Extended invitation row with joined supplier and invitation items.
 * PostgREST returns nested objects for foreign table joins.
 */
export type InvitationWithRelations = SGQuoteInvitation & {
  sg_suppliers: { name: string } | null;
  sg_quote_invitation_items: { id: string }[];
};

// ---------------------------------------------------------------------------
// useInvitations — query hook
// ---------------------------------------------------------------------------

/**
 * Fetches all invitations for a given process, including supplier name and
 * invitation item count (for display in the admin InvitationPanel).
 *
 * Disabled when `processId` is null (no process selected).
 */
export function useInvitations(processId: string | null) {
  return useQuery<InvitationWithRelations[]>({
    queryKey: ["sg-quote-invitations", processId],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_quote_invitations")
        .select(
          "id, supplier_id, created_at, sg_suppliers(name), sg_quote_invitation_items(id)"
        )
        .eq("process_id", processId!)
        .order("created_at");

      if (error) throw error;
      return (data ?? []) as InvitationWithRelations[];
    },
    enabled: processId !== null,
    staleTime: 2 * 60 * 1000,
  });
}

// ---------------------------------------------------------------------------
// useCreateInvitation — mutation hook
// ---------------------------------------------------------------------------

/**
 * Creates a new supplier invitation for a process.
 *
 * Steps:
 * 1. Generate a random 32-char hex plain password and its SHA-256 hash.
 * 2. Insert into `sg_quote_invitations` with the hash stored (never plain).
 * 3. Insert rows into `sg_quote_invitation_items` for each selected item.
 * 4. Return the invitation_id, plain password, and copyable portal URL.
 *
 * The plain password is returned ONCE from this mutation. The caller must
 * display it immediately and clear it after the admin copies the URL.
 */
export function useDeleteInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (invitationId: string) => {
      // Delete dependent rows first, then the invitation itself
      await supabaseSG
        .from("sg_quote_responses")
        .delete()
        .eq("invitation_id", invitationId);

      await supabaseSG
        .from("sg_quote_invitation_items")
        .delete()
        .eq("invitation_id", invitationId);

      const { error } = await supabaseSG
        .from("sg_quote_invitations")
        .delete()
        .eq("id", invitationId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-invitations"] });
    },
    onError: () => {
      toast.error("Erro ao excluir convite. Tente novamente.");
    },
  });
}

// ---------------------------------------------------------------------------
// useCreateInvitation — mutation hook
// ---------------------------------------------------------------------------

export function useCreateInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (
      payload: CreateInvitationPayload
    ): Promise<InvitationCreatedResult> => {
      const { plain, hash } = await generateInvitationPassword();

      // 1. Insert the invitation row with the hashed password
      const { data: inv, error: invErr } = await supabaseSG
        .from("sg_quote_invitations")
        .insert({
          process_id: payload.process_id,
          supplier_id: payload.supplier_id,
          access_password: hash,
        })
        .select("id")
        .single();

      if (invErr) throw invErr;

      // 2. Insert invitation items (one row per selected process item)
      const items = payload.process_item_ids.map((process_item_id) => ({
        invitation_id: inv.id,
        process_item_id,
      }));

      const { error: itemsErr } = await supabaseSG
        .from("sg_quote_invitation_items")
        .insert(items);

      if (itemsErr) throw itemsErr;

      // 3. Auto-update process status to "quoting" if still "open"
      const { data: process } = await supabaseSG
        .from("sg_quote_processes")
        .select("status")
        .eq("id", payload.process_id)
        .single();

      if (process?.status === "open") {
        await supabaseSG
          .from("sg_quote_processes")
          .update({ status: "quoting", updated_at: new Date().toISOString() })
          .eq("id", payload.process_id);
      }

      // 4. Build the portal URL with the plain password as a query param
      const portal_url = `${window.location.origin}/supplier?pw=${plain}`;

      return {
        invitation_id: inv.id,
        plain_password: plain,
        portal_url,
      };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-quote-invitations"] });
      queryClient.invalidateQueries({ queryKey: ["sg-quote-processes"] });
    },
    onError: () => {
      toast.error("Erro ao criar convite. Tente novamente.");
    },
  });
}
