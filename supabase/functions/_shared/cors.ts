const ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:8080",
];

/**
 * Returns CORS headers for the given request.
 *
 * Allows the request origin if it is:
 * - One of the explicitly allowed localhost origins
 * - A Supabase hosted origin (*.supabase.co)
 * - A Vercel deployment origin (*.vercel.app)
 *
 * Falls back to ALLOWED_ORIGINS[0] for any other origin.
 * The `Vary: Origin` header is always included so CDN caches
 * serve the correct Access-Control-Allow-Origin per requester.
 */
export function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allowedOrigin = ALLOWED_ORIGINS.some(
    (o) =>
      origin.includes(o) ||
      origin.endsWith(".supabase.co") ||
      origin.endsWith(".vercel.app")
  )
    ? origin
    : ALLOWED_ORIGINS[0];

  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
}
