// ── Design Tokens ──────────────────────────────────────────────

/** @deprecated Use Tailwind sg-* classes for DOM elements.
 *  This object exists only for Recharts props and programmatic color lookups
 *  (coverageStatusConfig, channelConfig, useSGKPIs). */
export const SG_COLORS = {
  // ── Layout surfaces ──────────────────────────────────────────
  bg:            "#111111",                     // page background (THEME-01)
  surface:       "#1A1A1A",                     // card / panel background
  surfaceAlt:    "#161616",                     // alternate table rows
  surfaceHeader: "#1E1E1E",                     // table thead background

  // ── Borders ──────────────────────────────────────────────────
  border:        "rgba(255,255,255,0.10)",      // card / table borders
  borderSub:     "rgba(255,255,255,0.06)",      // secondary dividers

  // ── Text (THEME-03) ──────────────────────────────────────────
  textPrimary:   "#FFFFFF",                     // primary text
  textSecondary: "rgba(255,255,255,0.60)",      // secondary text
  textTertiary:  "rgba(255,255,255,0.40)",      // muted / placeholder

  // ── Interactive states ────────────────────────────────────────
  hoverBg:       "rgba(255,255,255,0.04)",      // table row hover background
  activeBg:      "rgba(255,255,255,0.08)",      // active preset / selected state background

  // ── Channels (Next-Dash metallic palette) ───────────────────
  ml:            "#9b968c",                     // warm taupe — Mercado Livre
  site:          "#1d1d1b",                     // near-black — Site
  atacado:       "#7d837d",                     // sage gray — Atacado
  shopee:        "#b07f6a",                     // warm copper — Shopee
  tiktok:        "#5e6370",                     // cool slate — TikTok Shop

  // ── Semantic — dark-adapted ──────────────────────────────────
  success:       "#4ADE80",                     // green-400
  successBg:     "rgba(74,222,128,0.18)",
  danger:        "#F87171",                     // red-400
  dangerBg:      "rgba(248,113,113,0.18)",
  warning:       "#FBBF24",                     // amber-400
  warningBg:     "rgba(251,191,36,0.18)",
  info:          "#60A5FA",                     // blue-400 (also sidebar active)
  infoBg:        "rgba(96,165,250,0.18)",
} as const;

// ── Formatters ─────────────────────────────────────────────────

export function formatCurrency(value: number | null | undefined): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatNumber(value: number | null | undefined): string {
  return (value ?? 0).toLocaleString("pt-BR");
}

export function formatPercent(value: number | null | undefined, decimals = 1): string {
  return `${(value ?? 0).toFixed(decimals)}%`;
}

// ── ABC Classification (Pareto) ────────────────────────────────

export function classifyABC(
  items: { sku: string; revenue: number }[]
): Map<string, "A" | "B" | "C"> {
  const sorted = [...items].sort((a, b) => b.revenue - a.revenue);
  const total = sorted.reduce((s, i) => s + i.revenue, 0);
  const result = new Map<string, "A" | "B" | "C">();
  let cumulative = 0;

  for (const item of sorted) {
    cumulative += item.revenue;
    const pct = total > 0 ? cumulative / total : 1;
    if (pct <= 0.8) result.set(item.sku, "A");
    else if (pct <= 0.95) result.set(item.sku, "B");
    else result.set(item.sku, "C");
  }

  return result;
}

// ── Stock Coverage ─────────────────────────────────────────────

/**
 * Named thresholds for stock coverage (in days).
 * Calibrated for Saint-Germain's 6-month (≈180d) lead time from China.
 * A SKU is only truly "healthy" if it has ≥7 months of coverage
 * (lead time + 1 month safety buffer).
 */
export const COVERAGE_THRESHOLDS = {
  /** Stock zero or simulation immediately exhausted */
  CRITICO: 30,    // < 1 month  — critical, no order can arrive in time
  BAIXO: 90,      // 1–3 months — urgent, need to order immediately
  OK: 180,        // 3–6 months — within lead time window, monitor closely
  // SAUDAVEL: 180+ days (≥ full lead time covered)
} as const;

/** Lead time in days — used for "no PO and coverage < lead time" risk logic */
export const LEAD_TIME_DAYS = 180;

/** Safety stock target in days (lead time + 1 month buffer) */
export const SAFETY_STOCK_DAYS = LEAD_TIME_DAYS + 30;

export function calculateCoverageDays(stock: number, avgDailySales: number): number {
  if (avgDailySales <= 0) return stock > 0 ? 999 : 0;
  return Math.round(stock / avgDailySales);
}

