import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";

export type StockType = "physical" | "virtual" | "fictional";

export interface SkuStatus {
  sku: string;
  is_active: boolean;
  deactivated_at: string | null;
  reason: string | null;
  stock_type: StockType;
}

export type SkuStatusMap = Map<string, SkuStatus>;

/**
 * Fetches the sg_sku_status table and returns a Map<sku, SkuStatus>.
 * SKUs absent from the table are treated as active by convention.
 */
export function useSkuStatus() {
  return useQuery<SkuStatusMap>({
    queryKey: ["sg-sku-status"],
    queryFn: async () => {
      // Supabase default limit is 1000 rows — paginate to fetch all
      const allData: any[] = [];
      const pageSize = 1000;
      let from = 0;
      while (true) {
        const { data, error } = await supabaseSG
          .from("sg_sku_status")
          .select("sku, is_active, deactivated_at, reason, stock_type")
          .range(from, from + pageSize - 1);
        if (error) throw error;
        allData.push(...(data || []));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      const map: SkuStatusMap = new Map();
      for (const row of allData) {
        map.set(row.sku, {
          sku: row.sku,
          is_active: row.is_active,
          deactivated_at: row.deactivated_at ?? null,
          reason: row.reason ?? null,
          stock_type: row.stock_type ?? "physical",
        });
      }
      return map;
    },
    staleTime: 5 * 60 * 1000,
  });
}

interface UpsertSkuStatusPayload {
  sku: string;
  is_active: boolean;
  deactivated_at: string | null;
  reason: string | null;
  updated_at: string;
}

/**
 * Mutation to activate or deactivate SKUs via Supabase upsert.
 * Invalidates sku-status and stock caches on success.
 */
export function useUpsertSkuStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (rows: UpsertSkuStatusPayload[]) => {
      const { error } = await supabaseSG
        .from("sg_sku_status")
        .upsert(rows, { onConflict: "sku" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-status"] });
      queryClient.invalidateQueries({ queryKey: ["sg-ml-stock"] });
      queryClient.invalidateQueries({ queryKey: ["sg-bling-stock"] });
    },
    onError: (err: Error) => {
      console.error("[SkuStatus] Upsert error:", err);
      toast.error("Erro ao atualizar status do SKU");
    },
  });
}

/**
 * Mutation to update the stock_type for one or more SKUs.
 */
export function useUpdateStockType() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (rows: { sku: string; stock_type: StockType }[]) => {
      const now = new Date().toISOString();
      const { error } = await supabaseSG
        .from("sg_sku_status")
        .upsert(
          rows.map((r) => ({ sku: r.sku, stock_type: r.stock_type, is_active: true, updated_at: now })),
          { onConflict: "sku" }
        );
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-status"] });
    },
    onError: (err: Error) => {
      console.error("[SkuStatus] StockType update error:", err);
      toast.error("Erro ao atualizar tipo de estoque");
    },
  });
}
