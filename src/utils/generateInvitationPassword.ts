/**
 * Generates a cryptographically secure random invitation password.
 *
 * Returns:
 * - `plain`: 32-char lowercase hex string (16 random bytes) — shown once to the admin,
 *   embedded in the portal URL as `?pw=<plain>`, never stored.
 * - `hash`: 64-char SHA-256 hex string — stored in `sg_quote_invitations.access_password`.
 *
 * The `supplier-auth` Edge Function re-hashes the incoming plain password with
 * the identical algorithm and compares against the stored hash.
 */
export async function generateInvitationPassword(): Promise<{
  plain: string;
  hash: string;
}> {
  // Generate 16 cryptographically secure random bytes → 32 hex chars
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const plain = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  // SHA-256 hash the plain password using the Web Crypto API (UTF-8 encoding)
  const encoder = new TextEncoder();
  const data = encoder.encode(plain);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hash = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");

  return { plain, hash };
}
