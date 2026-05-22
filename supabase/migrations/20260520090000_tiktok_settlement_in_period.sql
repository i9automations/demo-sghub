-- Add settlement_in_period to get_tiktok_finance_statements_by_sale_period.
--
-- Problem: the "Repasses" KPI on Financeiro TikTok summed settlement_amount,
-- which is the FULL deposit of every statement that touches the selected sale
-- period. A statement settling April + March orders counted its whole deposit
-- toward an "April" view, so Repasses (R$ 1.7M) dwarfed Vendas Liquidas
-- (R$ 1.2M) even though most of that gap is March orders paid out in April.
--
-- revenue_amount / fee_amount / shipping_cost_amount / adjustment_amount were
-- already scoped to the period's linked transactions; only settlement was not.
--
-- Fix: expose settlement_in_period = SUM(settlement_amount) over the same
-- period-linked transactions. The KPI uses this; settlement_amount stays the
-- full bank deposit so the statement table still reconciles against the bank.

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
  settlement_in_period numeric,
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
      ROUND(COALESCE(SUM(t.settlement_amount), 0)::numeric, 2) AS settlement_in_period,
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
    p.settlement_in_period,
    p.order_count,
    p.transaction_count
  FROM per_statement p
  JOIN public.tiktok_statements s ON s.id = p.statement_id
  ORDER BY s.statement_time DESC;
$function$;

NOTIFY pgrst, 'reload schema';
