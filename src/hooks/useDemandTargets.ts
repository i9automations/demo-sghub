import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";

// ── Types ─────────────────────────────────────────────────────

export interface DemandTargetRow {
  id: string;
  subcategoria: string;
  revenue_target: number;
  period_start: string; // "YYYY-MM"
  period_end: string;   // "YYYY-MM"
  created_at: string;
  updated_at: string;
}

export interface DemandOverrideRow {
  id: string;
  sku: string;
  month_key: string;       // "YYYY-MM"
  volume_override: number;
  created_at: string;
  updated_at: string;
}

// ── Revenue Targets ───────────────────────────────────────────

export function useDemandTargets(periodStart: string, periodEnd: string) {
  return useQuery({
    queryKey: ["sg-demand-targets", periodStart, periodEnd],
    queryFn: async (): Promise<Map<string, number>> => {
      const { data, error } = await supabaseSG
        .from("sg_demand_targets")
        .select("*")
        .eq("period_start", periodStart)
        .eq("period_end", periodEnd);
      if (error) throw error;
      const map = new Map<string, number>();
      for (const row of (data || []) as DemandTargetRow[]) {
        map.set(row.subcategoria, row.revenue_target);
      }
      return map;
    },
    staleTime: 2 * 60 * 1000,
  });
}

export function useUpsertDemandTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      subcategoria: string;
      revenue_target: number;
      period_start: string;
      period_end: string;
    }) => {
      const { error } = await supabaseSG
        .from("sg_demand_targets")
        .upsert(
          {
            subcategoria: params.subcategoria,
            revenue_target: params.revenue_target,
            period_start: params.period_start,
            period_end: params.period_end,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "subcategoria,period_start,period_end" },
        );
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sg-demand-targets"] }),
  });
}

/**
 * Bulk-upsert demand targets for a single (period_start, period_end).
 * One Supabase call, atomic from the client's POV, single cache invalidation.
 */
export function useUpsertDemandTargetsBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      period_start: string;
      period_end: string;
      targets: { subcategoria: string; revenue_target: number }[];
    }) => {
      if (params.targets.length === 0) return;
      const now = new Date().toISOString();
      const rows = params.targets.map((t) => ({
        subcategoria: t.subcategoria,
        revenue_target: t.revenue_target,
        period_start: params.period_start,
        period_end: params.period_end,
        updated_at: now,
      }));
      const { error } = await supabaseSG
        .from("sg_demand_targets")
        .upsert(rows, { onConflict: "subcategoria,period_start,period_end" });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sg-demand-targets"] }),
  });
}

// ── SKU Monthly Overrides ─────────────────────────────────────

export function useDemandOverrides(periodStart: string, periodEnd: string) {
  return useQuery({
    queryKey: ["sg-demand-overrides", periodStart, periodEnd],
    queryFn: async (): Promise<Map<string, Map<string, number>>> => {
      // Fetch all overrides whose month_key falls within the period
      const { data, error } = await supabaseSG
        .from("sg_demand_overrides")
        .select("*")
        .gte("month_key", periodStart)
        .lte("month_key", periodEnd);
      if (error) throw error;

      // Map<sku, Map<month_key, volume>>
      const result = new Map<string, Map<string, number>>();
      for (const row of (data || []) as DemandOverrideRow[]) {
        let skuMap = result.get(row.sku);
        if (!skuMap) {
          skuMap = new Map();
          result.set(row.sku, skuMap);
        }
        skuMap.set(row.month_key, row.volume_override);
      }
      return result;
    },
    staleTime: 2 * 60 * 1000,
  });
}

export function useUpsertDemandOverride() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      sku: string;
      month_key: string;
      volume_override: number;
    }) => {
      const { error } = await supabaseSG
        .from("sg_demand_overrides")
        .upsert(
          {
            sku: params.sku,
            month_key: params.month_key,
            volume_override: params.volume_override,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "sku,month_key" },
        );
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sg-demand-overrides"] }),
  });
}

// ── Demand Snapshots ──────────────────────────────────────────

export interface DemandSnapshotRow {
  id: string;
  name: string;
  period_start: string;
  period_end: string;
  targets: Record<string, number>;
  sku_rows: DemandSnapshotSkuRow[];
  created_at: string;
}

export interface DemandSnapshotSkuRow {
  sku: string;
  productName: string;
  subcategoria: string;
  monthlyVolumes: Record<string, number>;
  totalNeeded: number;
  estoqueAtual: number;
  aReceber: number;
  pedir: number;
}

export function useDemandSnapshots(periodStart: string, periodEnd: string) {
  return useQuery({
    queryKey: ["sg-demand-snapshots", periodStart, periodEnd],
    queryFn: async (): Promise<DemandSnapshotRow[]> => {
      const { data, error } = await supabaseSG
        .from("sg_demand_snapshots")
        .select("*")
        .eq("period_start", periodStart)
        .eq("period_end", periodEnd)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data || []) as DemandSnapshotRow[];
    },
    staleTime: 2 * 60 * 1000,
  });
}

/**
 * Fetch every saved demand snapshot regardless of period.
 * Used by the Recomendacao view to surface a history of plans across all periods.
 */
export function useAllDemandSnapshots() {
  return useQuery({
    queryKey: ["sg-demand-snapshots-all"],
    queryFn: async (): Promise<DemandSnapshotRow[]> => {
      const { data, error } = await supabaseSG
        .from("sg_demand_snapshots")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data || []) as DemandSnapshotRow[];
    },
    staleTime: 2 * 60 * 1000,
  });
}

export function useSaveDemandSnapshot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      name: string;
      period_start: string;
      period_end: string;
      targets: Record<string, number>;
      sku_rows: DemandSnapshotSkuRow[];
    }) => {
      const { error } = await supabaseSG
        .from("sg_demand_snapshots")
        .insert({
          name: params.name,
          period_start: params.period_start,
          period_end: params.period_end,
          targets: params.targets,
          sku_rows: params.sku_rows,
        });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sg-demand-snapshots"] }),
  });
}

export function useDeleteDemandSnapshot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabaseSG
        .from("sg_demand_snapshots")
        .delete()
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sg-demand-snapshots"] }),
  });
}
