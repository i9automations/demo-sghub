import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";

export interface SkuCategoryRow {
  sku: string;
  categoria: string;
  subcategoria: string;
}

export type SkuCategoryMap = Map<string, { categoria: string; subcategoria: string }>;

export function resolveSkuCategory(
  categoryMap: SkuCategoryMap,
  sku: string,
  childToParentMap?: Map<string, string>,
) {
  const direct = categoryMap.get(sku);
  if (direct) return direct;

  const parentSku = childToParentMap?.get(sku);
  return parentSku ? categoryMap.get(parentSku) : undefined;
}

export function useSkuCategories(enabled: boolean = true) {
  return useQuery<{ rows: SkuCategoryRow[]; map: SkuCategoryMap }>({
    queryKey: ["sg-sku-categories"],
    queryFn: async () => {
      const allData: SkuCategoryRow[] = [];
      const pageSize = 1000;
      let from = 0;
      while (true) {
        const { data, error } = await supabaseSG
          .from("sg_sku_categories")
          .select("sku, categoria, subcategoria")
          .range(from, from + pageSize - 1);
        if (error) throw error;
        allData.push(...((data || []) as SkuCategoryRow[]));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      const map: SkuCategoryMap = new Map();
      for (const row of allData) {
        map.set(row.sku, { categoria: row.categoria, subcategoria: row.subcategoria });
      }
      return { rows: allData, map };
    },
    enabled,
    staleTime: 60 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
  });
}

// Subcategoria → Categoria mapping (single source of truth)
export const SUBCATEGORIA_TO_CATEGORIA: Record<string, string> = {
  "Relógio Feminino": "RELÓGIOS",
  "Relógio Masculino": "RELÓGIOS",
  "Vintage": "RELÓGIOS",
  "Lançamento Feminino": "RELÓGIOS",
  "Lançamento Masculino": "RELÓGIOS",
  "Óculos de sol": "ÓCULOS",
  "Óculos de Grau": "ÓCULOS",
  "Lente de grau": "ÓCULOS",
  "Semijoia Feminina": "SEMIJOIAS",
  "Semijoia Masculina": "SEMIJOIAS",
  "Semijoia Personalizada": "SEMIJOIAS",
  "Oferta Oculta": "OFERTA OCULTA",
  "Presente": "OUTROS",
  "Porta Relógio": "OUTROS",
  "Relógio Infantil": "OUTROS",
};

export const ALL_SUBCATEGORIAS = Object.keys(SUBCATEGORIA_TO_CATEGORIA);

export function useUpsertSkuCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rows: { sku: string; categoria: string; subcategoria: string }[]) => {
      const { error } = await supabaseSG
        .from("sg_sku_categories")
        .upsert(rows, { onConflict: "sku" });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sg-sku-categories"] }),
  });
}

export function useDeleteSkuCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (sku: string) => {
      const { error } = await supabaseSG
        .from("sg_sku_categories")
        .delete()
        .eq("sku", sku);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sg-sku-categories"] }),
  });
}
