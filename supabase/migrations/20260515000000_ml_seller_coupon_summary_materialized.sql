-- Materialize ml_order_seller_coupon_summary to unblock the Dashboard.
--
-- Background:
-- The 2026-05-14 ML finance reconciliation work (migration 20260514210000_*)
-- created ml_order_seller_coupon_summary as a plain VIEW and made
-- get_ml_sales_summary LEFT JOIN it on the partial (today) path. Every
-- Dashboard call now scans the full mercadopago_account_money_movements
-- table (~200k rows / ~344 MB) through a 9-column ROW_NUMBER() window — a
-- ~3s best case with ~80 MB of temp-file spill, blowing past the 4 s client
-- RPC timeout under any cron contention. End result: "Carregando" hangs.
--
-- Fix: promote ml_order_seller_coupon_summary to a MATERIALIZED VIEW with a
-- unique index on order_id, refresh it CONCURRENTLY at the head of
-- refresh_sg_dashboard_rollups so the rest of the rollup chain reads fresh
-- data, and let the get_*_sales_summary partial path turn its join into a
-- cheap index lookup instead of re-aggregating the whole movements table.

DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_sku_agg;
DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_agg;
DROP VIEW IF EXISTS public.ml_order_seller_coupon_summary;

CREATE MATERIALIZED VIEW public.ml_order_seller_coupon_summary AS
WITH account_money_deduped AS (
  SELECT *
  FROM (
    SELECT
      m.*,
      ROW_NUMBER() OVER (
        PARTITION BY
          COALESCE(m.source_id, ''),
          COALESCE(m.order_id, ''),
          COALESCE(m.external_reference, ''),
          COALESCE(m.transaction_type, ''),
          COALESCE(m.raw_row->>'TRANSACTION_DATE', ''),
          COALESCE(m.raw_row->>'SETTLEMENT_DATE', ''),
          COALESCE(m.transaction_amount::text, ''),
          COALESCE(m.settlement_net_amount::text, ''),
          COALESCE(m.real_amount::text, '')
        ORDER BY m.synced_at DESC, m.report_id DESC, m.id DESC
      ) AS dedupe_rank
    FROM public.mercadopago_account_money_movements m
    WHERE COALESCE(m.order_id, m.external_reference) IS NOT NULL
      AND (m.transaction_type IS NULL OR m.transaction_type = 'SETTLEMENT')
  ) ranked
  WHERE dedupe_rank = 1
)
SELECT
  COALESCE(order_id, external_reference) AS order_id,
  ROUND(ABS(COALESCE(SUM(coupon_amount), 0))::numeric, 2) AS seller_coupon_amount
FROM account_money_deduped
GROUP BY COALESCE(order_id, external_reference);

CREATE UNIQUE INDEX ml_order_seller_coupon_summary_order_id_idx
  ON public.ml_order_seller_coupon_summary (order_id);

GRANT SELECT ON public.ml_order_seller_coupon_summary
  TO anon, authenticated, service_role;

-- Recreate dependent rollups with identical definitions (only the
-- underlying view kind changed).
CREATE MATERIALIZED VIEW public.ml_daily_agg AS
SELECT
  ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COUNT(*)::integer AS order_count,
  ROUND(SUM(GREATEST(
    COALESCE(o.paid_amount, o.total_amount, 0)::numeric
    - COALESCE(sc.seller_coupon_amount, 0)::numeric,
    0
  ))::numeric, 2) AS revenue,
  ROUND(SUM(COALESCE(sc.seller_coupon_amount, 0))::numeric, 2) AS seller_coupon_amount,
  ROUND(SUM(COALESCE(o.seller_shipping_cost, 0))::numeric, 2) AS shipping_cost
FROM public.mercadolivre_orders o
LEFT JOIN public.ml_order_seller_coupon_summary sc
  ON sc.order_id = o.id::text
WHERE o.status = 'paid'
  AND o.date_created IS NOT NULL
GROUP BY ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX ml_daily_agg_sale_date_idx
  ON public.ml_daily_agg (sale_date);

CREATE MATERIALIZED VIEW public.ml_daily_sku_agg AS
WITH order_item_rows AS (
  SELECT
    o.id AS order_id,
    ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
    i.sku,
    i.title,
    COALESCE(i.quantity, 0)::numeric AS quantity,
    COALESCE(i.total_price, i.unit_price * i.quantity, 0)::numeric AS gross_item_amount,
    GREATEST(
      COALESCE(o.paid_amount, o.total_amount, 0)::numeric
      - COALESCE(sc.seller_coupon_amount, 0)::numeric,
      0
    ) AS net_order_amount
  FROM public.mercadolivre_orders o
  JOIN public.mercadolivre_order_items i
    ON i.order_id::bigint = o.id
  LEFT JOIN public.ml_order_seller_coupon_summary sc
    ON sc.order_id = o.id::text
  WHERE o.status = 'paid'
    AND o.date_created IS NOT NULL
    AND i.sku IS NOT NULL
    AND i.sku <> ''
),
order_item_totals AS (
  SELECT
    order_id,
    SUM(gross_item_amount)::numeric AS gross_items_amount
  FROM order_item_rows
  GROUP BY order_id
)
SELECT
  r.sale_date,
  r.sku,
  MAX(r.title) AS title,
  SUM(r.quantity)::integer AS qty,
  ROUND(SUM(
    CASE
      WHEN t.gross_items_amount > 0
      THEN r.gross_item_amount * (r.net_order_amount / t.gross_items_amount)
      ELSE r.gross_item_amount
    END
  )::numeric, 2) AS revenue
FROM order_item_rows r
JOIN order_item_totals t ON t.order_id = r.order_id
GROUP BY r.sale_date, r.sku;

CREATE UNIQUE INDEX ml_daily_sku_agg_date_sku_idx
  ON public.ml_daily_sku_agg (sale_date, sku);
CREATE INDEX ml_daily_sku_agg_sku_idx
  ON public.ml_daily_sku_agg (sku);

GRANT SELECT ON public.ml_daily_agg, public.ml_daily_sku_agg
  TO anon, authenticated, service_role;

-- Refresh the new coupon-summary matview first so the rollups that read it
-- (ml_daily_agg, ml_daily_sku_agg) pick up the latest values in the same
-- cron tick. CONCURRENTLY everywhere — none of these refreshes block reads.
CREATE OR REPLACE FUNCTION public.refresh_sg_dashboard_rollups()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_order_seller_coupon_summary;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.ml_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.shopee_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_orders_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_units_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sku_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_statements_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sample_items_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.sg_cancelled_orders_daily;
END;
$function$;

NOTIFY pgrst, 'reload schema';
