// One-shot / recurring backfill of mercadolivre_orders.shipping_state +
// shipping_city from the ML shipment endpoint.
//
// The sync historically never captured receiver_address from
// /shipments/{id} — only logistic_type/status. As a result shipping_state
// was NULL for every ML order and the "Pedidos por Estado" map silently
// dropped the entire Mercado Livre channel (the largest one).
//
// meli-sync-periodic / meli-sync-updates are now patched to capture it
// going forward; this worker fills the historical rows. Safe to run
// repeatedly — it only touches rows still missing shipping_state.

import { getSupabase } from "../shared/supabase.js";
import { loadTokens, mlGet, type Tokens } from "../shared/ml-tokens.js";
import { createSyncHealth, logSyncHealth, isTimeLimitExceeded } from "../shared/sync-health.js";

const ML_API = "https://api.mercadolibre.com";
const CONCURRENCY = Math.max(1, Number(process.env.ML_BACKFILL_CONCURRENCY ?? 8));
const SB_UPDATE_BATCH = 300;
const UPDATE_CONCURRENCY = 25;
const DEFAULT_LIMIT = 3000;
const DEFAULT_SAFE_LIMIT_MS = 25 * 60_000;

type Body = {
  limit?: number;
  since?: string; // YYYY-MM-DD lower bound on date_created
  safe_limit_ms?: number;
};

type OrderRow = { id: number | string; shipment_id: string | null };

export async function run(body: Body = {}): Promise<void> {
  const startTime = Date.now();
  const limit = Math.max(1, Number(body.limit ?? DEFAULT_LIMIT));
  const safeLimitMs = Math.max(60_000, Number(body.safe_limit_ms ?? DEFAULT_SAFE_LIMIT_MS));
  const since = body.since ?? null;
  const health = createSyncHealth("meli-backfill-shipping-state");
  const correlationId = (globalThis as any).crypto?.randomUUID?.() ?? String(startTime);
  health.metadata = { ...health.metadata, correlation_id: correlationId, limit, since };

  console.log(`[${correlationId}] Backfill ML shipping_state (limit=${limit}, since=${since ?? "all"})`);

  try {
    let tokens = await loadTokens();
    if (!tokens) {
      health.errors.push("ml_tokens_not_found");
      await logSyncHealth(health);
      throw new Error("ML tokens not found");
    }

    const sb = getSupabase();
    let updated = 0;
    let noAddress = 0;
    let failed = 0;
    let processed = 0;
    const patches: Array<{ id: number | string; shipping_state: string | null; shipping_city: string | null }> = [];

    // PostgREST caps a select at 1000 rows regardless of .limit(), so we page
    // through. Processed rows get a non-null shipping_state, dropping out of
    // the IS NULL filter — so each new query naturally returns the next slice.
    let timedOut = false;
    while (processed < limit && !timedOut) {
      let query = sb
        .from("mercadolivre_orders")
        .select("id, shipment_id")
        .is("shipping_state", null)
        .not("shipment_id", "is", null)
        .order("date_created", { ascending: false })
        .limit(1000);
      if (since) query = query.gte("date_created", `${since}T00:00:00-03:00`);

      const { data, error } = await query;
      if (error) throw new Error(error.message);
      const orders = (data ?? []) as OrderRow[];
      if (orders.length === 0) {
        console.log("No more orders missing shipping_state — backfill drained.");
        break;
      }
      console.log(`Loaded page of ${orders.length} orders (processed so far=${processed})`);
      const patchesBefore = updated + patches.length;

      for (let i = 0; i < orders.length; i += CONCURRENCY) {
        if (isTimeLimitExceeded(startTime, safeLimitMs)) {
          console.warn("Time limit hit — exiting early, rerun to continue");
          health.errors.push("timeout_graceful_exit");
          timedOut = true;
          break;
        }
        const batch = orders.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (order) => {
            try {
              const result = await mlGet(`${ML_API}/shipments/${order.shipment_id}`, tokens);
              if (result?.tokens) tokens = result.tokens;
              const recv = result?.data?.receiver_address;
              if (recv?.state) {
                patches.push({
                  id: order.id,
                  shipping_state: recv.state.name ?? recv.state.id ?? null,
                  shipping_city: recv.city?.name ?? null,
                });
              } else {
                noAddress++;
              }
            } catch (err) {
              failed++;
              const msg = err instanceof Error ? err.message : String(err);
              console.warn(`shipment ${order.shipment_id} failed: ${msg.slice(0, 80)}`);
            }
          }),
        );
        processed += batch.length;

        if (patches.length >= SB_UPDATE_BATCH) {
          updated += await flushPatches(patches.splice(0, patches.length));
        }
        if ((processed / CONCURRENCY) % 50 === 0) {
          console.log(`  progress: processed=${processed} updated=${updated}`);
        }
        if (processed >= limit) { timedOut = true; break; }
      }

      if (patches.length > 0) {
        updated += await flushPatches(patches.splice(0, patches.length));
      }
      // No-address / failed rows keep shipping_state NULL, so the next query
      // would return the same slice. If a whole page produced zero state
      // patches, stop — a later cron run retries failed rows fresh.
      if (updated === patchesBefore) {
        console.warn("Page produced no state updates — stopping to avoid reprocessing the same rows.");
        break;
      }
    }

    health.synced = updated;
    health.failed = failed;
    health.metadata = {
      ...health.metadata,
      updated,
      no_address: noAddress,
      failed,
      candidates: orders.length,
      elapsed_ms: Date.now() - startTime,
    };
    console.log(`Done: updated=${updated} no_address=${noAddress} failed=${failed} of ${orders.length}`);
    await logSyncHealth(health);
  } catch (e) {
    health.errors.push(String(e));
    await logSyncHealth(health);
    throw e;
  }
}

async function flushPatches(
  patches: Array<{ id: number | string; shipping_state: string | null; shipping_city: string | null }>,
): Promise<number> {
  const sb = getSupabase();
  let count = 0;
  // Per-row update (not upsert) so we never touch other columns — but run
  // them in concurrent waves instead of strictly sequential, the update
  // round-trips were the backfill's main bottleneck.
  for (let i = 0; i < patches.length; i += UPDATE_CONCURRENCY) {
    const wave = patches.slice(i, i + UPDATE_CONCURRENCY);
    const results = await Promise.all(
      wave.map(async (p) => {
        const { error } = await sb
          .from("mercadolivre_orders")
          .update({ shipping_state: p.shipping_state, shipping_city: p.shipping_city })
          .eq("id", p.id);
        if (error) {
          console.warn(`update order ${p.id} failed: ${error.message}`);
          return 0;
        }
        return 1;
      }),
    );
    count += results.reduce((a, b) => a + b, 0);
  }
  return count;
}
