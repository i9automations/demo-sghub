/**
 * Cost constants for Saint-Germain operational cost calculations.
 *
 * Consumed by:
 *   - Phase 7: Canais.tsx buildChannel() — deducts costs from channel profit
 *   - Phase 8: InsightsView.tsx P&L rows — itemized cost lines per channel
 *
 * CFG-01 (dynamic Supabase config) is deferred to v2.
 * Change values here to update all downstream computations simultaneously.
 */

/** Estimated freight cost per NS Site order charged to the seller (BRL). */
export const NS_SHIPPING_COST_PER_ORDER = 15;

/** NS payment gateway fee as a fraction of net revenue (4.5% = 0.045). */
export const NS_PAYMENT_FEE_PCT = 0.045;

/** Packaging cost per shipped order for channels that use standard boxes (BRL). */
export const PACKAGING_COST_PER_ORDER = 1.85;

/** Monthly operational cost (BRL). Daily rate = this value / days in current month. */
export const MONTHLY_OPERATION_COST = 500_000;

/** Fixed daily overhead cost (BRL). Total = days in period × this value. */
export const FIXED_COST_PER_DAY = 16_000;

/** Tax rate as a fraction of net revenue (22% = 0.22). */
export const TAX_PCT = 0.22;

/**
 * Channels that incur packaging cost (PACKAGING_COST_PER_ORDER per order).
 * Atacado is excluded — different business model, no packaging cost applies.
 */
export const PACKAGING_CHANNELS = ["site", "ml", "shopee", "tiktok"] as const;
export type PackagingChannel = (typeof PACKAGING_CHANNELS)[number];
