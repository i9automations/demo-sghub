-- Diagnostic helper for explaining Mercado Livre dashboard vs Account Money
-- differences. It compares the same period by order date, Mercado Pago
-- transaction date, and Mercado Pago settlement date.

CREATE OR REPLACE FUNCTION public.debug_ml_finance_date_reconciliation(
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
    (p_end AT TIME ZONE 'America/Sao_Paulo')::date AS end_d
),
period_orders AS (
  SELECT *
  FROM public.ml_order_finance_summary
  WHERE status = 'paid'
    AND date_created IS NOT NULL
    AND date_created >= p_start
    AND date_created <= p_end
),
order_totals AS (
  SELECT
    COUNT(*)::integer AS orders,
    COUNT(*) FILTER (WHERE finance_status = 'settled')::integer AS settled_orders,
    ROUND(COALESCE(SUM(paid_amount), 0)::numeric, 2) AS revenue,
    ROUND(COALESCE(SUM(charges_total_effective), 0)::numeric, 2) AS total_deductions,
    ROUND(COALESCE(SUM(COALESCE(ml_fee_effective, 0) + COALESCE(mp_fee_effective, 0)), 0)::numeric, 2) AS sale_fee,
    ROUND(COALESCE(SUM(shipping_fee_effective), 0)::numeric, 2) AS shipping_fee,
    ROUND(COALESCE(SUM(financing_fee_effective), 0)::numeric, 2) AS financing_fee,
    ROUND(COALESCE(SUM(taxes_effective), 0)::numeric, 2) AS taxes
  FROM period_orders
),
links_for_order_period AS (
  SELECT
    l.*,
    po.date_created,
    (po.date_created AT TIME ZONE 'America/Sao_Paulo')::date AS order_day,
    (l.transaction_date::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date AS transaction_day,
    (l.settlement_date::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date AS settlement_day
  FROM public.ml_order_settlement_links l
  JOIN period_orders po ON po.order_id = l.order_id
  WHERE l.transaction_type IS NULL OR l.transaction_type = 'SETTLEMENT'
),
date_match AS (
  SELECT
    COUNT(*)::integer AS linked_movements,
    COUNT(*) FILTER (WHERE transaction_day = order_day)::integer AS same_transaction_day,
    COUNT(*) FILTER (WHERE transaction_day IS DISTINCT FROM order_day)::integer AS different_transaction_day,
    COUNT(*) FILTER (WHERE settlement_day = order_day)::integer AS same_settlement_day,
    COUNT(*) FILTER (WHERE settlement_day IS DISTINCT FROM order_day)::integer AS different_settlement_day,
    COUNT(*) FILTER (WHERE transaction_day < b.start_d OR transaction_day > b.end_d)::integer AS transaction_outside_period,
    COUNT(*) FILTER (WHERE settlement_day < b.start_d OR settlement_day > b.end_d)::integer AS settlement_outside_period,
    ROUND(COALESCE(SUM(ABS(fee_amount)) FILTER (WHERE transaction_day IS DISTINCT FROM order_day), 0)::numeric, 2) AS fee_on_different_transaction_day,
    ROUND(COALESCE(SUM(ABS(fee_amount)) FILTER (WHERE settlement_day IS DISTINCT FROM order_day), 0)::numeric, 2) AS fee_on_different_settlement_day
  FROM links_for_order_period
  CROSS JOIN bounds b
),
link_base AS (
  SELECT
    l.*,
    o.date_created AS order_date_created,
    (o.date_created AT TIME ZONE 'America/Sao_Paulo')::date AS order_day,
    (l.transaction_date::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date AS transaction_day,
    (l.settlement_date::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date AS settlement_day
  FROM public.ml_order_settlement_links l
  LEFT JOIN public.mercadolivre_orders o ON o.id::text = l.order_id
  WHERE l.transaction_type IS NULL OR l.transaction_type = 'SETTLEMENT'
),
links_by_transaction_period AS (
  SELECT *
  FROM link_base
  WHERE transaction_date::timestamptz >= p_start
    AND transaction_date::timestamptz <= p_end
),
links_by_settlement_period AS (
  SELECT *
  FROM link_base
  WHERE settlement_date::timestamptz >= p_start
    AND settlement_date::timestamptz <= p_end
),
link_totals AS (
  SELECT
    bucket,
    COUNT(*)::integer AS movements,
    COUNT(DISTINCT order_id)::integer AS orders,
    COUNT(DISTINCT order_id) FILTER (WHERE order_date_created < p_start OR order_date_created > p_end)::integer AS orders_outside_order_period,
    ROUND(COALESCE(SUM(transaction_amount), 0)::numeric, 2) AS transaction_amount,
    ROUND(COALESCE(SUM(settlement_net_amount), 0)::numeric, 2) AS net_amount,
    ROUND(COALESCE(SUM(ABS(fee_amount)), 0)::numeric, 2) AS total_deductions,
    ROUND(COALESCE(SUM(GREATEST(
      ABS(COALESCE(fee_amount, 0))
      - ABS(COALESCE(shipping_fee_amount, 0))
      - ABS(COALESCE(financing_fee_amount, 0))
      - ABS(COALESCE(taxes_amount, 0))
      - ABS(COALESCE(mkp_fee_amount, 0)),
      0
    )), 0)::numeric, 2) AS sale_fee,
    ROUND(COALESCE(SUM(ABS(shipping_fee_amount)), 0)::numeric, 2) AS shipping_fee,
    ROUND(COALESCE(SUM(ABS(financing_fee_amount)), 0)::numeric, 2) AS financing_fee,
    ROUND(COALESCE(SUM(ABS(taxes_amount)), 0)::numeric, 2) AS taxes
  FROM (
    SELECT 'transaction_date'::text AS bucket, * FROM links_by_transaction_period
    UNION ALL
    SELECT 'settlement_date'::text AS bucket, * FROM links_by_settlement_period
  ) x
  GROUP BY bucket
),
examples AS (
  SELECT jsonb_agg(row_json ORDER BY order_id) AS rows
  FROM (
    SELECT jsonb_build_object(
      'orderId', order_id,
      'sourceId', source_id,
      'orderDay', order_day::text,
      'transactionDay', transaction_day::text,
      'settlementDay', settlement_day::text,
      'feeAmount', fee_amount,
      'settlementNetAmount', settlement_net_amount
    ) AS row_json,
    order_id
    FROM links_for_order_period
    WHERE transaction_day IS DISTINCT FROM order_day
       OR settlement_day IS DISTINCT FROM order_day
    ORDER BY ABS(EXTRACT(EPOCH FROM ((settlement_day::timestamp) - (order_day::timestamp)))) DESC NULLS LAST
    LIMIT 10
  ) limited
)
SELECT jsonb_build_object(
  'byOrderDate', (SELECT to_jsonb(order_totals) FROM order_totals),
  'dateMatchForOrderPeriod', (SELECT to_jsonb(date_match) FROM date_match),
  'byTransactionDate', COALESCE((SELECT to_jsonb(t) FROM link_totals t WHERE bucket = 'transaction_date'), '{}'::jsonb),
  'bySettlementDate', COALESCE((SELECT to_jsonb(t) FROM link_totals t WHERE bucket = 'settlement_date'), '{}'::jsonb),
  'mismatchExamples', COALESCE((SELECT rows FROM examples), '[]'::jsonb)
);
$$;

GRANT EXECUTE ON FUNCTION public.debug_ml_finance_date_reconciliation(timestamptz, timestamptz)
  TO anon, authenticated, service_role;
