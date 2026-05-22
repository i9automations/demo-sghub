DROP FUNCTION IF EXISTS public.get_site_coupon_config(text, text, integer);
DROP FUNCTION IF EXISTS public.get_site_coupon_config(text, text, integer, timestamptz, timestamptz);

CREATE OR REPLACE FUNCTION public.get_site_coupon_config(
  p_search text DEFAULT '',
  p_filter text DEFAULT 'unlinked',
  p_limit integer DEFAULT 300,
  p_start timestamptz DEFAULT NULL,
  p_end timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH bounds AS (
    SELECT
      GREATEST(
        COALESCE(p_start, now() - interval '30 days'),
        now() - interval '30 days'
      ) AS start_at,
      COALESCE(p_end, now()) AS end_at
  ),
  recent_sales AS (
    SELECT
      coupon_code,
      MAX(nuvemshop_created_at) AS last_seen,
      COALESCE(SUM(total / NULLIF(coupon_count, 0)), 0) AS paid_revenue,
      COUNT(DISTINCT order_id) AS paid_orders
    FROM public.sg_site_coupon_order_attributions
    CROSS JOIN bounds
    WHERE nuvemshop_created_at >= bounds.start_at
      AND nuvemshop_created_at <= bounds.end_at
      AND payment_status = 'paid'
      AND NOT (
        status = 'cancelled'
        AND payment_status IN ('paid', 'refunded')
        AND cancelled_at IS NOT NULL
      )
    GROUP BY coupon_code
  ),
  all_coupons AS (
    SELECT
      s.coupon_code,
      COALESCE(a.attribution_type, 'sem_vinculo') AS attribution_type,
      COALESCE(a.source, 'pedido') AS source,
      s.last_seen,
      true AS seen_in_orders,
      s.paid_revenue,
      s.paid_orders
    FROM recent_sales s
    LEFT JOIN public.sg_coupon_attributions a
      ON a.coupon_code = s.coupon_code
  ),
  filtered AS (
    SELECT *
    FROM all_coupons
    WHERE (
      COALESCE(p_search, '') = ''
      OR coupon_code ILIKE '%' || p_search || '%'
      OR public.sg_coupon_attribution_label(attribution_type) ILIKE '%' || p_search || '%'
    )
      AND (
        p_filter = 'all'
        OR p_filter = 'used'
        OR (p_filter = 'unlinked' AND attribution_type = 'sem_vinculo')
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
        'usedInPeriod', true,
        'seenInOrders', seen_in_orders,
        'paidRevenue', paid_revenue,
        'paidOrders', paid_orders,
        'lastSeen', last_seen
      ))
      FROM limited
    ), '[]'::jsonb)
  );
$$;

NOTIFY pgrst, 'reload schema';
