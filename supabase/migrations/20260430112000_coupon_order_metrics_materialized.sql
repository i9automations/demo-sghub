DROP MATERIALIZED VIEW IF EXISTS public.sg_coupon_order_metrics;

CREATE MATERIALIZED VIEW public.sg_coupon_order_metrics AS
SELECT
  o.id::text AS order_id,
  coupon.coupon_position::integer AS coupon_position,
  normalized.coupon_code,
  (o.nuvemshop_created_at AT TIME ZONE 'America/Sao_Paulo')::date AS metric_date,
  o.nuvemshop_created_at,
  (
    o.payment_status = 'paid'
    AND NOT (o.status = 'cancelled' AND o.payment_status IN ('paid', 'refunded') AND o.cancelled_at IS NOT NULL)
  ) AS is_paid,
  (
    o.status = 'cancelled'
    AND o.payment_status IN ('paid', 'refunded')
    AND o.cancelled_at IS NOT NULL
  ) AS is_cancelled,
  COALESCE(o.total, 0)::numeric / NULLIF(cardinality(o.coupon_codes)::numeric, 0) AS revenue_share,
  COALESCE(NULLIF(o.discount_coupon, 0), o.discount, 0)::numeric / NULLIF(cardinality(o.coupon_codes)::numeric, 0) AS discount_share
FROM public.nuvemshop_orders o
CROSS JOIN LATERAL unnest(o.coupon_codes) WITH ORDINALITY AS coupon(code, coupon_position)
CROSS JOIN LATERAL (
  SELECT upper(trim(coupon.code)) AS coupon_code
) normalized
WHERE o.store_id = '1116055'
  AND cardinality(o.coupon_codes) > 0
  AND normalized.coupon_code <> ''
WITH DATA;

CREATE UNIQUE INDEX IF NOT EXISTS sg_coupon_order_metrics_order_coupon_idx
  ON public.sg_coupon_order_metrics (order_id, coupon_position);

CREATE INDEX IF NOT EXISTS sg_coupon_order_metrics_date_idx
  ON public.sg_coupon_order_metrics (metric_date);

CREATE INDEX IF NOT EXISTS sg_coupon_order_metrics_coupon_idx
  ON public.sg_coupon_order_metrics (coupon_code);

CREATE INDEX IF NOT EXISTS sg_coupon_order_metrics_paid_date_coupon_idx
  ON public.sg_coupon_order_metrics (metric_date, coupon_code)
  WHERE is_paid;

GRANT SELECT ON public.sg_coupon_order_metrics TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.refresh_sg_coupon_order_metrics()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW public.sg_coupon_order_metrics;
END;
$$;

