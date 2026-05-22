-- Aggregate the shipping cost TikTok deducts from Saint Germain for sample
-- orders (SELLER_FUND_FREE_SAMPLE + PLATFORM_SUBSIDY_SAMPLE). The order list
-- API returns zeros for these orders, but the statement transactions carry
-- the real charge in actual_shipping_fee_amount / shipping_cost_amount. The
-- existing get_tiktok_finance_statements_by_sale_period RPC explicitly
-- excludes SELLER_FUND_FREE_SAMPLE so this cost was invisible in the
-- Financeiro TikTok view.
--
-- We mirror the sale-period filter used by the other tiktok finance RPCs
-- (paid_time of the order, not statement_time) so the Period filter on the
-- view stays consistent.

CREATE OR REPLACE FUNCTION public.get_tiktok_sample_shipping_summary(
  p_start timestamptz,
  p_end timestamptz
) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH period_samples AS (
    SELECT o.id, o.order_type
    FROM public.tiktok_orders o
    WHERE o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time <= p_end
      AND o.order_type IN ('SELLER_FUND_FREE_SAMPLE', 'PLATFORM_SUBSIDY_SAMPLE')
  ),
  linked AS (
    SELECT s.order_type, t.order_id, t.actual_shipping_fee_amount, t.shipping_cost_amount, t.settlement_amount
    FROM public.tiktok_statement_transactions t
    JOIN period_samples s ON s.id = t.order_id
    WHERE t.type = 'ORDER'
  ),
  per_type AS (
    SELECT
      order_type,
      ABS(COALESCE(SUM(
        CASE
          WHEN COALESCE(actual_shipping_fee_amount, 0) <> 0 THEN actual_shipping_fee_amount
          ELSE COALESCE(shipping_cost_amount, 0)
        END
      ), 0))::numeric AS shipping,
      COALESCE(SUM(settlement_amount), 0)::numeric AS settlement,
      COUNT(DISTINCT order_id)::integer AS orders
    FROM linked
    GROUP BY order_type
  ),
  totals AS (
    SELECT
      COALESCE(SUM(shipping), 0)::numeric AS shipping,
      COALESCE(SUM(settlement), 0)::numeric AS settlement,
      COALESCE(SUM(orders), 0)::integer AS orders
    FROM per_type
  ),
  ordered_orders AS (
    SELECT id FROM period_samples
  ),
  invoiced_orders AS (
    SELECT DISTINCT order_id FROM linked WHERE order_id IS NOT NULL
  )
  SELECT jsonb_build_object(
    'totalShipping', ROUND((SELECT shipping FROM totals), 2),
    'totalSettlement', ROUND((SELECT settlement FROM totals), 2),
    'invoicedOrders', (SELECT COUNT(*) FROM invoiced_orders),
    'sampleOrdersInPeriod', (SELECT COUNT(*) FROM ordered_orders),
    'byType', COALESCE(
      (SELECT jsonb_object_agg(
        order_type,
        jsonb_build_object(
          'shipping', ROUND(shipping, 2),
          'settlement', ROUND(settlement, 2),
          'orders', orders
        )
      ) FROM per_type),
      '{}'::jsonb
    )
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_tiktok_sample_shipping_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
