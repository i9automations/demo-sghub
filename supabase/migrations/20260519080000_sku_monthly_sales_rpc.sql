-- =============================================================================
-- get_sku_monthly_sales — per-SKU per-month qty + revenue across all channels.
--
-- Used by the Supply > Planejamento de Demanda page (CMV% column tooltip).
--
-- Reads from the existing materialized views ml/ns/shopee/tiktok_daily_sku_agg,
-- so it inherits their refresh cadence (cron jobs already in place).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_sku_monthly_sales(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH bounds AS (
    SELECT
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_d,
      (p_end   AT TIME ZONE 'America/Sao_Paulo')::date AS end_d
  ),
  raw AS (
    SELECT sale_date, sku, qty, revenue FROM public.ml_daily_sku_agg, bounds
      WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    UNION ALL
    SELECT sale_date, sku, qty, revenue FROM public.ns_daily_sku_agg, bounds
      WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    UNION ALL
    SELECT sale_date, sku, qty, revenue FROM public.shopee_daily_sku_agg, bounds
      WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    UNION ALL
    SELECT sale_date, sku, qty, revenue FROM public.tiktok_daily_sku_agg, bounds
      WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
  ),
  rolled AS (
    SELECT
      sku,
      to_char(sale_date, 'YYYY-MM') AS month_key,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM raw
    WHERE sku IS NOT NULL AND sku <> ''
    GROUP BY sku, to_char(sale_date, 'YYYY-MM')
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'sku', sku,
    'monthKey', month_key,
    'qty', qty,
    'revenue', revenue
  )), '[]'::jsonb)
  FROM rolled;
$$;

GRANT EXECUTE ON FUNCTION public.get_sku_monthly_sales(timestamptz, timestamptz)
  TO anon, authenticated, service_role;
