-- Precompute the detailed Mercado Livre finance rows used by the UI table.
--
-- The finance screen should not query ml_order_finance_summary directly for the
-- "Pedidos" grid: that view reconciles orders, billing, payments and Account
-- Money every time it is read. This materialized view keeps only already
-- settled orders, so the UI can show consolidated rows quickly.

DROP MATERIALIZED VIEW IF EXISTS public.ml_finance_consolidated_orders;

CREATE MATERIALIZED VIEW public.ml_finance_consolidated_orders AS
SELECT
  order_id,
  date_created,
  status,
  paid_amount,
  seller_shipping_cost,
  legacy_sale_fee_amount,
  payment_ids,
  transaction_amount,
  total_paid_amount,
  payment_net_received_amount,
  money_release_date,
  money_release_status,
  sale_fee_net,
  ml_fee_effective,
  mp_fee_effective,
  financing_fee_effective,
  shipping_fee_effective,
  taxes_effective,
  charges_total_effective,
  settlement_net_amount,
  settlement_fee_amount,
  settlement_coupon_amount,
  settlement_source_ids,
  settlement_movement_count,
  finance_status,
  coverage_source,
  expected_shipping_amount,
  expected_fee_floor_amount
FROM public.ml_order_finance_summary
WHERE status = 'paid'
  AND finance_status = 'settled'
  AND date_created IS NOT NULL;

CREATE UNIQUE INDEX ml_finance_consolidated_orders_order_id_idx
  ON public.ml_finance_consolidated_orders (order_id);

CREATE INDEX ml_finance_consolidated_orders_date_created_idx
  ON public.ml_finance_consolidated_orders (date_created DESC);

GRANT SELECT ON public.ml_finance_consolidated_orders
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.refresh_sg_dashboard_rollups()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_order_seller_coupon_summary;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_finance_consolidated_orders;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_orders_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sku_product_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_statements_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sample_items_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.sg_cancelled_orders_daily;
END;
$function$;

NOTIFY pgrst, 'reload schema';
