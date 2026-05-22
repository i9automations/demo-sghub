DROP FUNCTION IF EXISTS public.get_dashboard_overview(timestamptz, timestamptz, timestamptz, timestamptz);

CREATE OR REPLACE FUNCTION public.get_dashboard_overview(
  p_start timestamptz,
  p_end timestamptz,
  p_prev_start timestamptz,
  p_prev_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH
  ml_ads_current AS (
    SELECT
      COALESCE(SUM(cost), 0) AS total_cost,
      COALESCE(SUM(clicks), 0) AS total_clicks,
      COALESCE(SUM(impressions), 0) AS total_impressions,
      COALESCE(SUM(total_amount), 0) AS total_revenue
    FROM public.mercadolivre_ads_daily
    WHERE campaign_id = '_total_'
      AND ad_type IN ('product_ads', 'brand_ads')
      AND date >= (p_start AT TIME ZONE 'America/Sao_Paulo')::date
      AND date <= (p_end AT TIME ZONE 'America/Sao_Paulo')::date
  ),
  ml_ads_previous AS (
    SELECT
      COALESCE(SUM(cost), 0) AS total_cost,
      COALESCE(SUM(clicks), 0) AS total_clicks,
      COALESCE(SUM(impressions), 0) AS total_impressions,
      COALESCE(SUM(total_amount), 0) AS total_revenue
    FROM public.mercadolivre_ads_daily
    WHERE campaign_id = '_total_'
      AND ad_type IN ('product_ads', 'brand_ads')
      AND date >= (p_prev_start AT TIME ZONE 'America/Sao_Paulo')::date
      AND date <= (p_prev_end AT TIME ZONE 'America/Sao_Paulo')::date
  ),
  cancelled_current AS (
    WITH
    ml AS (
      SELECT COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM public.mercadolivre_orders
      WHERE status = 'cancelled'
        AND date_created >= p_start
        AND date_created <= p_end
    ),
    site AS (
      SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM public.nuvemshop_orders
      WHERE status = 'cancelled'
        AND payment_status IN ('paid', 'refunded')
        AND cancelled_at IS NOT NULL
        AND store_id = '1116055'
        AND nuvemshop_created_at >= p_start
        AND nuvemshop_created_at <= p_end
    ),
    atacado AS (
      SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM public.nuvemshop_orders
      WHERE status = 'cancelled'
        AND payment_status IN ('paid', 'refunded')
        AND cancelled_at IS NOT NULL
        AND store_id = '4766214'
        AND nuvemshop_created_at >= p_start
        AND nuvemshop_created_at <= p_end
    ),
    shopee AS (
      SELECT COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM public.shopee_orders
      WHERE order_status IN ('CANCELLED', 'TO_RETURN')
        AND pay_time IS NOT NULL
        AND create_time >= p_start
        AND create_time <= p_end
    ),
    tiktok_rows AS (
      SELECT id, COALESCE(sub_total, 0) AS amount
      FROM public.tiktok_orders
      WHERE status IN ('CANCELLED', 'ON_HOLD')
        AND order_type = 'NORMAL'
        AND paid_time IS NOT NULL
        AND paid_time >= p_start
        AND paid_time <= p_end
      UNION
      SELECT id, COALESCE(sub_total, 0) AS amount
      FROM public.tiktok_orders
      WHERE return_status IS NOT NULL
        AND return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL'
        AND order_type = 'NORMAL'
        AND paid_time IS NOT NULL
        AND paid_time >= p_start
        AND paid_time <= p_end
    ),
    tiktok AS (
      SELECT COALESCE(SUM(amount), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM (
        SELECT DISTINCT ON (id) id, amount
        FROM tiktok_rows
        ORDER BY id
      ) dedup
    )
    SELECT jsonb_build_object(
      'totalCancelledRevenue',
      (SELECT revenue FROM ml) + (SELECT revenue FROM site) + (SELECT revenue FROM atacado) + (SELECT revenue FROM shopee) + (SELECT revenue FROM tiktok),
      'totalCancelledOrders',
      (SELECT orders FROM ml) + (SELECT orders FROM site) + (SELECT orders FROM atacado) + (SELECT orders FROM shopee) + (SELECT orders FROM tiktok),
      'byChannel',
      jsonb_build_object(
        'ml', jsonb_build_object('revenue', (SELECT revenue FROM ml), 'orders', (SELECT orders FROM ml)),
        'site', jsonb_build_object('revenue', (SELECT revenue FROM site), 'orders', (SELECT orders FROM site)),
        'atacado', jsonb_build_object('revenue', (SELECT revenue FROM atacado), 'orders', (SELECT orders FROM atacado)),
        'shopee', jsonb_build_object('revenue', (SELECT revenue FROM shopee), 'orders', (SELECT orders FROM shopee)),
        'tiktok', jsonb_build_object('revenue', (SELECT revenue FROM tiktok), 'orders', (SELECT orders FROM tiktok))
      )
    ) AS payload
  ),
  cancelled_previous AS (
    WITH
    ml AS (
      SELECT COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM public.mercadolivre_orders
      WHERE status = 'cancelled'
        AND date_created >= p_prev_start
        AND date_created <= p_prev_end
    ),
    site AS (
      SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM public.nuvemshop_orders
      WHERE status = 'cancelled'
        AND payment_status IN ('paid', 'refunded')
        AND cancelled_at IS NOT NULL
        AND store_id = '1116055'
        AND nuvemshop_created_at >= p_prev_start
        AND nuvemshop_created_at <= p_prev_end
    ),
    atacado AS (
      SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM public.nuvemshop_orders
      WHERE status = 'cancelled'
        AND payment_status IN ('paid', 'refunded')
        AND cancelled_at IS NOT NULL
        AND store_id = '4766214'
        AND nuvemshop_created_at >= p_prev_start
        AND nuvemshop_created_at <= p_prev_end
    ),
    shopee AS (
      SELECT COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM public.shopee_orders
      WHERE order_status IN ('CANCELLED', 'TO_RETURN')
        AND pay_time IS NOT NULL
        AND create_time >= p_prev_start
        AND create_time <= p_prev_end
    ),
    tiktok_rows AS (
      SELECT id, COALESCE(sub_total, 0) AS amount
      FROM public.tiktok_orders
      WHERE status IN ('CANCELLED', 'ON_HOLD')
        AND order_type = 'NORMAL'
        AND paid_time IS NOT NULL
        AND paid_time >= p_prev_start
        AND paid_time <= p_prev_end
      UNION
      SELECT id, COALESCE(sub_total, 0) AS amount
      FROM public.tiktok_orders
      WHERE return_status IS NOT NULL
        AND return_status <> 'RETURN_OR_REFUND_REQUEST_CANCEL'
        AND order_type = 'NORMAL'
        AND paid_time IS NOT NULL
        AND paid_time >= p_prev_start
        AND paid_time <= p_prev_end
    ),
    tiktok AS (
      SELECT COALESCE(SUM(amount), 0) AS revenue, COUNT(*)::bigint AS orders
      FROM (
        SELECT DISTINCT ON (id) id, amount
        FROM tiktok_rows
        ORDER BY id
      ) dedup
    )
    SELECT jsonb_build_object(
      'totalCancelledRevenue',
      (SELECT revenue FROM ml) + (SELECT revenue FROM site) + (SELECT revenue FROM atacado) + (SELECT revenue FROM shopee) + (SELECT revenue FROM tiktok),
      'totalCancelledOrders',
      (SELECT orders FROM ml) + (SELECT orders FROM site) + (SELECT orders FROM atacado) + (SELECT orders FROM shopee) + (SELECT orders FROM tiktok),
      'byChannel',
      jsonb_build_object(
        'ml', jsonb_build_object('revenue', (SELECT revenue FROM ml), 'orders', (SELECT orders FROM ml)),
        'site', jsonb_build_object('revenue', (SELECT revenue FROM site), 'orders', (SELECT orders FROM site)),
        'atacado', jsonb_build_object('revenue', (SELECT revenue FROM atacado), 'orders', (SELECT orders FROM atacado)),
        'shopee', jsonb_build_object('revenue', (SELECT revenue FROM shopee), 'orders', (SELECT orders FROM shopee)),
        'tiktok', jsonb_build_object('revenue', (SELECT revenue FROM tiktok), 'orders', (SELECT orders FROM tiktok))
      )
    ) AS payload
  )
  SELECT jsonb_build_object(
    'current',
    jsonb_build_object(
      'ml', COALESCE(public.get_ml_sales_summary(p_start, p_end), '{}'::jsonb),
      'site', COALESCE(public.get_ns_sales_summary(p_start, p_end, '1116055'), '{}'::jsonb),
      'atacado', COALESCE(public.get_ns_sales_summary(p_start, p_end, '4766214'), '{}'::jsonb),
      'shopee', COALESCE(public.get_shopee_sales_summary(p_start, p_end), '{}'::jsonb),
      'tiktok', COALESCE(public.get_tiktok_sales_summary(p_start, p_end), '{}'::jsonb),
      'cancelled', (SELECT payload FROM cancelled_current),
      'mlAds', (
        SELECT jsonb_build_object(
          'totalCost', total_cost,
          'totalClicks', total_clicks,
          'totalImpressions', total_impressions,
          'totalRevenue', total_revenue,
          'roas', CASE WHEN total_cost > 0 THEN total_revenue / total_cost ELSE NULL END,
          'acos', CASE WHEN total_revenue > 0 THEN total_cost / total_revenue ELSE NULL END
        )
        FROM ml_ads_current
      )
    ),
    'previous',
    jsonb_build_object(
      'ml', COALESCE(public.get_ml_sales_summary(p_prev_start, p_prev_end), '{}'::jsonb),
      'site', COALESCE(public.get_ns_sales_summary(p_prev_start, p_prev_end, '1116055'), '{}'::jsonb),
      'atacado', COALESCE(public.get_ns_sales_summary(p_prev_start, p_prev_end, '4766214'), '{}'::jsonb),
      'shopee', COALESCE(public.get_shopee_sales_summary(p_prev_start, p_prev_end), '{}'::jsonb),
      'tiktok', COALESCE(public.get_tiktok_sales_summary(p_prev_start, p_prev_end), '{}'::jsonb),
      'cancelled', (SELECT payload FROM cancelled_previous),
      'mlAds', (
        SELECT jsonb_build_object(
          'totalCost', total_cost,
          'totalClicks', total_clicks,
          'totalImpressions', total_impressions,
          'totalRevenue', total_revenue,
          'roas', CASE WHEN total_cost > 0 THEN total_revenue / total_cost ELSE NULL END,
          'acos', CASE WHEN total_revenue > 0 THEN total_cost / total_revenue ELSE NULL END
        )
        FROM ml_ads_previous
      )
    )
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_dashboard_overview(timestamptz, timestamptz, timestamptz, timestamptz)
  TO anon, authenticated, service_role;
