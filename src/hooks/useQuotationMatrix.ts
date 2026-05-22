import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { supabaseSG } from "@/lib/supabase";
import type {
  SGQuoteProcessItem,
  SGQuoteAllocation,
  SGQuoteResponse,
} from "@/lib/sg-types";

// ── Types for nested query result ─────────────────────────────────────────────

interface RawSupplierRef {
  id: string;
  name: string;
}

interface RawInvitation {
  id: string;
  supplier_id: string;
  sg_suppliers: RawSupplierRef | null;
  sg_quote_responses: SGQuoteResponse[];
}

export interface InvitationSummary {
  id: string;
  supplier_id: string;
  supplier_name: string;
}

// ── Pure helper functions (exported for testability) ──────────────────────────

/**
 * Builds a Map keyed by "invitationId::processItemId" → SGQuoteResponse.
 * Enables O(1) cell lookup in the quotation matrix UI.
 */
export function buildResponseMap(
  invitations: RawInvitation[]
): Map<string, SGQuoteResponse> {
  const map = new Map<string, SGQuoteResponse>();
  for (const inv of invitations) {
    for (const resp of inv.sg_quote_responses ?? []) {
      const key = `${inv.id}::${resp.process_item_id}`;
      map.set(key, resp);
    }
  }
  return map;
}

/**
 * Builds a Map keyed by processItemId → minimum proposed_price.
 * Excludes rejected responses and null prices.
 */
export function buildMinPriceMap(
  invitations: RawInvitation[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const inv of invitations) {
    for (const resp of inv.sg_quote_responses ?? []) {
      if (resp.status === "rejected") continue;
      if (resp.proposed_price === null || resp.proposed_price === undefined) continue;
      const current = map.get(resp.process_item_id);
      if (current === undefined || resp.proposed_price < current) {
        map.set(resp.process_item_id, resp.proposed_price);
      }
    }
  }
  return map;
}

/**
 * Builds a Map keyed by "supplierId::processItemId" → SGQuoteAllocation.
 * Used to look up existing allocations for a cell in the matrix.
 */
export function buildAllocationMap(
  allocations: SGQuoteAllocation[]
): Map<string, SGQuoteAllocation> {
  const map = new Map<string, SGQuoteAllocation>();
  for (const alloc of allocations) {
    const key = `${alloc.supplier_id}::${alloc.process_item_id}`;
    map.set(key, alloc);
  }
  return map;
}

/**
 * Builds a Map keyed by processItemId → total allocated_quantity across all suppliers.
 */
export function buildRowTotalMap(
  allocations: SGQuoteAllocation[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const alloc of allocations) {
    const current = map.get(alloc.process_item_id) ?? 0;
    map.set(alloc.process_item_id, current + alloc.allocated_quantity);
  }
  return map;
}

/**
 * Extracts a flat list of { id, supplier_id, supplier_name } from raw invitation data.
 */
export function buildInvitationsList(
  invitations: RawInvitation[]
): InvitationSummary[] {
  return invitations.map((inv) => ({
    id: inv.id,
    supplier_id: inv.supplier_id,
    supplier_name: inv.sg_suppliers?.name ?? "",
  }));
}

// ── Hook ──────────────────────────────────────────────────────────────────────

/**
 * Fetches all data needed to render the quotation matrix for a given processId.
 * Runs 3 parallel queries and builds 4 useMemo Maps for O(1) cell lookup.
 */
export function useQuotationMatrix(processId: string | null) {
  // Query 1 — process items
  const itemsQuery = useQuery<SGQuoteProcessItem[]>({
    queryKey: ["sg-quote-process-items", processId],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_quote_process_items")
        .select("*")
        .eq("process_id", processId!)
        .order("created_at");
      if (error) throw error;
      return data ?? [];
    },
    enabled: processId !== null,
    staleTime: 2 * 60 * 1000,
  });

  // Query 2 — invitations with nested responses and supplier name
  const matrixQuery = useQuery<RawInvitation[]>({
    queryKey: ["sg-quote-matrix", processId],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_quote_invitations")
        .select(`
          id,
          supplier_id,
          sg_suppliers ( id, name ),
          sg_quote_responses ( id, invitation_id, process_item_id, status, proposed_price, available_qty, has_sample, tooling_prices, lead_time_days, observations, responded_at )
        `)
        .eq("process_id", processId!);
      if (error) throw error;
      return (data ?? []) as RawInvitation[];
    },
    enabled: processId !== null,
    staleTime: 60 * 1000,
  });

  // Query 3 — allocations
  const allocationsQuery = useQuery<SGQuoteAllocation[]>({
    queryKey: ["sg-quote-allocations", processId],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_quote_allocations")
        .select("*")
        .eq("process_id", processId!);
      if (error) throw error;
      return data ?? [];
    },
    enabled: processId !== null,
    staleTime: 60 * 1000,
  });

  // 4 useMemo Maps built from pure helpers
  const responseMap = useMemo(
    () => buildResponseMap(matrixQuery.data ?? []),
    [matrixQuery.data]
  );

  const minPriceMap = useMemo(
    () => buildMinPriceMap(matrixQuery.data ?? []),
    [matrixQuery.data]
  );

  const allocationMap = useMemo(
    () => buildAllocationMap(allocationsQuery.data ?? []),
    [allocationsQuery.data]
  );

  const rowTotalMap = useMemo(
    () => buildRowTotalMap(allocationsQuery.data ?? []),
    [allocationsQuery.data]
  );

  const invitations = useMemo(
    () => buildInvitationsList(matrixQuery.data ?? []),
    [matrixQuery.data]
  );

  return {
    processItems: itemsQuery.data ?? [],
    invitations,
    responseMap,
    allocationMap,
    rowTotalMap,
    minPriceMap,
    isLoading:
      itemsQuery.isLoading ||
      matrixQuery.isLoading ||
      allocationsQuery.isLoading,
    isError:
      itemsQuery.isError || matrixQuery.isError || allocationsQuery.isError,
  };
}
