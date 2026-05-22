CREATE INDEX IF NOT EXISTS nuvemshop_orders_site_coupon_date_idx
  ON public.nuvemshop_orders (store_id, nuvemshop_created_at)
  WHERE cardinality(coupon_codes) > 0;

CREATE OR REPLACE VIEW public.sg_site_coupon_order_attributions AS
SELECT
  o.id::text AS order_id,
  upper(trim(coupon.code)) AS coupon_code,
  COALESCE(a.attribution_type, 'sem_vinculo') AS attribution_type,
  COALESCE(a.source, 'pedido') AS attribution_source,
  o.status,
  o.payment_status,
  COALESCE(o.total, 0)::numeric AS total,
  COALESCE(NULLIF(o.discount_coupon, 0), o.discount, 0)::numeric AS discount,
  o.nuvemshop_created_at,
  o.cancelled_at,
  cardinality(o.coupon_codes)::numeric AS coupon_count
FROM public.nuvemshop_orders o
CROSS JOIN LATERAL unnest(o.coupon_codes) AS coupon(code)
LEFT JOIN public.sg_coupon_attributions a
  ON a.coupon_code = upper(trim(coupon.code))
WHERE o.store_id = '1116055'
  AND cardinality(o.coupon_codes) > 0
  AND trim(coupon.code) <> '';

CREATE OR REPLACE FUNCTION public.sg_coupon_attribution_label(p_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE COALESCE(p_type, 'sem_vinculo')
    WHEN 'afiliado' THEN 'Afiliado'
    WHEN 'afiliado_prospectado' THEN 'Afiliado prospectado'
    WHEN 'clientes_embaixadores' THEN 'Clientes embaixadores'
    WHEN 'email_marketing' THEN 'E-mail marketing'
    WHEN 'crm' THEN 'CRM'
    WHEN 'grupo_vip' THEN 'Grupo VIP'
    WHEN 'influenciador' THEN 'Influenciador'
    WHEN 'interno' THEN 'Interno'
    WHEN 'outros' THEN 'Outros'
    ELSE 'Sem vinculo'
  END;
$$;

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
      SELECT COALESCE(a.coupon_code, s.coupon_code) AS coupon_code,
             COALESCE(a.attribution_type, 'sem_vinculo') AS attribution_type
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
  p_limit integer DEFAULT 300
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH seen AS (
    SELECT coupon_code, MAX(nuvemshop_created_at) AS last_seen
    FROM public.sg_site_coupon_order_attributions
    GROUP BY coupon_code
  ),
  all_coupons AS (
    SELECT
      COALESCE(a.coupon_code, s.coupon_code) AS coupon_code,
      COALESCE(a.attribution_type, 'sem_vinculo') AS attribution_type,
      COALESCE(a.source, 'pedido') AS source,
      s.last_seen,
      (s.coupon_code IS NOT NULL) AS seen_in_orders
    FROM public.sg_coupon_attributions a
    FULL OUTER JOIN seen s
      ON s.coupon_code = a.coupon_code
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
        OR (p_filter = 'unlinked' AND attribution_type = 'sem_vinculo')
        OR (p_filter = 'used' AND seen_in_orders)
      )
  ),
  limited AS (
    SELECT *
    FROM filtered
    ORDER BY
      CASE WHEN attribution_type = 'sem_vinculo' THEN 0 ELSE 1 END,
      CASE WHEN seen_in_orders THEN 0 ELSE 1 END,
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
        'usedInPeriod', false,
        'seenInOrders', seen_in_orders,
        'paidRevenue', 0,
        'paidOrders', 0,
        'lastSeen', last_seen
      ))
      FROM limited
    ), '[]'::jsonb)
  );
$$;

NOTIFY pgrst, 'reload schema';
