/**
 * ────────────────────────────────────────────────────────────────────────
 *  DEMO BUILD — this file normally creates the real Supabase client.
 *  For the client-facing demo it exports an in-memory FAKE client instead:
 *  no network, no credentials, no connection to any real database.
 *
 *  All fake data lives in ./demo/seed.ts. To go back to the real backend,
 *  restore the original createClient() implementation below.
 * ────────────────────────────────────────────────────────────────────────
 */
import { supabaseSG as mockClient } from "./demo/mockClient";

export const supabaseSG = mockClient;

/* ── Original (real) implementation, kept for reference ───────────────────
import { createClient } from "@supabase/supabase-js";

const SGHUB_URL = import.meta.env.VITE_SUPABASE_URL;
const SGHUB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";

export const supabaseSG = createClient(SGHUB_URL!, SGHUB_KEY);
──────────────────────────────────────────────────────────────────────── */
