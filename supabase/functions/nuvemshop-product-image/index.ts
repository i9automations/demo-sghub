import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";

const NS_API = "https://api.nuvemshop.com.br/v1";
const SITE_STORE_ID = "1116055";

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { sku } = await req.json();
    if (!sku) {
      return new Response(JSON.stringify({ error: "sku required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Get Nuvemshop access token from ns_stores
    const { data: store } = await sb
      .from("ns_stores")
      .select("access_token")
      .eq("store_id", SITE_STORE_ID)
      .single();

    if (!store?.access_token) {
      return new Response(JSON.stringify({ error: "Nuvemshop token not found" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Search product by SKU in Nuvemshop
    const searchUrl = `${NS_API}/${SITE_STORE_ID}/products?q=${encodeURIComponent(sku)}&per_page=50`;
    const res = await fetch(searchUrl, {
      headers: {
        "Authentication": `bearer ${store.access_token}`,
        "Content-Type": "application/json",
        "User-Agent": "SG Hub (sg-hub.vercel.app)",
      },
    });

    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: `Nuvemshop API error: ${res.status}` }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const products = await res.json();

    // Find the product that has a variant with the exact SKU
    let imageUrl: string | null = null;
    let productName: string | null = null;

    for (const product of products) {
      // Check variants for exact SKU match
      const variants = product.variants || [];
      const match = variants.find(
        (v: any) => v.sku?.toLowerCase() === sku.toLowerCase()
      );
      if (match) {
        // Use variant image if available, otherwise first product image
        if (match.image_id && product.images) {
          const varImg = product.images.find((img: any) => img.id === match.image_id);
          if (varImg?.src) imageUrl = varImg.src;
        }
        if (!imageUrl && product.images?.[0]?.src) {
          imageUrl = product.images[0].src;
        }
        productName = product.name?.pt || product.name?.en || null;
        break;
      }
    }

    return new Response(
      JSON.stringify({ image_url: imageUrl, product_name: productName }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e: any) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
