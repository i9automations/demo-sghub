-- TikTok finance by sale period.
--
-- The finance screen must filter by the same business period as the dashboard:
-- order paid_time. Statement/payment dates are only operational dates and can
-- fall in later months, so aggregate financial transactions through their
-- linked order ids inside Postgres.

CREATE OR REPLACE FUNCTION public.get_tiktok_finance_statements_by_sale_period(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS TABLE (
  id text,
  statement_time timestamptz,
  payment_id text,
  payment_status text,
  payment_time timestamptz,
  revenue_amount numeric,
  fee_amount numeric,
  shipping_cost_amount numeric,
  adjustment_amount numeric,
  settlement_amount numeric,
  order_count integer,
  transaction_count integer
)
LANGUAGE sql
STABLE
AS $$
  WITH period_orders AS (
    SELECT
      o.id,
      (
        COALESCE(o.status, '') NOT IN ('CANCELLED', 'ON_HOLD')
        AND COALESCE(o.return_status, '') NOT IN (
          'RETURN_OR_REFUND_REQUEST_COMPLETE',
          'RETURN_OR_REFUND_REQUEST_SUCCESS'
        )
      ) AS in_order_list
    FROM public.tiktok_orders o
    WHERE o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time <= p_end
      AND COALESCE(o.order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
  ),
  linked_txns AS (
    SELECT DISTINCT ON (u.id) u.*
    FROM (
      SELECT t.*
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.order_id
      WHERE t.type = 'ORDER'
        AND po.in_order_list

      UNION ALL

      SELECT t.*
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.order_id
      WHERE t.type <> 'ORDER'

      UNION ALL

      SELECT t.*
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.adjustment_order_id
      WHERE t.type <> 'ORDER'
    ) u
    ORDER BY u.id
  )
  SELECT
    t.statement_id AS id,
    COALESCE(s.statement_time, MIN(t.statement_time)) AS statement_time,
    s.payment_id,
    s.payment_status,
    s.payment_time,
    ROUND(COALESCE(SUM(t.revenue_amount), 0)::numeric, 2) AS revenue_amount,
    ROUND(COALESCE(SUM(t.fee_amount), 0)::numeric, 2) AS fee_amount,
    ROUND(COALESCE(SUM(
      CASE
        WHEN COALESCE(t.actual_return_shipping_fee_amount, 0) <> 0
          THEN t.actual_return_shipping_fee_amount
        ELSE COALESCE(t.shipping_cost_amount, 0)
      END
    ), 0)::numeric, 2) AS shipping_cost_amount,
    ROUND(COALESCE(SUM(t.adjustment_amount), 0)::numeric, 2) AS adjustment_amount,
    ROUND(COALESCE(SUM(t.settlement_amount), 0)::numeric, 2) AS settlement_amount,
    COUNT(DISTINCT COALESCE(t.order_id, t.adjustment_order_id))::integer AS order_count,
    COUNT(*)::integer AS transaction_count
  FROM linked_txns t
  LEFT JOIN public.tiktok_statements s ON s.id = t.statement_id
  GROUP BY
    t.statement_id,
    s.statement_time,
    s.payment_id,
    s.payment_status,
    s.payment_time
  ORDER BY COALESCE(s.statement_time, MIN(t.statement_time)) DESC;
$$;

CREATE OR REPLACE FUNCTION public.get_tiktok_finance_statement_transactions_by_sale_period(
  p_statement_id text,
  p_start timestamptz,
  p_end timestamptz
)
RETURNS TABLE (
  id text,
  statement_id text,
  statement_time timestamptz,
  type text,
  order_id text,
  adjustment_order_id text,
  fee_amount numeric,
  settlement_amount numeric,
  adjustment_amount numeric,
  revenue_amount numeric,
  platform_commission_amount numeric,
  affiliate_commission_amount numeric,
  affiliate_ads_commission_amount numeric,
  affiliate_partner_commission_amount numeric,
  referral_fee_amount numeric,
  transaction_fee_amount numeric,
  actual_return_shipping_fee_amount numeric,
  shipping_cost_amount numeric
)
LANGUAGE sql
STABLE
AS $$
  WITH period_orders AS (
    SELECT
      o.id,
      (
        COALESCE(o.status, '') NOT IN ('CANCELLED', 'ON_HOLD')
        AND COALESCE(o.return_status, '') NOT IN (
          'RETURN_OR_REFUND_REQUEST_COMPLETE',
          'RETURN_OR_REFUND_REQUEST_SUCCESS'
        )
      ) AS in_order_list
    FROM public.tiktok_orders o
    WHERE o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time <= p_end
      AND COALESCE(o.order_type, '') <> 'SELLER_FUND_FREE_SAMPLE'
  ),
  linked_txns AS (
    SELECT DISTINCT ON (u.id) u.*
    FROM (
      SELECT t.*
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.order_id
      WHERE t.statement_id = p_statement_id
        AND t.type = 'ORDER'
        AND po.in_order_list

      UNION ALL

      SELECT t.*
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.order_id
      WHERE t.statement_id = p_statement_id
        AND t.type <> 'ORDER'

      UNION ALL

      SELECT t.*
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.adjustment_order_id
      WHERE t.statement_id = p_statement_id
        AND t.type <> 'ORDER'
    ) u
    ORDER BY u.id
  )
  SELECT
    t.id,
    t.statement_id,
    t.statement_time,
    t.type,
    t.order_id,
    t.adjustment_order_id,
    t.fee_amount,
    t.settlement_amount,
    t.adjustment_amount,
    t.revenue_amount,
    t.platform_commission_amount,
    t.affiliate_commission_amount,
    t.affiliate_ads_commission_amount,
    t.affiliate_partner_commission_amount,
    t.referral_fee_amount,
    t.transaction_fee_amount,
    t.actual_return_shipping_fee_amount,
    t.shipping_cost_amount
  FROM linked_txns t
  ORDER BY t.type, t.statement_time DESC, t.id;
$$;

GRANT EXECUTE ON FUNCTION public.get_tiktok_finance_statements_by_sale_period(timestamptz, timestamptz)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_tiktok_finance_statement_transactions_by_sale_period(text, timestamptz, timestamptz)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
