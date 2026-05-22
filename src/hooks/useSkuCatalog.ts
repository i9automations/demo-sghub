import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";

export interface SkuCatalogEntry {
  sku: string;
  details: string | null;
}

/**
 * Fetches all SKU catalog entries (descriptions).
 * Returns a Map<sku, details> for O(1) lookups.
 */
export function useSkuCatalog() {
  return useQuery({
    queryKey: ["sg-sku-catalog"],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_sku_catalog")
        .select("sku, details");

      if (error) throw error;

      const map = new Map<string, string>();
      for (const row of data ?? []) {
        if (row.details) map.set(row.sku, row.details);
      }
      return map;
    },
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * Upserts a SKU catalog entry (create or update description).
 */
export function useUpsertSkuCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sku, details }: { sku: string; details: string }) => {
      const { error } = await supabaseSG
        .from("sg_sku_catalog")
        .upsert({ sku, details, updated_at: new Date().toISOString() }, { onConflict: "sku" });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sg-sku-catalog"] });
    },
  });
}