export type CoverageStatus = "RUPTURA" | "CRITICO" | "BAIXO" | "OK" | "SAUDAVEL";

export function getCoverageStatus(days: number): CoverageStatus {
  if (days <= 0) return "RUPTURA";
  if (days < COVERAGE_THRESHOLDS.CRITICO) return "CRITICO";
  if (days < COVERAGE_THRESHOLDS.BAIXO) return "BAIXO";
  if (days <= COVERAGE_THRESHOLDS.OK) return "OK";
  return "SAUDAVEL";
}

/**
 * Seasonal stock coverage simulation.
 *
 * Simulates day-by-day stock consumption using historical monthly demand
 * profiles (avgDailyByMonth). Falls back to same calendar month from the
 * previous year, then to fallbackDailyAvg if no data exists for a month.
 *
 * Does NOT include purchase orders — call calculateStockAtDate() separately
 * for PO-inclusive projections (used in the Reposição column).
 *
 * @param stock           Current total stock units
 * @param avgDailyByMonth Map of "YYYY-MM" → avg daily units sold in that month
 * @param fallbackDailyAvg Last-resort daily rate (last 30d avg) when no profile data
 * @param today           Reference date (default: now)
 * @returns coverageDays, coverageUntilDate (the day stock hits 0), coverageStatus
 */
export function calculateSeasonalCoverage(
  stock: number,
  avgDailyByMonth: Record<string, number>,
  fallbackDailyAvg: number = 0,
  today: Date = new Date(),
): { coverageDays: number; coverageUntilDate: Date | null; coverageStatus: CoverageStatus } {
  if (stock <= 0) {
    return { coverageDays: 0, coverageUntilDate: new Date(today), coverageStatus: "RUPTURA" };
  }

  const hasDemandData = Object.keys(avgDailyByMonth).length > 0 || fallbackDailyAvg > 0;
  if (!hasDemandData) {
    return { coverageDays: 999, coverageUntilDate: null, coverageStatus: "SAUDAVEL" };
  }

  // Recent run-rate is a hard floor on projected demand. If a SKU started selling
  // much faster than its historical seasonal pattern (e.g. went viral), the
  // prior-year same-month value would otherwise inflate runway dramatically.
  const getDaily = (year: number, month: number): number => {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    const historical =
      avgDailyByMonth[key] ??
      avgDailyByMonth[`${year - 1}-${String(month).padStart(2, "0")}`] ??
      0;
    return Math.max(historical, fallbackDailyAvg);
  };

  let rem = stock;
  const todayMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

  for (let d = 0; d < 400; d++) {
    const cur = new Date(todayMs + d * 86_400_000);
    rem -= getDaily(cur.getFullYear(), cur.getMonth() + 1);
    if (rem <= 0) {
      return {
        coverageDays: d,
        coverageUntilDate: cur,
        coverageStatus: getCoverageStatus(d),
      };
    }
  }

  return { coverageDays: 999, coverageUntilDate: null, coverageStatus: "SAUDAVEL" };
}

/**
 * Projects remaining stock at a specific future date using seasonal demand.
 * Includes incoming purchase orders as stock injections on their delivery date (M3).
 *
 * Used to calculate "estoque projetado na entrega" for the Reposição column.
 *
 * @param stock           Current total stock units
 * @param avgDailyByMonth Seasonal demand profile
 * @param targetDate      Future date to project to (e.g. PO delivery date)
 * @param purchaseOrders  Pending POs for this SKU: [{ expectedAt: "YYYY-MM-DD", qty }]
 * @param fallbackDailyAvg Fallback daily rate
 * @param today           Reference date (default: now)
 * @returns Projected remaining stock at targetDate (can be negative = ruptura before delivery)
 */
