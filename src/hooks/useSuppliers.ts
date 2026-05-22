import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { SGSupplier } from "@/lib/sg-types";

/**
 * Fetches all suppliers ordered by name.
 */
export function useSuppliers() {
  return useQuery<SGSupplier[]>({
    queryKey: ["sg-suppliers"],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_suppliers")
        .select("*")
        .order("name");

      if (error) throw error;
      return (data || []) as SGSupplier[];
    },
    staleTime: 2 * 60 * 1000,
  });
}

interface CreateSupplierPayload {
  name: string;
  contact_name?: string | null;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
}

/**
 * Creates a new supplier. Returns the created row.
 */
export function useCreateSupplier() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateSupplierPayload) => {
      const now = new Date().toISOString();

      const { data, error } = await supabaseSG
        .from("sg_suppliers")
        .insert({
          name: payload.name,
          contact_name: payload.contact_name ?? null,
          email: payload.email ?? null,
          phone: payload.phone ?? null,
          notes: payload.notes ?? null,
          is_active: true,
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();

      if (error) throw error;
      return data as SGSupplier;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-suppliers"] });
    },
    onError: (err: Error) => {
      console.error("[Suppliers] Create error:", err);
      toast.error("Erro ao criar fornecedor");
    },
  });
}

interface UpdateSupplierPayload {
  id: string;
  name?: string;
  contact_name?: string | null;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
  is_active?: boolean;
}

/**
 * Updates supplier fields. Automatically updates updated_at.
 */
export function useUpdateSupplier() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, ...fields }: UpdateSupplierPayload) => {
      const now = new Date().toISOString();

      const { error } = await supabaseSG
        .from("sg_suppliers")
        .update({ ...fields, updated_at: now })
        .eq("id", id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-suppliers"] });
    },
    onError: (err: Error) => {
      console.error("[Suppliers] Update error:", err);
      toast.error("Erro ao atualizar fornecedor");
    },
  });
}

/**
 * Toggles the is_active status of a supplier.
 */
export function useToggleSupplierActive() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      const now = new Date().toISOString();

      const { error } = await supabaseSG
        .from("sg_suppliers")
        .update({ is_active, updated_at: now })
        .eq("id", id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-suppliers"] });
    },
    onError: (err: Error) => {
      console.error("[Suppliers] Toggle active error:", err);
      toast.error("Erro ao alterar status do fornecedor");
    },
  });
}
