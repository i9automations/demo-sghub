CREATE OR REPLACE FUNCTION public.sg_infer_coupon_attribution(p_coupon_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  WITH normalized AS (
    SELECT upper(trim(COALESCE(p_coupon_code, ''))) AS code
  )
  SELECT CASE
    WHEN code = '' THEN 'sem_vinculo'
    WHEN code LIKE 'TROCA-%' THEN 'sem_vinculo'
    WHEN code LIKE 'SGB%' OR code LIKE '%SGB' THEN 'clientes_embaixadores'
    WHEN code LIKE 'A-%' AND code LIKE '%30%' AND code LIKE '%SG%' THEN 'afiliado_prospectado'
    WHEN code LIKE 'A-%' AND code LIKE '%30%' THEN 'afiliado'
    WHEN code LIKE '%10' THEN 'influenciador'
    ELSE 'sem_vinculo'
  END
  FROM normalized;
$$;

CREATE OR REPLACE VIEW public.sg_site_coupon_order_attributions AS
SELECT
  o.id::text AS order_id,
  normalized.coupon_code,
  COALESCE(a.attribution_type, inferred.attribution_type) AS attribution_type,
  CASE
    WHEN a.coupon_code IS NOT NULL THEN COALESCE(a.source, 'manual')
    WHEN inferred.attribution_type <> 'sem_vinculo' THEN 'automatico'
    ELSE 'pedido'
  END AS attribution_source,
  o.status,
  o.payment_status,
  COALESCE(o.total, 0)::numeric AS total,
  COALESCE(NULLIF(o.discount_coupon, 0), o.discount, 0)::numeric AS discount,
  o.nuvemshop_created_at,
  o.cancelled_at,
  cardinality(o.coupon_codes)::numeric AS coupon_count
FROM public.nuvemshop_orders o
CROSS JOIN LATERAL unnest(o.coupon_codes) AS coupon(code)
CROSS JOIN LATERAL (
  SELECT upper(trim(coupon.code)) AS coupon_code
) normalized
CROSS JOIN LATERAL (
  SELECT public.sg_infer_coupon_attribution(normalized.coupon_code) AS attribution_type
) inferred
LEFT JOIN public.sg_coupon_attributions a
  ON a.coupon_code = normalized.coupon_code
WHERE o.store_id = '1116055'
  AND cardinality(o.coupon_codes) > 0
  AND normalized.coupon_code <> '';

CREATE OR REPLACE FUNCTION public.get_site_coupon_affiliate_summary(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH period_rows AS (
    SELECT
      *,
      total / NULLIF(coupon_count, 0) AS revenue_share,
      discount / NULLIF(coupon_count, 0) AS discount_share,
      (
        payment_status = 'paid'
        AND NOT (status = 'cancelled' AND payment_status IN ('paid', 'refunded') AND cancelled_at IS NOT NULL)
      ) AS is_paid,
      (
        status = 'cancelled'
        AND payment_status IN ('paid', 'refunded')
        AND cancelled_at IS NOT NULL
      ) AS is_cancelled
    FROM public.sg_site_coupon_order_attributions
    WHERE nuvemshop_created_at >= p_start
      AND nuvemshop_created_at <= p_end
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
      FROM public.sg_site_coupon_order_attributions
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

DROP FUNCTION IF EXISTS public.get_site_coupon_config(text, text, integer);
DROP FUNCTION IF EXISTS public.get_site_coupon_config(text, text, integer, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.get_site_coupon_config(text, text, integer, timestamptz, timestamptz, text);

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
AS $$
  WITH bounds AS (
    SELECT
      GREATEST(
        COALESCE(p_start, now() - interval '30 days'),
        now() - interval '30 days'
      ) AS start_at,
      COALESCE(p_end, now()) AS end_at
  ),
  filters AS (
    SELECT
      lower(COALESCE(NULLIF(p_filter, ''), 'unlinked')) AS status_filter,
      lower(COALESCE(NULLIF(p_attribution_type, ''), 'all')) AS attribution_filter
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

NOTIFY pgrst, 'reload schema';
