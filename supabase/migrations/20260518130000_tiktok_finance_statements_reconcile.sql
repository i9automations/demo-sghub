-- Reconcile the Financeiro TikTok statement list with the real bank deposit.
--
-- Before: get_tiktok_finance_statements_by_sale_period filtered out
-- SELLER_FUND_FREE_SAMPLE orders and aggregated settlement_amount as the
-- sum of remaining transactions. Result: the Liquidacao column was
-- ~R$ 2-3 k higher than what hit the bank because TikTok charges shipping
-- on samples and that piece was silently dropped from the sum.
--
-- After:
--   * settlement_amount comes from tiktok_statements.settlement_amount
--     directly (the value TikTok actually deposited).
--   * shipping_cost_amount now includes sample shipping so the breakdown
--     reconciles against the bank deposit.
--   * revenue_amount and fee_amount stay filtered to non-sample orders
--     (samples have zero revenue/fee anyway, but the explicit filter keeps
--     intent obvious).
--
-- Saint Germain example, statement 7640643931847444244 (18/05/2026):
--   Bank deposit: R$ 195.120,13
--   Old Liquidacao display: R$ 197.912,78 (diff R$ 2.792,65 = sample frete)
--   New Liquidacao display: R$ 195.120,13

CREATE OR REPLACE FUNCTION public.get_tiktok_finance_statements_by_sale_period(
  p_start timestamp with time zone,
  p_end timestamp with time zone
) RETURNS TABLE(
  id text,
  statement_time timestamp with time zone,
  payment_id text,
  payment_status text,
  payment_time timestamp with time zone,
  revenue_amount numeric,
  fee_amount numeric,
  shipping_cost_amount numeric,
  adjustment_amount numeric,
  settlement_amount numeric,
  order_count integer,
  transaction_count integer
)
LANGUAGE sql STABLE
AS $function$
  WITH period_orders AS (
    SELECT
      o.id,
      (COALESCE(o.status, '') NOT IN ('CANCELLED', 'ON_HOLD')
       AND COALESCE(o.return_status, '') NOT IN ('RETURN_OR_REFUND_REQUEST_COMPLETE','RETURN_OR_REFUND_REQUEST_SUCCESS')) AS in_order_list,
      (COALESCE(o.order_type, '') IN ('SELLER_FUND_FREE_SAMPLE','PLATFORM_SUBSIDY_SAMPLE')) AS is_sample
    FROM public.tiktok_orders o
    WHERE o.paid_time IS NOT NULL
      AND o.paid_time >= p_start
      AND o.paid_time <= p_end
  ),
  linked_txns AS (
    SELECT DISTINCT ON (u.id) u.*
    FROM (
      SELECT t.*, po.is_sample
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.order_id
      WHERE t.type = 'ORDER'
        AND (po.in_order_list OR po.is_sample)
      UNION ALL
      SELECT t.*, po.is_sample
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.order_id
      WHERE t.type <> 'ORDER'
      UNION ALL
      SELECT t.*, po.is_sample
      FROM public.tiktok_statement_transactions t
      JOIN period_orders po ON po.id = t.adjustment_order_id
      WHERE t.type <> 'ORDER'
    ) u
    ORDER BY u.id
  ),
  per_statement AS (
    SELECT
      t.statement_id,
      ROUND(COALESCE(SUM(t.revenue_amount) FILTER (WHERE NOT t.is_sample), 0)::numeric, 2) AS revenue_amount,
      ROUND(COALESCE(SUM(t.fee_amount) FILTER (WHERE NOT t.is_sample), 0)::numeric, 2) AS fee_amount,
      ROUND(COALESCE(SUM(
        CASE
          WHEN COALESCE(t.actual_return_shipping_fee_amount, 0) <> 0
            THEN t.actual_return_shipping_fee_amount
          ELSE COALESCE(t.shipping_cost_amount, 0)
        END
      ), 0)::numeric, 2) AS shipping_cost_amount,
      ROUND(COALESCE(SUM(t.adjustment_amount), 0)::numeric, 2) AS adjustment_amount,
      COUNT(DISTINCT COALESCE(t.order_id, t.adjustment_order_id))::integer AS order_count,
      COUNT(*)::integer AS transaction_count
    FROM linked_txns t
    GROUP BY t.statement_id
  )
  SELECT
    s.id,
    s.statement_time,
    s.payment_id,
    s.payment_status,
    s.payment_time,
    p.revenue_amount,
    p.fee_amount,
    p.shipping_cost_amount,
    p.adjustment_amount,
    ROUND(s.settlement_amount::numeric, 2) AS settlement_amount,
    p.order_count,
    p.transaction_count
  FROM per_statement p
  JOIN public.tiktok_statements s ON s.id = p.statement_id
  ORDER BY s.statement_time DESC;
$function$;

NOTIFY pgrst, 'reload schema';
