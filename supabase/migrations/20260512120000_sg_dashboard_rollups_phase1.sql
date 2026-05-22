-- Phase 1: Pré-agregação do Dashboard SG Hub
--
-- Cria materialized views diárias por canal (ML, Shopee, TikTok, Cancelados)
-- seguindo o padrão já consolidado em ns_daily_agg / ns_daily_units_agg /
-- ns_daily_sku_agg + refresh_ns_mvs() + cron refresh-ns-mvs.
--
-- Reescreve get_ml_sales_summary, get_shopee_sales_summary,
-- get_tiktok_sales_summary e get_cancelled_orders_summary para consultar os
-- rollups, mantendo o JSON de saída idêntico.
--
-- NS (get_ns_sales_summary) já usa rollups e fica intacto.

-- =============================================================================
-- 1. Mercado Livre rollups
-- =============================================================================

DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_sku_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_units_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.ml_daily_agg CASCADE;

CREATE MATERIALIZED VIEW public.ml_daily_agg AS
SELECT
  ((date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COUNT(*)::integer AS order_count,
  ROUND(SUM(COALESCE(paid_amount, 0))::numeric, 2) AS revenue
FROM public.mercadolivre_orders
WHERE status = 'paid'
  AND date_created IS NOT NULL
GROUP BY ((date_created AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX ml_daily_agg_sale_date_idx ON public.ml_daily_agg (sale_date);

CREATE MATERIALIZED VIEW public.ml_daily_units_agg AS
SELECT
  ((o.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COALESCE(SUM(i.quantity), 0)::integer AS units_sold
FROM public.mercadolivre_orders o
LEFT JOIN public.mercadolivre_order_items i
  ON i.order_id::bigint = o.id
  AND i.sku IS NOT NULL
  AND i.sku <> ''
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
-- 2. Shopee rollups
-- =============================================================================

DROP MATERIALIZED VIEW IF EXISTS public.shopee_daily_sku_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.shopee_daily_units_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.shopee_daily_agg CASCADE;

-- Shopee revenue: LEAST(total_amount, items_total) per order.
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
    LEAST(COALESCE(o.total_amount, 0), COALESCE(oia.items_total, 0)) AS rev
  FROM public.shopee_orders o
  LEFT JOIN order_items_agg oia ON oia.order_sn = o.order_sn
  WHERE o.order_status IN ('PROCESSED', 'SHIPPED', 'READY_TO_SHIP', 'TO_CONFIRM_RECEIVE', 'COMPLETED')
    AND o.create_time IS NOT NULL
)
SELECT
  sale_date,
  COUNT(*)::integer AS order_count,
  ROUND(SUM(rev)::numeric, 2) AS revenue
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
-- 3. TikTok rollups
-- =============================================================================
-- Filtered orders use the same rules as the current get_tiktok_sales_summary:
--   - paid_time present and in range
--   - order_type <> 'SELLER_FUND_FREE_SAMPLE'
--   - status NOT IN ('CANCELLED', 'ON_HOLD')
--   - return_status NOT IN ('RETURN_OR_REFUND_REQUEST_COMPLETE', 'RETURN_OR_REFUND_REQUEST_SUCCESS')

DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_sku_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_units_agg CASCADE;
DROP MATERIALIZED VIEW IF EXISTS public.tiktok_daily_agg CASCADE;

CREATE MATERIALIZED VIEW public.tiktok_daily_agg AS
WITH filtered AS (
  SELECT
    id,
    paid_time,
    sub_total,
    COALESCE(
      original_total_product_price - COALESCE(seller_discount, 0),
      sub_total,
      0
    ) AS order_revenue
  FROM public.tiktok_orders
  WHERE paid_time IS NOT NULL
    AND COALESCE(order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
    AND COALESCE(status, '') NOT IN ('CANCELLED', 'ON_HOLD')
    AND COALESCE(return_status, '') NOT IN (
      'RETURN_OR_REFUND_REQUEST_COMPLETE',
      'RETURN_OR_REFUND_REQUEST_SUCCESS'
    )
)
SELECT
  ((paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COUNT(*)::integer AS order_count,
  ROUND(SUM(order_revenue)::numeric, 2) AS revenue
FROM filtered
GROUP BY ((paid_time AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX tiktok_daily_agg_sale_date_idx ON public.tiktok_daily_agg (sale_date);

CREATE MATERIALIZED VIEW public.tiktok_daily_units_agg AS
WITH filtered AS (
  SELECT id, paid_time
  FROM public.tiktok_orders
  WHERE paid_time IS NOT NULL
    AND COALESCE(order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
    AND COALESCE(status, '') NOT IN ('CANCELLED', 'ON_HOLD')
    AND COALESCE(return_status, '') NOT IN (
      'RETURN_OR_REFUND_REQUEST_COMPLETE',
      'RETURN_OR_REFUND_REQUEST_SUCCESS'
    )
)
SELECT
  ((f.paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
  COALESCE(SUM(li.quantity), 0)::integer AS units_sold
FROM filtered f
LEFT JOIN public.tiktok_order_line_items li ON li.order_id = f.id
GROUP BY ((f.paid_time AT TIME ZONE 'America/Sao_Paulo'))::date;

CREATE UNIQUE INDEX tiktok_daily_units_agg_sale_date_idx ON public.tiktok_daily_units_agg (sale_date);

-- bySku in get_tiktok_sales_summary uses per-order revenue proration:
--   factor = order_revenue / sub_total
--   sku_revenue = SUM(sale_price * quantity * factor)
-- We pre-compute this proration in the matview so the RPC just sums by date range.
CREATE MATERIALIZED VIEW public.tiktok_daily_sku_agg AS
WITH filtered AS (
  SELECT
    id,
    paid_time,
    sub_total,
    COALESCE(
      original_total_product_price - COALESCE(seller_discount, 0),
      sub_total,
      0
    ) AS order_revenue
  FROM public.tiktok_orders
  WHERE paid_time IS NOT NULL
    AND COALESCE(order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
    AND COALESCE(status, '') NOT IN ('CANCELLED', 'ON_HOLD')
    AND COALESCE(return_status, '') NOT IN (
      'RETURN_OR_REFUND_REQUEST_COMPLETE',
      'RETURN_OR_REFUND_REQUEST_SUCCESS'
    )
),
items AS (
  SELECT
    ((f.paid_time AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
    li.seller_sku AS sku,
    li.product_name,
    li.quantity,
    li.sale_price,
    f.order_revenue,
    CASE
      WHEN f.sub_total IS NULL OR f.sub_total = 0 THEN 1::numeric
      ELSE f.order_revenue::numeric / f.sub_total::numeric
    END AS factor
  FROM filtered f
  JOIN public.tiktok_order_line_items li ON li.order_id = f.id
  WHERE li.seller_sku IS NOT NULL
)
SELECT
  sale_date,
  sku,
  (ARRAY_AGG(product_name) FILTER (WHERE product_name IS NOT NULL))[1] AS title,
  COALESCE(SUM(quantity), 0)::integer AS qty,
  ROUND(SUM(COALESCE(sale_price, 0) * COALESCE(quantity, 0) * factor)::numeric, 2) AS revenue
FROM items
GROUP BY sale_date, sku;

CREATE UNIQUE INDEX tiktok_daily_sku_agg_date_sku_idx ON public.tiktok_daily_sku_agg (sale_date, sku);
CREATE INDEX tiktok_daily_sku_agg_sku_idx ON public.tiktok_daily_sku_agg (sku);

GRANT SELECT ON public.tiktok_daily_agg, public.tiktok_daily_units_agg, public.tiktok_daily_sku_agg TO anon, authenticated, service_role;

-- =============================================================================
-- 4. Cancelled orders rollup (5 canais unificados)
-- =============================================================================
-- Granularidade: (channel, sale_date). Inclui colunas TikTok-only para
-- preservar tiktokShippingCostLost, tiktokReturnCount, tiktokReturnRevenue.

DROP MATERIALIZED VIEW IF EXISTS public.sg_cancelled_orders_daily CASCADE;

CREATE MATERIALIZED VIEW public.sg_cancelled_orders_daily AS
WITH
ml_rows AS (
  SELECT
    'ml'::text AS channel,
    ((date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
    COALESCE(total_amount, 0)::numeric AS revenue,
    FALSE AS is_tiktok_return,
    0::numeric AS shipping_cost_lost
  FROM public.mercadolivre_orders
  WHERE status = 'cancelled' AND date_created IS NOT NULL
),
site_rows AS (
  SELECT
    'site'::text,
    ((nuvemshop_created_at AT TIME ZONE 'America/Sao_Paulo'))::date,
    COALESCE(total, 0)::numeric,
    FALSE,
    0::numeric
  FROM public.nuvemshop_orders
  WHERE status = 'cancelled'
    AND payment_status IN ('paid', 'refunded')
    AND cancelled_at IS NOT NULL
    AND store_id = '1116055'
    AND nuvemshop_created_at IS NOT NULL
),
atacado_rows AS (
  SELECT
    'atacado'::text,
    ((nuvemshop_created_at AT TIME ZONE 'America/Sao_Paulo'))::date,
    COALESCE(total, 0)::numeric,
    FALSE,
    0::numeric
  FROM public.nuvemshop_orders
  WHERE status = 'cancelled'
    AND payment_status IN ('paid', 'refunded')
    AND cancelled_at IS NOT NULL
    AND store_id = '4766214'
    AND nuvemshop_created_at IS NOT NULL
),
shopee_rows AS (
  SELECT
    'shopee'::text,
    ((create_time AT TIME ZONE 'America/Sao_Paulo'))::date,
    COALESCE(total_amount, 0)::numeric,
    FALSE,
    0::numeric
  FROM public.shopee_orders
  WHERE order_status IN ('CANCELLED', 'TO_RETURN')
    AND pay_time IS NOT NULL
    AND create_time IS NOT NULL
),
-- TikTok: dedup between cancelled and returns on id (matches RPC logic).
-- Returns rows carry shipping_cost_lost; cancelled rows carry 0.
tiktok_combined AS (
  SELECT id, paid_time, COALESCE(sub_total, 0)::numeric AS sub_total,
         0::numeric AS shipping_cost_lost,
         FALSE AS is_return,
         1 AS sort_order
  FROM public.tiktok_orders
  WHERE status IN ('CANCELLED', 'ON_HOLD')
    AND order_type = 'NORMAL'
    AND paid_time IS NOT NULL
  UNION ALL
  SELECT id, paid_time, COALESCE(sub_total, 0),
         COALESCE(shipping_fee_seller_discount, 0),
         TRUE,
         2
  FROM public.tiktok_orders
  WHERE return_status IS NOT NULL
    AND return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL'
    AND order_type = 'NORMAL'
    AND paid_time IS NOT NULL
),
tiktok_dedup AS (
  SELECT DISTINCT ON (id) id, paid_time, sub_total, shipping_cost_lost, is_return
  FROM tiktok_combined
  ORDER BY id, sort_order
),
tiktok_rows AS (
  SELECT
    'tiktok'::text,
    ((paid_time AT TIME ZONE 'America/Sao_Paulo'))::date,
    sub_total,
    is_return,
    shipping_cost_lost
  FROM tiktok_dedup
),
unified AS (
  SELECT * FROM ml_rows
  UNION ALL SELECT * FROM site_rows
  UNION ALL SELECT * FROM atacado_rows
  UNION ALL SELECT * FROM shopee_rows
  UNION ALL SELECT * FROM tiktok_rows
)
SELECT
  channel,
  sale_date,
  COUNT(*)::integer AS orders,
  ROUND(SUM(revenue)::numeric, 2) AS revenue,
  ROUND(SUM(CASE WHEN is_tiktok_return THEN shipping_cost_lost ELSE 0 END)::numeric, 2) AS tiktok_shipping_cost_lost,
  COUNT(*) FILTER (WHERE is_tiktok_return)::integer AS tiktok_return_count,
  ROUND(SUM(CASE WHEN is_tiktok_return THEN revenue ELSE 0 END)::numeric, 2) AS tiktok_return_revenue
FROM unified
GROUP BY channel, sale_date;

CREATE UNIQUE INDEX sg_cancelled_orders_daily_channel_date_idx
  ON public.sg_cancelled_orders_daily (channel, sale_date);
CREATE INDEX sg_cancelled_orders_daily_date_idx
  ON public.sg_cancelled_orders_daily (sale_date);

GRANT SELECT ON public.sg_cancelled_orders_daily TO anon, authenticated, service_role;

-- =============================================================================
-- 5. Refresh function + pg_cron schedule (every 15 min)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.refresh_sg_dashboard_rollups()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW public.ml_daily_agg;
  REFRESH MATERIALIZED VIEW public.ml_daily_units_agg;
  REFRESH MATERIALIZED VIEW public.ml_daily_sku_agg;
  REFRESH MATERIALIZED VIEW public.shopee_daily_agg;
  REFRESH MATERIALIZED VIEW public.shopee_daily_units_agg;
  REFRESH MATERIALIZED VIEW public.shopee_daily_sku_agg;
  REFRESH MATERIALIZED VIEW public.tiktok_daily_agg;
  REFRESH MATERIALIZED VIEW public.tiktok_daily_units_agg;
  REFRESH MATERIALIZED VIEW public.tiktok_daily_sku_agg;
  REFRESH MATERIALIZED VIEW public.sg_cancelled_orders_daily;
END;
$$;

GRANT EXECUTE ON FUNCTION public.refresh_sg_dashboard_rollups() TO authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sg_dashboard_rollups_refresh') THEN
      PERFORM cron.unschedule('sg_dashboard_rollups_refresh');
    END IF;

    PERFORM cron.schedule(
      'sg_dashboard_rollups_refresh',
      '*/15 * * * *',
      'SELECT public.refresh_sg_dashboard_rollups();'
    );
  END IF;
EXCEPTION
  WHEN insufficient_privilege OR undefined_table OR undefined_function THEN
    RAISE NOTICE 'pg_cron schedule unavailable; refresh function was created without schedule';
END;
$$;

-- =============================================================================
-- 6. Rewrite RPCs to consume rollups
-- =============================================================================

-- ---- get_ml_sales_summary ----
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
    SELECT a.sale_date, a.order_count, a.revenue, COALESCE(u.units_sold, 0) AS units_sold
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
    'revenue',    ROUND(COALESCE((SELECT SUM(revenue) FROM days), 0)::numeric, 2),
    'orderCount', COALESCE((SELECT SUM(order_count) FROM days), 0),
    'unitsSold',  COALESCE((SELECT SUM(units_sold) FROM days), 0),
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

-- ---- get_shopee_sales_summary ----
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
    SELECT a.sale_date, a.order_count, a.revenue, COALESCE(u.units_sold, 0) AS units_sold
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
    'revenue',    ROUND(COALESCE((SELECT SUM(revenue) FROM days), 0)::numeric, 2),
    'orderCount', COALESCE((SELECT SUM(order_count) FROM days), 0),
    'unitsSold',  COALESCE((SELECT SUM(units_sold) FROM days), 0),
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

-- ---- get_tiktok_sales_summary ----
CREATE OR REPLACE FUNCTION public.get_tiktok_sales_summary(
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
    SELECT a.sale_date, a.order_count, a.revenue, COALESCE(u.units_sold, 0) AS units_sold
    FROM public.tiktok_daily_agg a
    LEFT JOIN public.tiktok_daily_units_agg u ON u.sale_date = a.sale_date
    CROSS JOIN bounds
    WHERE a.sale_date BETWEEN bounds.start_d AND bounds.end_d
  ),
  skus AS (
    SELECT
      sku,
      (ARRAY_AGG(title) FILTER (WHERE title IS NOT NULL))[1] AS title,
      SUM(qty)::integer AS qty,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM public.tiktok_daily_sku_agg, bounds
    WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    GROUP BY sku
  )
  SELECT jsonb_build_object(
    'revenue',    ROUND(COALESCE((SELECT SUM(revenue) FROM days), 0)::numeric, 2),
    'orderCount', COALESCE((SELECT SUM(order_count) FROM days), 0),
    'unitsSold',  COALESCE((SELECT SUM(units_sold) FROM days), 0),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('date', sale_date::text, 'revenue', revenue) ORDER BY sale_date)
      FROM days
    ), '[]'::jsonb),
    'bySku', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'qty', qty, 'revenue', revenue) ORDER BY revenue DESC)
      FROM skus
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_tiktok_sales_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

-- ---- get_cancelled_orders_summary ----
CREATE OR REPLACE FUNCTION public.get_cancelled_orders_summary(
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
  per_channel AS (
    SELECT
      channel,
      SUM(revenue)::numeric AS revenue,
      SUM(orders)::bigint AS orders,
      SUM(tiktok_shipping_cost_lost)::numeric AS tiktok_shipping_cost_lost,
      SUM(tiktok_return_count)::bigint AS tiktok_return_count,
      SUM(tiktok_return_revenue)::numeric AS tiktok_return_revenue
    FROM public.sg_cancelled_orders_daily, bounds
    WHERE sale_date BETWEEN bounds.start_d AND bounds.end_d
    GROUP BY channel
  ),
  totals AS (
    SELECT
      COALESCE(SUM(revenue), 0) AS revenue,
      COALESCE(SUM(orders), 0) AS orders,
      COALESCE(SUM(tiktok_shipping_cost_lost), 0) AS tiktok_shipping_cost_lost,
      COALESCE(SUM(tiktok_return_count), 0) AS tiktok_return_count,
      COALESCE(SUM(tiktok_return_revenue), 0) AS tiktok_return_revenue
    FROM per_channel
  )
  SELECT jsonb_build_object(
    'totalCancelledRevenue', (SELECT revenue FROM totals),
    'totalCancelledOrders',  (SELECT orders FROM totals),
    'byChannel', jsonb_build_object(
      'ml',      jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'ml'), 0),
                                    'orders',  COALESCE((SELECT orders  FROM per_channel WHERE channel = 'ml'), 0)),
      'site',    jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'site'), 0),
                                    'orders',  COALESCE((SELECT orders  FROM per_channel WHERE channel = 'site'), 0)),
      'atacado', jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'atacado'), 0),
                                    'orders',  COALESCE((SELECT orders  FROM per_channel WHERE channel = 'atacado'), 0)),
      'shopee',  jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'shopee'), 0),
                                    'orders',  COALESCE((SELECT orders  FROM per_channel WHERE channel = 'shopee'), 0)),
      'tiktok',  jsonb_build_object('revenue', COALESCE((SELECT revenue FROM per_channel WHERE channel = 'tiktok'), 0),
                                    'orders',  COALESCE((SELECT orders  FROM per_channel WHERE channel = 'tiktok'), 0))
    ),
    'tiktokShippingCostLost', (SELECT tiktok_shipping_cost_lost FROM totals),
    'tiktokReturnCount',      (SELECT tiktok_return_count FROM totals),
    'tiktokReturnRevenue',    (SELECT tiktok_return_revenue FROM totals)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_cancelled_orders_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