GRANT EXECUTE ON FUNCTION public.refresh_sg_coupon_order_metrics() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_site_coupon_affiliate_summary(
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
      (p_start AT TIME ZONE 'America/Sao_Paulo')::date AS start_date,
      (p_end AT TIME ZONE 'America/Sao_Paulo')::date AS end_date
  ),
  period_rows AS (
    SELECT
      m.order_id,
      m.coupon_code,
      COALESCE(a.attribution_type, public.sg_infer_coupon_attribution(m.coupon_code)) AS attribution_type,
      CASE
        WHEN a.coupon_code IS NOT NULL THEN COALESCE(a.source, 'manual')
        WHEN public.sg_infer_coupon_attribution(m.coupon_code) <> 'sem_vinculo' THEN 'automatico'
        ELSE 'pedido'
      END AS attribution_source,
      m.nuvemshop_created_at,
      m.is_paid,
      m.is_cancelled,
      m.revenue_share,
      m.discount_share
    FROM public.sg_coupon_order_metrics m
    CROSS JOIN bounds
    LEFT JOIN public.sg_coupon_attributions a
      ON a.coupon_code = m.coupon_code
    WHERE m.metric_date >= bounds.start_date
      AND m.metric_date <= bounds.end_date
      AND m.nuvemshop_created_at >= p_start
      AND m.nuvemshop_created_at <= p_end
  ),
  summary AS (
    SELECT
      COALESCE(SUM(revenue_share) FILTER (WHERE is_paid), 0) AS total_coupon_revenue,
      COALESCE(SUM(revenue_share) FILTER (WHERE is_paid AND attribution_type <> 'sem_vinculo'), 0) AS attributed_revenue,
      COUNT(DISTINCT order_id) FILTER (WHERE is_paid AND attribution_type <> 'sem_vinculo') AS attributed_orders,
      COALESCE(SUM(discount_share) FILTER (WHERE is_paid AND attribution_type <> 'sem_vinculo'), 0) AS attributed_discount,
      COALESCE(SUM(revenue_share) FILTER (WHERE is_paid AND attribution_type = 'sem_vinculo'), 0) AS unlinked_revenue,
      COALESCE(SUM(revenue_share) FILTER (WHERE is_cancelled AND attribution_type <> 'sem_vinculo'), 0) AS cancelled_revenue,
      COUNT(DISTINCT order_id) FILTER (WHERE is_cancelled AND attribution_type <> 'sem_vinculo') AS cancelled_orders,
      COUNT(DISTINCT coupon_code) AS coupons_in_period
    FROM period_rows
  ),
  by_type AS (
    SELECT
      attribution_type,
      public.sg_coupon_attribution_label(attribution_type) AS label,
      COALESCE(SUM(revenue_share) FILTER (WHERE is_paid), 0) AS paid_revenue,
      COUNT(DISTINCT order_id) FILTER (WHERE is_paid) AS paid_orders,
      COALESCE(SUM(revenue_share) FILTER (WHERE is_cancelled), 0) AS cancelled_revenue,
      COUNT(DISTINCT order_id) FILTER (WHERE is_cancelled) AS cancelled_orders,
      COALESCE(SUM(discount_share) FILTER (WHERE is_paid), 0) AS discount
    FROM period_rows
    GROUP BY attribution_type
  ),
  by_coupon AS (
    SELECT
      coupon_code,
      attribution_type,
      public.sg_coupon_attribution_label(attribution_type) AS label,
      MIN(attribution_source) AS source,
      COALESCE(SUM(revenue_share) FILTER (WHERE is_paid), 0) AS paid_revenue,
      COUNT(DISTINCT order_id) FILTER (WHERE is_paid) AS paid_orders,
      COALESCE(SUM(revenue_share) FILTER (WHERE is_cancelled), 0) AS cancelled_revenue,
      COUNT(DISTINCT order_id) FILTER (WHERE is_cancelled) AS cancelled_orders,
      COALESCE(SUM(discount_share) FILTER (WHERE is_paid), 0) AS discount,
      MAX(nuvemshop_created_at) AS last_seen
    FROM period_rows
    GROUP BY coupon_code, attribution_type
  ),
  attribution_counts AS (
    WITH seen AS (
      SELECT DISTINCT coupon_code
      FROM public.sg_coupon_order_metrics
    ),
    all_known AS (
      SELECT
        COALESCE(a.coupon_code, s.coupon_code) AS coupon_code,
        COALESCE(a.attribution_type, public.sg_infer_coupon_attribution(s.coupon_code)) AS attribution_type
      FROM public.sg_coupon_attributions a
      FULL OUTER JOIN seen s
        ON s.coupon_code = a.coupon_code
    )
    SELECT
      COUNT(*) FILTER (WHERE attribution_type <> 'sem_vinculo') AS linked_coupon_count,
      COUNT(*) FILTER (WHERE attribution_type = 'sem_vinculo') AS unlinked_coupon_count
    FROM all_known
  )
  SELECT jsonb_build_object(
    'summary', jsonb_build_object(
      'totalCouponRevenue', (SELECT total_coupon_revenue FROM summary),
      'attributedRevenue', (SELECT attributed_revenue FROM summary),
      'attributedOrders', (SELECT attributed_orders FROM summary),
      'attributedDiscount', (SELECT attributed_discount FROM summary),
      'unlinkedRevenue', (SELECT unlinked_revenue FROM summary),
      'cancelledRevenue', (SELECT cancelled_revenue FROM summary),
      'cancelledOrders', (SELECT cancelled_orders FROM summary),
      'linkedCouponCount', (SELECT linked_coupon_count FROM attribution_counts),
      'unlinkedCouponCount', (SELECT unlinked_coupon_count FROM attribution_counts),
      'couponsInPeriod', (SELECT coupons_in_period FROM summary)
    ),
    'byType', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'attributionType', attribution_type,
        'label', label,
        'paidRevenue', paid_revenue,
        'paidOrders', paid_orders,
        'cancelledRevenue', cancelled_revenue,
        'cancelledOrders', cancelled_orders,
        'discount', discount
      ) ORDER BY paid_revenue DESC)
      FROM by_type
    ), '[]'::jsonb),
    'byCoupon', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'coupon', coupon_code,
        'attributionType', attribution_type,
        'label', label,
        'source', source,
        'paidRevenue', paid_revenue,
        'paidOrders', paid_orders,
        'cancelledRevenue', cancelled_revenue,
        'cancelledOrders', cancelled_orders,
        'discount', discount,
        'lastSeen', last_seen
      ) ORDER BY paid_revenue DESC)
      FROM by_coupon
    ), '[]'::jsonb)
  );
$$;

