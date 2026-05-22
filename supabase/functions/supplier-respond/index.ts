import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";

/**
 * supplier-respond — POST
 *
 * Request body:
 * {
 *   invitation_id: string,
 *   lead_time_days: number,          // single value for entire order
 *   observations: string | null,     // single field for entire order
 *   responses: [{
 *     process_item_id: string,
 *     proposed_price: number,         // USD
 *     available_qty: number,          // how many the supplier can fulfill
 *     has_sample: boolean,
 *     tooling_prices: { [tool_name: string]: number } | null
 *   }]
 * }
 */
serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const sb = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  try {
    const { invitation_id, lead_time_days, observations, responses } = await req.json();

    // 1. Upsert response header (lead time + observations at order level)
    const { error: headerError } = await sb
      .from("sg_quote_response_header")
      .upsert(
        {
          invitation_id,
          lead_time_days: lead_time_days ?? null,
          observations: observations || null,
          responded_at: new Date().toISOString(),
        },
        { onConflict: "invitation_id" }
      );

    if (headerError) throw headerError;

    // 2. Upsert per-item responses (price, sample, tooling)
    const rows = responses.map(
      (r: {
        process_item_id: string;
        proposed_price?: number;
        available_qty?: number;
        has_sample?: boolean;
        tooling_prices?: Record<string, number> | null;
      }) => ({
        invitation_id,
        process_item_id: r.process_item_id,
        status: "accepted" as const,
        proposed_price: r.proposed_price ?? null,
        available_qty: r.available_qty ?? null,
        has_sample: r.has_sample ?? null,
        tooling_prices: r.tooling_prices ?? null,
        responded_at: new Date().toISOString(),
      })
    );

    const { error } = await sb
      .from("sg_quote_responses")
      .upsert(rows, { onConflict: "invitation_id,process_item_id" });

    if (error) throw error;

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (_err) {
    return new Response(
      JSON.stringify({ ok: false, error: "Error saving responses" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
