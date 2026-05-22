-- Phase 2a: extend ML & Shopee rollups with per-channel extras so Canais can
-- replace the heavy useMLOrders/useShopeeOrders fetches with a single
-- summary RPC call + a tiny "recent orders" query.

-- =============================================================================
-- ML: add shipping_cost (from orders.seller_shipping_cost)
--     and sale_fee     (from order_items.sale_fee across ALL items, not only
--                       those with valid sku — matches the existing hook)
-- =============================================================================

DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_sku_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_units_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_agg CASCADE;

CREATE MATERIALIZED VIEW public.ml_daily_agg AS
SELECT
  ((date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COUNT(*)::integer AS order_count,
  ROUND(SUM(COALESCE(paid_amount, 0))::numeric, 2) AS revenue,
  ROUND(SUM(COALESCE(seller_shipping_cost, 0))::numeric, 2) AS shipping_cost
FROM public.mercadolivre_orders
WHERE status = 'paid'
  AND date_created IS NOT NULL
GROUP BY ((date_created AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX ml_daily_agg_sale_date_idx ON public.ml_daily_agg (sale_date);

-- units_sold keeps the sku-filtered logic. sale_fee is across ALL items.
CREATE MATERIALIZED VIEW public.ml_daily_units_agg AS
SELECT
  ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COALESCE(SUM(i.quantity) FILTER (WHERE i.sku IS NOT NULL AND i.sku <> ''), 0)::integer AS units_sold,
  ROUND(COALESCE(SUM(i.sale_fee), 0)::numeric, 2) AS sale_fee
FROM public.mercadolivre_orders o
LEFT JOIN public.mercadolivre_order_items i
  ON i.order_id::bigint = o.id
WHERE o.status = 'paid'
  AND o.date_created IS NOT NULL
GROUP BY ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX ml_daily_units_agg_sale_date_idx ON public.ml_daily_units_agg (sale_date);

CREATE MATERIALIZED VIEW public.ml_daily_sku_agg AS
SELECT
  ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  i.sku,
  MAX(i.title) AS title,
  SUM(i.quantity)::integer AS qty,
  ROUND(SUM(COALESCE(i.total_price, i.unit_price * i.quantity, 0))::numeric, 2) AS revenue
FROM public.mercadolivre_orders o
JOIN public.mercadolivre_order_items i
  ON i.order_id::bigint = o.id
WHERE o.status = 'paid'
  AND o.date_created IS NOT NULL
  AND i.sku IS NOT NULL
  AND i.sku <> ''
GROUP BY ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date, i.sku;

CREATE UNIQUE INDEX ml_daily_sku_agg_date_sku_idx ON public.ml_daily_sku_agg (sale_date, sku);
CREATE INDEX ml_daily_sku_agg_sku_idx ON public.ml_daily_sku_agg (sku);

GRANT SELECT ON public.ml_daily_agg, public.ml_daily_units_agg, public.ml_daily_sku_agg TO anon, authenticated, service_role;

-- =============================================================================
-- Shopee: add shipping_cost (from orders.actual_shipping_fee)
-- =============================================================================

DROP MATERIALIZED VIEW IF EXISTS public.shopee_daily_sku_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.shopee_daily_units_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.shopee_daily_agg CASCADE;

CREATE MATERIALIZED VIEW public.shopee_daily_agg AS
WITH order_items_agg AS (
  SELECT order_sn, SUM(discounted_price * quantity) AS items_total
  FROM public.shopee_order_line_items
  GROUP BY order_sn
),
paid_orders AS (
  SELECT
    o.order_sn,
    ((o.create_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
    LEAST(COALESCE(o.total_amount, 0), COALESCE(oia.items_total, 0)) AS rev,
    COALESCE(o.actual_shipping_fee, 0)::numeric AS shipping_fee
  FROM public.shopee_orders o
  LEFT JOIN order_items_agg oia ON oia.order_sn = o.order_sn
  WHERE o.order_status IN ('PROCESSED', 'SHIPPED', 'READY_TO_SHIP', 'TO_CONFIRM_RECEIVE', 'COMPLETED')
    AND o.create_time IS NOT NULL
)
SELECT
  sale_date,
  COUNT(*)::integer AS order_count,
  ROUND(SUM(rev)::numeric, 2) AS revenue,
  ROUND(SUM(shipping_fee)::numeric, 2) AS shipping_cost
FROM paid_orders
GROUP BY sale_date;

CREATE UNIQUE INDEX shopee_daily_agg_sale_date_idx ON public.shopee_daily_agg (sale_date);

CREATE MATERIALIZED VIEW public.shopee_daily_units_agg AS
SELECT
  ((o.create_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COALESCE(SUM(i.quantity), 0)::integer AS units_sold
FROM public.shopee_orders o
LEFT JOIN public.shopee_order_line_items i
  ON i.order_sn = o.order_sn
  AND i.item_sku IS NOT NULL
WHERE o.order_status IN ('PROCESSED', 'SHIPPED', 'READY_TO_SHIP', 'TO_CONFIRM_RECEIVE', 'COMPLETED')
  AND o.create_time IS NOT NULL
GROUP BY ((o.create_time AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX shopee_daily_units_agg_sale_date_idx ON public.shopee_daily_units_agg (sale_date);

CREATE MATERIALIZED VIEW public.shopee_daily_sku_agg AS
SELECT
  ((o.create_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  i.item_sku AS sku,
  MAX(i.item_name) AS title,
  SUM(i.quantity)::integer AS qty,
  ROUND(SUM(COALESCE(i.discounted_price * i.quantity, 0))::numeric, 2) AS revenue
FROM public.shopee_orders o
JOIN public.shopee_order_line_items i ON i.order_sn = o.order_sn
WHERE o.order_status IN ('PROCESSED', 'SHIPPED', 'READY_TO_SHIP', 'TO_CONFIRM_RECEIVE', 'COMPLETED')
  AND o.create_time IS NOT NULL
  AND i.item_sku IS NOT NULL
GROUP BY ((o.create_time AT TIME ZONE 'America/Sao_Paulo'))::date, i.item_sku;

CREATE UNIQUE INDEX shopee_daily_sku_agg_date_sku_idx ON public.shopee_daily_sku_agg (sale_date, sku);
CREATE INDEX shopee_daily_sku_agg_sku_idx ON public.shopee_daily_sku_agg (sku);

GRANT SELECT ON public.shopee_daily_agg, public.shopee_daily_units_agg, public.shopee_daily_sku_agg TO anon, authenticated, service_role;

-- =============================================================================
-- Update get_ml_sales_summary to expose shippingCost and saleFee
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_ml_sales_summary(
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
  days AS (
    SELECT
      a.sale_date,
      a.order_count,
      a.revenue,
      a.shipping_cost,
      COALESCE(u.units_sold, 0) AS units_sold,
      COALESCE(u.sale_fee, 0)   AS sale_fee
    FROM public.ml_daily_agg a
    LEFT JOIN public.ml_daily_units_agg u ON u.sale_date = a.sale_date
    CROSS JOIN bounds
    WHERE a.sale_date BETWEEN bounds.start_d AND bounds.end_d
  ),
  skus AS (
    SELECT
      sku,
      MAX(title) AS title,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM public.ml_daily_sku_agg, bounds
    WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    GROUP BY sku
  )
  SELECT jsonb_build_object(
    'revenue',      ROUND(COALESCE((SELECT SUM(revenue) FROM days), 0)::numeric, 2),
    'orderCount',   COALESCE((SELECT SUM(order_count) FROM days), 0),
    'unitsSold',    COALESCE((SELECT SUM(units_sold) FROM days), 0),
    'shippingCost', ROUND(COALESCE((SELECT SUM(shipping_cost) FROM days), 0)::numeric, 2),
    'saleFee',      ROUND(COALESCE((SELECT SUM(sale_fee) FROM days), 0)::numeric, 2),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('date', sale_date::text, 'revenue', revenue) ORDER BY sale_date)
      FROM days
    ), '[]'::jsonb),
    'bySku', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'qty', qty, 'revenue', revenue))
      FROM skus
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_ml_sales_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

-- =============================================================================
-- Update get_shopee_sales_summary to expose shippingCost
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_shopee_sales_summary(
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
  days AS (
    SELECT
      a.sale_date,
      a.order_count,
      a.revenue,
      a.shipping_cost,
      COALESCE(u.units_sold, 0) AS units_sold
    FROM public.shopee_daily_agg a
    LEFT JOIN public.shopee_daily_units_agg u ON u.sale_date = a.sale_date
    CROSS JOIN bounds
    WHERE a.sale_date BETWEEN bounds.start_d AND bounds.end_d
  ),
  skus AS (
    SELECT
      sku,
      MAX(title) AS title,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM public.shopee_daily_sku_agg, bounds
    WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    GROUP BY sku
  )
  SELECT jsonb_build_object(
    'revenue',      ROUND(COALESCE((SELECT SUM(revenue) FROM days), 0)::numeric, 2),
    'orderCount',   COALESCE((SELECT SUM(order_count) FROM days), 0),
    'unitsSold',    COALESCE((SELECT SUM(units_sold) FROM days), 0),
    'shippingCost', ROUND(COALESCE((SELECT SUM(shipping_cost) FROM days), 0)::numeric, 2),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('date', sale_date::text, 'revenue', revenue) ORDER BY sale_date)
      FROM days
    ), '[]'::jsonb),
    'bySku', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'qty', qty, 'revenue', revenue))
      FROM skus
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_shopee_sales_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

-- Refresh the new matviews so they're populated right away
SELECT public.refresh_sg_dashboard_rollups();

NOTIFY pgrst, 'reload schema';
