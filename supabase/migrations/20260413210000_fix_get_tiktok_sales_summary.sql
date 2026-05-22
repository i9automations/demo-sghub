-- Fix get_tiktok_sales_summary RPC
--
-- Bugs in the previous version:
--   1. Revenue was summing `sub_total` instead of the correct TikTok payout
--      formula `original_total_product_price - seller_discount`. The sub_total
--      column already excludes the platform_discount that TikTok pays us on
--      top, so summing it undercounts real revenue.
--   2. Orders with return_status in COMPLETE/SUCCESS (already refunded) were
--      being counted in revenue/orderCount.
--
-- This version matches the client-side logic in src/hooks/useTiktokOrders.ts,
-- which is what Canais.tsx already uses correctly.

DROP FUNCTION IF EXISTS public.get_tiktok_sales_summary(timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.get_tiktok_sales_summary(text, text);

CREATE OR REPLACE FUNCTION public.get_tiktok_sales_summary(
  p_start timestamptz,
  p_end   timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH filtered_orders AS (
    SELECT
      o.id,
      o.paid_time,
      o.sub_total,
      COALESCE(
        o.original_total_product_price - COALESCE(o.seller_discount, 0),
        o.sub_total,
        0
      ) AS order_revenue
    FROM public.tiktok_orders o
    WHERE o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time <= p_end
      AND COALESCE(o.order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
      AND COALESCE(o.status, '') NOT IN ('CANCELLED', 'ON_HOLD')
      AND COALESCE(o.return_status, '') NOT IN (
        'RETURN_OR_REFUND_REQUEST_COMPLETE',
        'RETURN_OR_REFUND_REQUEST_SUCCESS'
      )
  ),
  order_items AS (
    SELECT
      li.order_id,
      li.seller_sku,
      li.quantity,
      li.sale_price,
      li.product_name,
      fo.order_revenue,
      CASE
        WHEN fo.sub_total IS NULL OR fo.sub_total = 0 THEN 1::numeric
        ELSE fo.order_revenue::numeric / fo.sub_total::numeric
      END AS factor
    FROM public.tiktok_order_line_items li
    JOIN filtered_orders fo ON fo.id = li.order_id
  ),
  totals AS (
    SELECT
      COALESCE(SUM(order_revenue), 0) AS revenue,
      COUNT(*)                         AS order_count
    FROM filtered_orders
  ),
  units AS (
    SELECT COALESCE(SUM(quantity), 0) AS units_sold
    FROM order_items
  ),
  by_date AS (
    SELECT
      to_char((paid_time AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS date,
      SUM(order_revenue)                                                         AS revenue
    FROM filtered_orders
    GROUP BY 1
    ORDER BY 1
  ),
  by_sku AS (
    SELECT
      seller_sku                                                                       AS sku,
      (ARRAY_AGG(product_name) FILTER (WHERE product_name IS NOT NULL))[1]             AS title,
      COALESCE(SUM(quantity), 0)                                                        AS qty,
      COALESCE(SUM(COALESCE(sale_price, 0) * COALESCE(quantity, 0) * factor), 0)        AS revenue
    FROM order_items
    WHERE seller_sku IS NOT NULL
    GROUP BY seller_sku
    ORDER BY SUM(COALESCE(sale_price, 0) * COALESCE(quantity, 0) * factor) DESC
  )
  SELECT jsonb_build_object(
    'revenue',    (SELECT revenue     FROM totals),
    'orderCount', (SELECT order_count FROM totals),
    'unitsSold',  (SELECT units_sold  FROM units),
    'byDate', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('date', date, 'revenue', revenue))
         FROM by_date),
      '[]'::jsonb
    ),
    'bySku', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object(
         'sku',     sku,
         'title',   title,
         'qty',     qty,
         'revenue', revenue
       ))
         FROM by_sku),
      '[]'::jsonb
    )
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_tiktok_sales_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;
