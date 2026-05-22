import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";

/**
 * SHA-256 hash a plain-text password using the Deno Web Crypto API.
 *
 * MUST produce identical output to the browser-side `generateInvitationPassword`
 * utility — both use TextEncoder (UTF-8) and the same hex-encoding logic.
 */
async function hashPassword(plain: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(plain);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * supplier-auth — POST { password: string }
 *
 * Hashes the incoming plain password with SHA-256 and compares it against
 * stored hashes in `sg_quote_invitations.access_password`. Returns invitation
 * metadata on success, 401 on failure.
 *
 * Uses SUPABASE_SERVICE_ROLE_KEY to bypass RLS on QuoteFlow tables.
 */
serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const sb = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  try {
    const { password } = await req.json();
    const hashed = await hashPassword(password);

    const { data, error } = await sb
      .from("sg_quote_invitations")
      .select(
        "id, supplier_id, process_id, sg_suppliers(name), sg_quote_processes(name)"
      )
      .eq("access_password", hashed)
      .maybeSingle();

    if (error || !data) {
      return new Response(
        JSON.stringify({ ok: false, error: "Senha invalida" }),
        {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    return new Response(
      JSON.stringify({
        ok: true,
        invitation_id: data.id,
        supplier_name: (data.sg_suppliers as any)?.name ?? "",
        process_name: (data.sg_quote_processes as any)?.name ?? "",
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (_err) {
    return new Response(
      JSON.stringify({ ok: false, error: "Erro interno" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
