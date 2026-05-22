import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";

const META_API = "https://graph.facebook.com/v21.0";

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { ad_id } = await req.json();
    if (!ad_id) {
      return new Response(JSON.stringify({ error: "ad_id required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: tokenCfg } = await sb
      .from("meta_config")
      .select("value")
      .eq("key", "system_user_token")
      .single();

    if (!tokenCfg?.value) {
      return new Response(JSON.stringify({ error: "Meta token not found" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const token = tokenCfg.value;

    // Get ad preview iframe URL
    const url = `${META_API}/${ad_id}/previews?ad_format=MOBILE_FEED_STANDARD&access_token=${token}`;
    const res = await fetch(url);
    const data = await res.json();

    if (data.error) {
      return new Response(
        JSON.stringify({ error: data.error.message, preview_url: null }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = data.data?.[0]?.body;
    if (!body) {
      return new Response(
        JSON.stringify({ error: "Preview not available", preview_url: null }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Extract iframe src from the HTML body
    const match = body.match(/src="(https:\/\/[^"]+)"/);
    const previewUrl = match ? match[1].replace(/&amp;/g, "&") : null;

    return new Response(
      JSON.stringify({ preview_url: previewUrl }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e: any) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
