import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { MetaCreative, MetaCreativeSku } from "@/lib/sg-types";

const PAGE_SIZE = 1000;

async function fetchAll<T>(table: string, select: string): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabaseSG
      .from(table)
      .select(select)
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

export function useMetaCreatives() {
  return useQuery<MetaCreative[]>({
    queryKey: ["sg-meta-creatives"],
    queryFn: () =>
      fetchAll<MetaCreative>(
        "meta_creatives",
        "id, account_id, name, title, body, call_to_action_type, link_url, image_url, video_id, video_url, thumbnail_url, product_category"
      ),
    staleTime: 15 * 60 * 1000,
  });
}

export function useMetaCreativeSkus() {
  return useQuery<MetaCreativeSku[]>({
    queryKey: ["sg-meta-creative-skus"],
    queryFn: () =>
      fetchAll<MetaCreativeSku>(
        "meta_creative_sku",
        "id, creative_id, sku, weight, notes"
      ),
    staleTime: 15 * 60 * 1000,
  });
}

export function useLinkCreativeSku() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: { creative_id: string; sku: string; weight?: number; notes?: string }) => {
      const { error } = await supabaseSG.from("meta_creative_sku").upsert(
        {
          creative_id: params.creative_id,
          sku: params.sku,
          weight: params.weight ?? 1.0,
          notes: params.notes || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "creative_id,sku" }
      );
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-meta-creative-skus"] });
    },
  });
}

export function useUnlinkCreativeSku() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: { creative_id: string; sku: string }) => {
      const { error } = await supabaseSG
        .from("meta_creative_sku")
        .delete()
        .eq("creative_id", params.creative_id)
        .eq("sku", params.sku);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-meta-creative-skus"] });
    },
  });
}
