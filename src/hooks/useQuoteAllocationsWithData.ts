import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";

/**
 * Fetches quote allocations for a process with embedded supplier and process item data.
 * Also fetches tooling prices from responses via invitations.
 *
 * Used by the ConfirmationPanel to display allocation details.
 */
export function useQuoteAllocationsWithData(processId: string | null) {
  return useQuery({
    queryKey: ["sg-quote-allocations-detail", processId],
    queryFn: async () => {
      const [allocRes, toolingRes] = await Promise.all([
        supabaseSG
          .from("sg_quote_allocations")
          .select(
            "id, process_id, process_item_id, supplier_id, " +
            "allocated_quantity, final_price, status, purchase_order_id, created_at, " +
            "sg_suppliers ( id, name, contact_name ), " +
            "sg_quote_process_items ( id, sku, quantity, bath_type, tool_type )"
          )
          .eq("process_id", processId!),
        // Fetch tooling prices: response → invitation → process+supplier
        supabaseSG
          .from("sg_quote_responses")
          .select(
            "process_item_id, tooling_prices, " +
            "sg_quote_invitations!inner ( process_id, supplier_id )"
          )
          .eq("sg_quote_invitations.process_id", processId!)
          .not("tooling_prices", "is", null),
      ]);

      if (allocRes.error) throw allocRes.error;

      // Build tooling lookup: `${supplier_id}:${process_item_id}` → tooling_prices
      const toolingMap = new Map<string, Record<string, number>>();
      if (!toolingRes.error && toolingRes.data) {
        for (const r of toolingRes.data) {
          const inv = r.sg_quote_invitations as unknown as { process_id: string; supplier_id: string };
          if (inv) {
            toolingMap.set(`${inv.supplier_id}:${r.process_item_id}`, r.tooling_prices as Record<string, number>);
          }
        }
      }

      // Attach tooling to each allocation
      const enriched = (allocRes.data || []).map((a) => ({
        ...a,
        tooling_prices: toolingMap.get(`${a.supplier_id}:${a.process_item_id}`) ?? null,
      }));

      return enriched;
    },
    enabled: processId !== null,
    staleTime: 60 * 1000,
  });
}
