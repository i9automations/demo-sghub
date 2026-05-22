-- Faster version focused on the relevant question: for orders in the selected
-- sale-date period, how often do Mercado Pago transaction/settlement dates land
-- on a different day or outside the period?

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
raw_links AS (
  SELECT
    m.*,
    po.date_created,
    (po.date_created AT TIME ZONE 'America/Sao_Paulo')::date AS order_day,
    ((m.raw_row->>'TRANSACTION_DATE')::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date AS transaction_day,
    ((m.raw_row->>'SETTLEMENT_DATE')::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date AS settlement_day,
    ROW_NUMBER() OVER (
      PARTITION BY
        COALESCE(m.source_id, ''),
        COALESCE(m.order_id, ''),
        COALESCE(m.external_reference, ''),
        COALESCE(m.transaction_type, ''),
        COALESCE(m.raw_row->>'TRANSACTION_DATE', ''),
        COALESCE(m.raw_row->>'SETTLEMENT_DATE', ''),
        COALESCE(m.transaction_amount::text, ''),
        COALESCE(m.settlement_net_amount::text, ''),
        COALESCE(m.real_amount::text, '')
      ORDER BY m.synced_at DESC, m.report_id DESC, m.id DESC
    ) AS dedupe_rank
  FROM period_orders po
  JOIN public.mercadopago_account_money_movements m
    ON COALESCE(m.order_id, m.external_reference) = po.order_id
  WHERE m.transaction_type IS NULL OR m.transaction_type = 'SETTLEMENT'
),
links AS (
  SELECT *
  FROM raw_links
  WHERE dedupe_rank = 1
),
date_match AS (
  SELECT
    COUNT(*)::integer AS linked_movements,
    COUNT(DISTINCT order_id)::integer AS linked_orders,
    COUNT(*) FILTER (WHERE transaction_day = order_day)::integer AS same_transaction_day,
    COUNT(*) FILTER (WHERE transaction_day IS DISTINCT FROM order_day)::integer AS different_transaction_day,
    COUNT(*) FILTER (WHERE settlement_day = order_day)::integer AS same_settlement_day,
    COUNT(*) FILTER (WHERE settlement_day IS DISTINCT FROM order_day)::integer AS different_settlement_day,
    COUNT(*) FILTER (WHERE transaction_day < b.start_d OR transaction_day > b.end_d)::integer AS transaction_outside_period,
    COUNT(*) FILTER (WHERE settlement_day < b.start_d OR settlement_day > b.end_d)::integer AS settlement_outside_period,
    ROUND(COALESCE(SUM(ABS(fee_amount)) FILTER (WHERE transaction_day IS DISTINCT FROM order_day), 0)::numeric, 2) AS fee_on_different_transaction_day,
    ROUND(COALESCE(SUM(ABS(fee_amount)) FILTER (WHERE settlement_day IS DISTINCT FROM order_day), 0)::numeric, 2) AS fee_on_different_settlement_day,
    ROUND(COALESCE(SUM(ABS(fee_amount)) FILTER (WHERE transaction_day < b.start_d OR transaction_day > b.end_d), 0)::numeric, 2) AS fee_outside_transaction_period,
    ROUND(COALESCE(SUM(ABS(fee_amount)) FILTER (WHERE settlement_day < b.start_d OR settlement_day > b.end_d), 0)::numeric, 2) AS fee_outside_settlement_period
  FROM links
  CROSS JOIN bounds b
),
link_totals AS (
  SELECT
    bucket,
    COUNT(*)::integer AS movements,
    COUNT(DISTINCT order_id)::integer AS orders,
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
    SELECT 'all_links_for_order_period'::text AS bucket, * FROM links
    UNION ALL
    SELECT 'kept_if_transaction_date_filter'::text AS bucket, l.*
    FROM links l CROSS JOIN bounds b
    WHERE l.transaction_day BETWEEN b.start_d AND b.end_d
    UNION ALL
    SELECT 'kept_if_settlement_date_filter'::text AS bucket, l.*
    FROM links l CROSS JOIN bounds b
    WHERE l.settlement_day BETWEEN b.start_d AND b.end_d
  ) x
  GROUP BY bucket
),
examples AS (
  SELECT jsonb_agg(row_json ORDER BY order_id) AS rows
  FROM (
    SELECT
      jsonb_build_object(
        'orderId', order_id,
        'sourceId', source_id,
        'orderDay', order_day::text,
        'transactionDay', transaction_day::text,
        'settlementDay', settlement_day::text,
        'feeAmount', fee_amount,
        'settlementNetAmount', settlement_net_amount
      ) AS row_json,
      order_id
    FROM links
    WHERE transaction_day IS DISTINCT FROM order_day
       OR settlement_day IS DISTINCT FROM order_day
    ORDER BY order_id
    LIMIT 10
  ) limited
)
SELECT jsonb_build_object(
  'byOrderDate', (SELECT to_jsonb(order_totals) FROM order_totals),
  'dateMatchForOrderPeriod', (SELECT to_jsonb(date_match) FROM date_match),
  'allLinksForOrderPeriod', COALESCE((SELECT to_jsonb(t) FROM link_totals t WHERE bucket = 'all_links_for_order_period'), '{}'::jsonb),
  'keptIfTransactionDateFilter', COALESCE((SELECT to_jsonb(t) FROM link_totals t WHERE bucket = 'kept_if_transaction_date_filter'), '{}'::jsonb),
  'keptIfSettlementDateFilter', COALESCE((SELECT to_jsonb(t) FROM link_totals t WHERE bucket = 'kept_if_settlement_date_filter'), '{}'::jsonb),
  'mismatchExamples', COALESCE((SELECT rows FROM examples), '[]'::jsonb)
);
$$;

GRANT EXECUTE ON FUNCTION public.debug_ml_finance_date_reconciliation(timestamptz, timestamptz)
  TO anon, authenticated, service_role;
