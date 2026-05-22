-- Restore SKU-level TikTok Ads allocation after the dashboard moved to rollups.
-- The Top SKUs table needs revenue split by TikTok product_id so ad_spend_products
-- can be allocated back to seller_sku without fetching raw line items in the app.

CREATE MATERIALIZED VIEW IF NOT EXISTS public.tiktok_daily_sku_product_agg AS
WITH filtered AS (
  SELECT
    id,
    paid_time,
    sub_total,
    COALESCE(
      original_total_product_price - COALESCE(seller_discount, 0),
      sub_total,
      0
    ) AS order_revenue_summary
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
    li.product_id,
    li.quantity,
    li.sale_price,
    CASE
      WHEN f.sub_total IS NULL OR f.sub_total = 0 THEN 1::numeric
      ELSE f.order_revenue_summary::numeric / f.sub_total::numeric
    END AS factor
  FROM filtered f
  JOIN public.tiktok_order_line_items li ON li.order_id = f.id
  WHERE li.seller_sku IS NOT NULL
    AND li.product_id IS NOT NULL
    AND li.product_id <> ''
)
SELECT
  sale_date,
  sku,
  product_id,
  ROUND(SUM(COALESCE(sale_price, 0) * COALESCE(quantity, 0) * factor)::numeric, 2) AS revenue
FROM items
GROUP BY sale_date, sku, product_id;

CREATE UNIQUE INDEX IF NOT EXISTS tiktok_daily_sku_product_agg_date_sku_product_idx
  ON public.tiktok_daily_sku_product_agg (sale_date, sku, product_id);
CREATE INDEX IF NOT EXISTS tiktok_daily_sku_product_agg_sku_idx
  ON public.tiktok_daily_sku_product_agg (sku);
CREATE INDEX IF NOT EXISTS tiktok_daily_sku_product_agg_product_idx
  ON public.tiktok_daily_sku_product_agg (product_id);

GRANT SELECT ON public.tiktok_daily_sku_product_agg TO authenticated, service_role;
REVOKE ALL ON public.tiktok_daily_sku_product_agg FROM anon;

CREATE OR REPLACE FUNCTION public.get_tiktok_sku_product_revenue(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH bounds AS (
    SELECT
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_d,
      (p_end AT TIME ZONE 'America/Sao_Paulo')::date AS end_d,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::time < time '23:59:59') AS has_partial_end,
      ((p_end AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS partial_start_at
  ),
  full_rows AS (
    SELECT sku, product_id, revenue
    FROM public.tiktok_daily_sku_product_agg, bounds b
    WHERE sale_date BETWEEN b.start_d AND CASE WHEN b.has_partial_end THEN b.end_d - 1 ELSE b.end_d END
  ),
  partial_order_list AS (
    SELECT
      o.id,
      o.sub_total,
      COALESCE(
        o.original_total_product_price - COALESCE(o.seller_discount, 0),
        o.sub_total,
        0
      )::numeric AS order_revenue_summary
    FROM public.tiktok_orders o
    CROSS JOIN bounds b
    WHERE b.has_partial_end
      AND o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time >= b.partial_start_at
      AND o.paid_time <= p_end
      AND COALESCE(o.order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
      AND COALESCE(o.status, '') NOT IN ('CANCELLED', 'ON_HOLD')
      AND COALESCE(o.return_status, '') NOT IN (
        'RETURN_OR_REFUND_REQUEST_COMPLETE',
        'RETURN_OR_REFUND_REQUEST_SUCCESS'
      )
  ),
  partial_rows AS (
    SELECT
      li.seller_sku AS sku,
      li.product_id,
      ROUND(SUM(
        COALESCE(li.sale_price, 0) *
        COALESCE(li.quantity, 0) *
        CASE
          WHEN ol.sub_total IS NULL OR ol.sub_total = 0 THEN 1::numeric
          ELSE ol.order_revenue_summary / ol.sub_total::numeric
        END
      )::numeric, 2) AS revenue
    FROM partial_order_list ol
    JOIN public.tiktok_order_line_items li ON li.order_id = ol.id
    WHERE li.seller_sku IS NOT NULL
      AND li.product_id IS NOT NULL
      AND li.product_id <> ''
    GROUP BY li.seller_sku, li.product_id
  ),
  combined AS (
    SELECT * FROM full_rows
    UNION ALL
    SELECT * FROM partial_rows
  ),
  by_sku_product AS (
    SELECT
      sku,
      product_id,
      ROUND(SUM(revenue)::numeric, 2) AS revenue
    FROM combined
    GROUP BY sku, product_id
    HAVING ROUND(SUM(revenue)::numeric, 2) <> 0
  ),
  by_sku AS (
    SELECT
      sku,
      jsonb_object_agg(product_id, revenue ORDER BY revenue DESC) AS product_revenue
    FROM by_sku_product
    GROUP BY sku
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('sku', sku, 'productRevenue', product_revenue)
      ORDER BY sku
    ),
    '[]'::jsonb
  )
  FROM by_sku;
$$;

GRANT EXECUTE ON FUNCTION public.get_tiktok_sku_product_revenue(timestamptz, timestamptz)
  TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.get_tiktok_sku_product_revenue(timestamptz, timestamptz)
  FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.refresh_sg_dashboard_rollups()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sku_product_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_statements_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.tiktok_daily_sample_items_agg;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.sg_cancelled_orders_daily;
END;
$$;

-- Keep these sensitive Ads tables closed to anonymous clients while preserving
-- authenticated dashboard reads. The sync worker writes through service_role.
DROP POLICY IF EXISTS "read_all_ad_spend" ON public.ad_spend;
DROP POLICY IF EXISTS "read_all_ad_spend_products" ON public.ad_spend_products;
DROP POLICY IF EXISTS "read_all_ad_spend_creatives" ON public.ad_spend_creatives;
DROP POLICY IF EXISTS "read_all_products" ON public.products;

REVOKE ALL ON public.ad_spend FROM anon, authenticated;
REVOKE ALL ON public.ad_spend_products FROM anon, authenticated;
REVOKE ALL ON public.ad_spend_creatives FROM anon, authenticated;
REVOKE ALL ON public.products FROM anon, authenticated;

GRANT SELECT ON public.ad_spend TO authenticated;
GRANT SELECT ON public.ad_spend_products TO authenticated;
GRANT SELECT ON public.ad_spend_creatives TO authenticated;
GRANT SELECT ON public.products TO authenticated;

CREATE POLICY "read_authenticated_ad_spend"
  ON public.ad_spend
  FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "read_authenticated_ad_spend_products"
  ON public.ad_spend_products
  FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "read_authenticated_ad_spend_creatives"
  ON public.ad_spend_creatives
  FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "read_authenticated_products"
  ON public.products
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE EXECUTE ON FUNCTION public.get_sg_ad_spend_summary(DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sg_ad_spend_summary(DATE, DATE) TO authenticated, service_role;

ALTER FUNCTION public.get_tiktok_sales_summary(timestamptz, timestamptz) SECURITY DEFINER;
ALTER FUNCTION public.get_tiktok_sales_summary(timestamptz, timestamptz) SET search_path = public;
REVOKE EXECUTE ON FUNCTION public.get_tiktok_sales_summary(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_tiktok_sales_summary(timestamptz, timestamptz) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
