-- Switch sg_dashboard_rollups refresh to CONCURRENTLY so it doesn't block reads.
-- All 10 matviews already have UNIQUE indexes (required for CONCURRENTLY).

CREATE OR REPLACE FUNCTION public.refresh_sg_dashboard_rollups()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.sg_cancelled_orders_daily;
END;
$$;
