import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";

const META_API = "https://graph.facebook.com/v21.0";
const CREATIVE_FIELDS =
  "id,name,title,body,call_to_action_type,image_url,image_hash," +
  "thumbnail_url,video_id,object_story_spec,asset_feed_spec";

function extractFallbackImage(oss: any, afs: any): string | null {
  if (oss) {
    if (oss.link_data?.picture) return oss.link_data.picture;
    if (oss.link_data?.image_url) return oss.link_data.image_url;
    if (oss.video_data?.image_url) return oss.video_data.image_url;
    if (oss.photo_data?.url) return oss.photo_data.url;
    if (oss.photo_data?.image_url) return oss.photo_data.image_url;
  }
  if (afs) {
    if (afs.images?.[0]?.url) return afs.images[0].url;
  }
  return null;
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { creative_id } = await req.json();
    if (!creative_id) {
      return new Response(JSON.stringify({ error: "creative_id required" }), {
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

    // Fetch creative details from Meta API
    const url = `${META_API}/${creative_id}?fields=${CREATIVE_FIELDS}&thumbnail_width=480&thumbnail_height=480&access_token=${token}`;
    const res = await fetch(url);
    const c = await res.json();

    if (c.error) {
      return new Response(
        JSON.stringify({ error: c.error.message }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const oss = c.object_story_spec || null;
    const afs = c.asset_feed_spec || null;
    let imageUrl = c.image_url || null;
    let thumbUrl = c.thumbnail_url || null;

    if (!imageUrl && !thumbUrl) {
      const fallback = extractFallbackImage(oss, afs);
      if (fallback) thumbUrl = fallback;
    }

    // Also fetch video URL if video creative
    let videoUrl = null;
    const videoId = c.video_id || oss?.video_data?.video_id || afs?.videos?.[0]?.video_id || null;
    if (videoId) {
      try {
        const vRes = await fetch(`${META_API}/${videoId}?fields=source,picture&access_token=${token}`);
        const vData = await vRes.json();
        if (vData.source) videoUrl = vData.source;
        if (vData.picture && !thumbUrl) thumbUrl = vData.picture;
      } catch (_) { /* ignore video fetch errors */ }
    }

    // Update the creative in the database
    const updateData: Record<string, any> = {
      image_url: imageUrl,
      thumbnail_url: thumbUrl,
      synced_at: new Date().toISOString(),
    };
    if (videoUrl) updateData.video_url = videoUrl;

    const { error: updateError } = await sb
      .from("meta_creatives")
      .update(updateData)
      .eq("id", creative_id);

    if (updateError) {
      return new Response(
        JSON.stringify({ error: updateError.message }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        image_url: imageUrl,
        thumbnail_url: thumbUrl,
        video_url: videoUrl,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e: any) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
