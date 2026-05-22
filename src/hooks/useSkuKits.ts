import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { SkuKit, SkuKitComponent } from "@/lib/sg-types";

// ── useSkuKits ────────────────────────────────────────────────

/**
 * Fetches all kits with their components via PostgREST embedding.
 */
export function useSkuKits(enabled: boolean = true) {
  return useQuery<SkuKit[]>({
    queryKey: ["sg-sku-kits"],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_sku_kits")
        .select(
          "id, kit_sku, kit_name, is_active, created_at, updated_at, " +
          "components:sg_kit_components(id, kit_id, parent_sku, quantity, created_at)"
        )
        .order("kit_sku");

      if (error) throw error;

      return (data || []).map((k: any) => ({
        id: k.id,
        kit_sku: k.kit_sku,
        kit_name: k.kit_name,
        is_active: k.is_active,
        created_at: k.created_at,
        updated_at: k.updated_at,
        components: (k.components || []).map((c: any) => ({
          id: c.id,
          kit_id: c.kit_id,
          parent_sku: c.parent_sku,
          quantity: Number(c.quantity),
          created_at: c.created_at,
        })),
      }));
    },
    enabled,
    staleTime: 60 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
  });
}

// ── useCreateKit ──────────────────────────────────────────────

interface CreateKitPayload {
  kit_sku: string;
  kit_name: string;
  components: { parent_sku: string; quantity: number }[];
}

export function useCreateKit() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateKitPayload) => {
      const now = new Date().toISOString();

      const { data: kit, error: kitError } = await supabaseSG
        .from("sg_sku_kits")
        .insert({
          kit_sku: payload.kit_sku,
          kit_name: payload.kit_name,
          is_active: true,
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();

      if (kitError) throw kitError;

      if (payload.components.length > 0) {
        const { error: compError } = await supabaseSG
          .from("sg_kit_components")
          .insert(
            payload.components.map((c) => ({
              kit_id: kit.id,
              parent_sku: c.parent_sku,
              quantity: c.quantity,
              created_at: now,
            }))
          );
        if (compError) throw compError;
      }

      return kit;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-kits"] });
    },
    onError: (err: Error) => {
      console.error("[SkuKits] Create error:", err);
      toast.error("Erro ao criar kit");
    },
  });
}

// ── useUpdateKit ──────────────────────────────────────────────

interface UpdateKitPayload {
  kitId: string;
  kit_sku: string;
  kit_name: string;
  components: { parent_sku: string; quantity: number }[];
}

export function useUpdateKit() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: UpdateKitPayload) => {
      const now = new Date().toISOString();

      const { error: headerError } = await supabaseSG
        .from("sg_sku_kits")
        .update({
          kit_sku: payload.kit_sku,
          kit_name: payload.kit_name,
          updated_at: now,
        })
        .eq("id", payload.kitId);

      if (headerError) throw headerError;

      // Delete-then-insert components
      const { error: deleteError } = await supabaseSG
        .from("sg_kit_components")
        .delete()
        .eq("kit_id", payload.kitId);

      if (deleteError) throw deleteError;

      if (payload.components.length > 0) {
        const { error: insertError } = await supabaseSG
          .from("sg_kit_components")
          .insert(
            payload.components.map((c) => ({
              kit_id: payload.kitId,
              parent_sku: c.parent_sku,
              quantity: c.quantity,
              created_at: now,
            }))
          );
        if (insertError) throw insertError;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-kits"] });
    },
    onError: (err: Error) => {
      console.error("[SkuKits] Update error:", err);
      toast.error("Erro ao atualizar kit");
    },
  });
}

// ── useDeleteKit ──────────────────────────────────────────────

export function useDeleteKit() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (kitId: string) => {
      const { error: compErr } = await supabaseSG
        .from("sg_kit_components")
        .delete()
        .eq("kit_id", kitId);
      if (compErr) throw compErr;

      const { error } = await supabaseSG
        .from("sg_sku_kits")
        .delete()
        .eq("id", kitId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-kits"] });
    },
    onError: (err: Error) => {
      console.error("[SkuKits] Delete error:", err);
      toast.error("Erro ao excluir kit");
    },
  });
}

// ── useToggleKit ──────────────────────────────────────────────

export function useToggleKit() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ kitId, is_active }: { kitId: string; is_active: boolean }) => {
      const { error } = await supabaseSG
        .from("sg_sku_kits")
        .update({ is_active, updated_at: new Date().toISOString() })
        .eq("id", kitId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-kits"] });
    },
    onError: (err: Error) => {
      console.error("[SkuKits] Toggle error:", err);
      toast.error("Erro ao atualizar status do kit");
    },
  });
}