CREATE OR REPLACE FUNCTION public.get_site_coupon_config(
  p_search text DEFAULT '',
  p_filter text DEFAULT 'unlinked',
  p_limit integer DEFAULT 300,
  p_start timestamptz DEFAULT NULL,
  p_end timestamptz DEFAULT NULL,
  p_attribution_type text DEFAULT 'all'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH bounds AS (
    SELECT
      GREATEST(
        (COALESCE(p_start, now() - interval '30 days') AT TIME ZONE 'America/Sao_Paulo')::date,
        ((now() - interval '30 days') AT TIME ZONE 'America/Sao_Paulo')::date
      ) AS start_date,
      (COALESCE(p_end, now()) AT TIME ZONE 'America/Sao_Paulo')::date AS end_date,
      GREATEST(COALESCE(p_start, now() - interval '30 days'), now() - interval '30 days') AS start_at,
      COALESCE(p_end, now()) AS end_at
  ),
  filters AS (
    SELECT
      lower(COALESCE(NULLIF(p_filter, ''), 'unlinked')) AS status_filter,
      lower(COALESCE(NULLIF(p_attribution_type, ''), 'all')) AS attribution_filter
  ),
  recent_sales AS (
    SELECT
      m.coupon_code,
      MAX(m.nuvemshop_created_at) AS last_seen,
      COALESCE(SUM(m.revenue_share), 0) AS paid_revenue,
      COUNT(DISTINCT m.order_id) AS paid_orders
    FROM public.sg_coupon_order_metrics m
    CROSS JOIN bounds
    WHERE m.metric_date >= bounds.start_date
      AND m.metric_date <= bounds.end_date
      AND m.nuvemshop_created_at >= bounds.start_at
      AND m.nuvemshop_created_at <= bounds.end_at
      AND m.is_paid
    GROUP BY m.coupon_code
  ),
  all_coupons AS (
    SELECT
      coupon_key.coupon_code,
      COALESCE(a.attribution_type, inferred.attribution_type) AS attribution_type,
      CASE
        WHEN a.coupon_code IS NOT NULL THEN COALESCE(a.source, 'manual')
        WHEN inferred.attribution_type <> 'sem_vinculo' THEN 'automatico'
        ELSE 'pedido'
      END AS source,
      s.last_seen,
      (s.coupon_code IS NOT NULL) AS seen_in_orders,
      COALESCE(s.paid_revenue, 0) AS paid_revenue,
      COALESCE(s.paid_orders, 0) AS paid_orders
    FROM public.sg_coupon_attributions a
    FULL OUTER JOIN recent_sales s
      ON s.coupon_code = a.coupon_code
    CROSS JOIN LATERAL (
      SELECT COALESCE(a.coupon_code, s.coupon_code) AS coupon_code
    ) coupon_key
    CROSS JOIN LATERAL (
      SELECT public.sg_infer_coupon_attribution(coupon_key.coupon_code) AS attribution_type
    ) inferred
    WHERE coupon_key.coupon_code IS NOT NULL
  ),
  filtered AS (
    SELECT all_coupons.*
    FROM all_coupons
    CROSS JOIN filters
    WHERE (
      COALESCE(p_search, '') = ''
      OR coupon_code ILIKE '%' || p_search || '%'
      OR public.sg_coupon_attribution_label(attribution_type) ILIKE '%' || p_search || '%'
    )
      AND (
        status_filter = 'all'
        OR (status_filter = 'used' AND seen_in_orders)
        OR (status_filter = 'unlinked' AND attribution_type = 'sem_vinculo')
      )
      AND (
        attribution_filter = 'all'
        OR attribution_type = attribution_filter
      )
  ),
  limited AS (
    SELECT *
    FROM filtered
    ORDER BY
      CASE WHEN attribution_type = 'sem_vinculo' THEN 0 ELSE 1 END,
      paid_revenue DESC,
      paid_orders DESC,
      last_seen DESC NULLS LAST,
      coupon_code ASC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 300), 1), 1000)
  )
  SELECT jsonb_build_object(
    'totalRows', (SELECT COUNT(*) FROM filtered),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'coupon', coupon_code,
        'attributionType', attribution_type,
        'label', public.sg_coupon_attribution_label(attribution_type),
        'source', source,
        'usedInPeriod', seen_in_orders,
        'seenInOrders', seen_in_orders,
        'paidRevenue', paid_revenue,
        'paidOrders', paid_orders,
        'lastSeen', last_seen
      ))
      FROM limited
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_site_coupon_affiliate_summary(timestamptz, timestamptz) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_site_coupon_config(text, text, integer, timestamptz, timestamptz, text) TO anon, authenticated;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;
EXCEPTION
  WHEN insufficient_privilege OR undefined_file THEN
    RAISE NOTICE 'pg_cron unavailable; skipping extension creation';
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sg_coupon_order_metrics_refresh') THEN
      PERFORM cron.unschedule('sg_coupon_order_metrics_refresh');
    END IF;

    PERFORM cron.schedule(
      'sg_coupon_order_metrics_refresh',
      '*/15 * * * *',
      'SELECT public.refresh_sg_coupon_order_metrics();'
    );
  END IF;
EXCEPTION
  WHEN insufficient_privilege OR undefined_table OR undefined_function THEN
    RAISE NOTICE 'pg_cron schedule unavailable; refresh function was created without schedule';
END;
$$;

NOTIFY pgrst, 'reload schema';