export function calculateStockAtDate(
  stock: number,
  avgDailyByMonth: Record<string, number>,
  targetDate: Date,
  purchaseOrders: { expectedAt: string; qty: number }[],
  fallbackDailyAvg: number = 0,
  today: Date = new Date(),
): number {
  // Build PO date map
  const poByDate = new Map<string, number>();
  for (const po of purchaseOrders) {
    if (po.qty > 0) {
      poByDate.set(po.expectedAt, (poByDate.get(po.expectedAt) ?? 0) + po.qty);
    }
  }

  // Same floor rule as calculateSeasonalCoverage — never project below current pace.
  const getDaily = (year: number, month: number): number => {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    const historical =
      avgDailyByMonth[key] ??
      avgDailyByMonth[`${year - 1}-${String(month).padStart(2, "0")}`] ??
      0;
    return Math.max(historical, fallbackDailyAvg);
  };

  const todayMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const targetMs = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate()).getTime();
  const days = Math.max(0, Math.round((targetMs - todayMs) / 86_400_000));

  let rem = stock;
  for (let d = 0; d < days; d++) {
    const cur = new Date(todayMs + d * 86_400_000);
    const dateStr = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`;
    rem += poByDate.get(dateStr) ?? 0;
    rem -= getDaily(cur.getFullYear(), cur.getMonth() + 1);
  }

  return rem;
}

export const coverageStatusConfig: Record<CoverageStatus, { color: string; bg: string }> = {
  RUPTURA:  { color: SG_COLORS.danger,  bg: SG_COLORS.dangerBg  },
  CRITICO:  { color: SG_COLORS.danger,  bg: SG_COLORS.dangerBg  },
  BAIXO:    { color: SG_COLORS.warning, bg: SG_COLORS.warningBg },
  OK:       { color: SG_COLORS.info,    bg: SG_COLORS.infoBg    },
  SAUDAVEL: { color: SG_COLORS.success, bg: SG_COLORS.successBg },
};

// ── Channel helpers ────────────────────────────────────────────

export type Channel = "ml" | "site" | "atacado" | "shopee" | "tiktok";

/** Canonical ordered list of all sales channels. Use this instead of inline arrays. */
export const CHANNELS: readonly Channel[] = ["site", "atacado", "ml", "shopee", "tiktok"] as const;

export const channelConfig: Record<Channel, { label: string; color: string }> = {
  ml: { label: "Mercado Livre", color: SG_COLORS.ml },
  site: { label: "Site", color: SG_COLORS.site },
  atacado: { label: "Atacado", color: SG_COLORS.atacado },
  shopee: { label: "Shopee", color: SG_COLORS.shopee },
  tiktok: { label: "TikTok Shop", color: SG_COLORS.tiktok },
};

/** Meta ad account ID for the Atacado channel */
export const ATACADO_META_ACCOUNT_ID = "act_1322536366323939";

/** Meta repasses 12% tax on ad spend. Multiply raw spend by this factor. */
export const META_TAX_MULTIPLIER = 1.12;

/** Identity multiplier — we report TikTok ad spend as raw media cost to match Seller Center 1:1. */
export const TIKTOK_ADS_TAX_MULTIPLIER = 1;

// ── Date helpers ───────────────────────────────────────────────

export function parseDate(value: string | number): Date {
  const d = typeof value === "number"
    ? new Date(value < 1e12 ? value * 1000 : value) // Unix timestamp (seconds or ms)
    : new Date(value);
  if (isNaN(d.getTime())) {
    console.warn(`[parseDate] Invalid date value: ${value}`);
  }
  return d;
}

// ── Period comparison ─────────────────────────────────────────

/**
 * Returns the previous period of the same length, ending the day before `range.startDate`.
 * Examples:
 *   Hoje (2026-04-13 → 2026-04-13)       → Ontem (2026-04-12 → 2026-04-12)
 *   7 dias (2026-04-07 → 2026-04-13)     → 7 dias antes (2026-03-31 → 2026-04-06)
 *   30 dias (2026-03-15 → 2026-04-13)    → 30 dias antes (2026-02-13 → 2026-03-14)
 */
export function getPreviousRange(range: { startDate: string; endDate: string }): { startDate: string; endDate: string } {
  const start = new Date(range.startDate + "T12:00:00");
  const end   = new Date(range.endDate   + "T12:00:00");
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const lenDays = Math.round((end.getTime() - start.getTime()) / MS_PER_DAY);

  const prevEnd = new Date(start);
  prevEnd.setDate(prevEnd.getDate() - 1);
  const prevStart = new Date(prevEnd);
  prevStart.setDate(prevStart.getDate() - lenDays);

  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  return { startDate: fmt(prevStart), endDate: fmt(prevEnd) };
}

/**
 * Computes a period-over-period delta between two numeric values.
 * Returns null when comparison isn't meaningful (prev is 0/undefined,
 * current is 0/undefined, or same sign flip that would produce infinity).
 *
 * `invertedColor=true` means lower is better (ads spend, CMV, shipping cost)
 * — in that case, a decrease renders as green/good and an increase as red/bad.
 */
export function computeDelta(
  current: number | null | undefined,
  previous: number | null | undefined,
  invertedColor = false,
): { pct: number; isGood: boolean; previous: number } | null {
  if (previous == null || current == null) return null;
  if (previous === 0) return null; // can't compute % over zero
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  if (!isFinite(pct)) return null;
  const isIncrease = pct >= 0;
  const isGood = invertedColor ? !isIncrease : isIncrease;
  return { pct, isGood, previous };
}
