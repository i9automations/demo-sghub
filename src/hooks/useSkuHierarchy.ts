import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { SkuHierarchyRow } from "@/lib/sg-types";

// ── Types ────────────────────────────────────────────────────────

export interface HierarchyParent {
  parentSku: string;
  parentName: string;
  children: string[]; // child_sku array
  updatedAt: string;
}

export type HierarchyMap = Map<string, HierarchyParent>; // keyed by parent_sku
export type ChildToParentMap = Map<string, string>; // child_sku → parent_sku

// ── useSkuHierarchy ──────────────────────────────────────────────

/**
 * Fetches all rows from sg_sku_hierarchy and returns structured maps for
 * StockTable grouping (hierarchyMap, childToParentMap) and config page list (parents).
 */
export function useSkuHierarchy(enabled: boolean = true) {
  return useQuery<{
    rows: SkuHierarchyRow[];
    hierarchyMap: HierarchyMap;
    childToParentMap: ChildToParentMap;
    parents: HierarchyParent[];
  }>({
    queryKey: ["sg-sku-hierarchy"],
    queryFn: async () => {
      // Supabase default limit is 1000 rows — paginate to fetch all
      const allData: SkuHierarchyRow[] = [];
      const pageSize = 1000;
      let from = 0;
      while (true) {
        const { data, error } = await supabaseSG
          .from("sg_sku_hierarchy")
          .select("*")
          .order("parent_sku")
          .range(from, from + pageSize - 1);
        if (error) throw error;
        allData.push(...((data || []) as SkuHierarchyRow[]));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      const rows = allData;

      const hierarchyMap: HierarchyMap = new Map();
      const childToParentMap: ChildToParentMap = new Map();

      for (const row of rows) {
        const existing = hierarchyMap.get(row.parent_sku) || {
          parentSku: row.parent_sku,
          parentName: row.parent_name,
          children: [],
          updatedAt: row.updated_at,
        };
        // Self-referencing rows (parent_sku === child_sku) are DB markers that
        // define a SKU as a parent — they are NOT real child relationships.
        if (row.child_sku !== row.parent_sku) {
          existing.children.push(row.child_sku);
          childToParentMap.set(row.child_sku, row.parent_sku);
        }
        if (row.updated_at > existing.updatedAt) existing.updatedAt = row.updated_at;
        hierarchyMap.set(row.parent_sku, existing);
      }

      return {
        rows,
        hierarchyMap,
        childToParentMap,
        parents: Array.from(hierarchyMap.values()),
      };
    },
    enabled,
    staleTime: 60 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
  });
}

// ── useSetAsParent ───────────────────────────────────────────────

/**
 * Mutation to define a SKU as a parent by inserting a self-referencing row.
 * The parent_sku and child_sku are the same SKU.
 */
export function useSetAsParent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: { sku: string; productName: string }) => {
      const now = new Date().toISOString();
      const { error } = await supabaseSG.from("sg_sku_hierarchy").insert({
        parent_sku: payload.sku,
        parent_name: payload.productName,
        child_sku: payload.sku,
        updated_at: now,
      });
      if (error) {
        if (error.code === "23505") {
          throw new Error("Este SKU já é pai ou pertence a outro grupo");
        }
        throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-hierarchy"] });
      queryClient.invalidateQueries({ queryKey: ["sg-ml-stock"] });
      queryClient.invalidateQueries({ queryKey: ["sg-bling-stock"] });
    },
    onError: (err: Error) => {
      console.error("[SkuHierarchy] SetAsParent error:", err);
      toast.error(err.message || "Erro ao definir como pai");
    },
  });
}

// ── useAssignToParent ────────────────────────────────────────────

/**
 * Mutation to assign one or more child SKUs to an existing parent.
 * Inserts one row per child_sku under the given parent_sku.
 */
export function useAssignToParent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: {
      parentSku: string;
      parentName: string;
      childSkus: string[];
    }) => {
      const now = new Date().toISOString();
      const rows = payload.childSkus.map((childSku) => ({
        parent_sku: payload.parentSku,
        parent_name: payload.parentName,
        child_sku: childSku,
        updated_at: now,
      }));
      const { error } = await supabaseSG.from("sg_sku_hierarchy").insert(rows);
      if (error) {
        if (error.code === "23505") {
          throw new Error("Este SKU já pertence a outro pai");
        }
        throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-hierarchy"] });
      queryClient.invalidateQueries({ queryKey: ["sg-ml-stock"] });
      queryClient.invalidateQueries({ queryKey: ["sg-bling-stock"] });
    },
    onError: (err: Error) => {
      console.error("[SkuHierarchy] AssignToParent error:", err);
      toast.error(err.message || "Erro ao definir como filho");
    },
  });
}

// ── useRemoveChild ───────────────────────────────────────────────

/**
 * Mutation to remove a single child SKU from its parent group.
 * If no rows remain for that parent_sku after deletion, the group is dissolved.
 */
export function useRemoveChild() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (childSku: string) => {
      const { error } = await supabaseSG
        .from("sg_sku_hierarchy")
        .delete()
        .eq("child_sku", childSku);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-hierarchy"] });
      queryClient.invalidateQueries({ queryKey: ["sg-ml-stock"] });
      queryClient.invalidateQueries({ queryKey: ["sg-bling-stock"] });
    },
    onError: (err: Error) => {
      console.error("[SkuHierarchy] RemoveChild error:", err);
      toast.error("Erro ao remover SKU filho");
    },
  });
}

// ── useDeleteParent ──────────────────────────────────────────────

/**
 * Mutation to remove all rows for a parent SKU (deletes the entire group).
 * Children return to individual display in StockTable.
 */
export function useDeleteParent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (parentSku: string) => {
      const { error } = await supabaseSG
        .from("sg_sku_hierarchy")
        .delete()
        .eq("parent_sku", parentSku);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-sku-hierarchy"] });
      queryClient.invalidateQueries({ queryKey: ["sg-ml-stock"] });
      queryClient.invalidateQueries({ queryKey: ["sg-bling-stock"] });
    },
    onError: (err: Error) => {
      console.error("[SkuHierarchy] Delete error:", err);
      toast.error("Erro ao excluir hierarquia");
    },
  });
}
