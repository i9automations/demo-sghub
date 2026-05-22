import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";

/**
 * supplier-data — POST { invitation_id: string }
 *
 * Returns the process items assigned to the given invitation_id,
 * plus the process name for display.
 *
 * Uses SUPABASE_SERVICE_ROLE_KEY to bypass RLS on QuoteFlow tables.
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
    const { invitation_id } = await req.json();

    const { data, error } = await sb
      .from("sg_quote_invitation_items")
      .select(
        "id, process_item_id, sg_quote_process_items(id, sku, quantity, bath_type, tool_type, is_sample, notes, image_url)"
      )
      .eq("invitation_id", invitation_id);

    if (error) throw error;

    // Flatten the nested join into a flat array for the portal
    const items = (data ?? []).map((row: any) => ({
      invitation_item_id: row.id,
      process_item_id: row.process_item_id,
      ...(row.sg_quote_process_items ?? {}),
    }));

    return new Response(JSON.stringify({ ok: true, items }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (_err) {
    return new Response(
      JSON.stringify({ ok: false, error: "Error fetching data" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
