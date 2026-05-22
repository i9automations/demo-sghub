-- Correct Mercado Livre finance totals to the seller revenue basis.
--
-- Account Money movements can include buyer-paid financing in the transaction
-- amount and the matching financing fee in FEE_AMOUNT. The dashboard revenue
-- uses the seller sale amount, without that buyer financing pass-through. So
-- the safest seller deduction for settled orders is sale amount minus the real
-- settlement net; the pass-through is kept as explanatory context.

CREATE OR REPLACE FUNCTION public.get_ml_finance_summary(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH period_rows AS (
    SELECT *
    FROM public.ml_order_finance_summary
    WHERE status = 'paid'
      AND date_created IS NOT NULL
      AND date_created >= p_start
      AND date_created <= p_end
  ),
  rate_source AS (
    SELECT
      COALESCE(SUM(paid_amount), 0)::numeric AS revenue,
      COALESCE(SUM(CASE
        WHEN finance_status = 'settled' THEN GREATEST(
          COALESCE(paid_amount, 0)
          - COALESCE(settlement_net_amount, 0)
          - COALESCE(shipping_fee_effective, 0)
          - ABS(COALESCE(settlement_coupon_amount, 0)),
          0
        )
        ELSE GREATEST(
          COALESCE(charges_total_effective, 0)
          - COALESCE(financing_fee_effective, 0)
          - COALESCE(shipping_fee_effective, 0),
          0
        )
      END), 0)::numeric AS non_shipping_charges,
      COUNT(*)::integer AS orders_used
    FROM public.ml_order_finance_summary
    WHERE status = 'paid'
      AND date_created IS NOT NULL
      AND date_created >= (p_end - interval '30 days')
      AND date_created <= p_end
      AND finance_status IN ('settled', 'billed')
      AND COALESCE(charges_total_effective, 0) > 0
  ),
  rate AS (
    SELECT
      CASE WHEN revenue > 0 THEN non_shipping_charges / revenue ELSE 0 END AS estimated_fee_rate,
      CASE WHEN orders_used > 0 THEN 30 ELSE 0 END AS estimated_fee_rate_days_used
    FROM rate_source
  ),
  calc AS (
    SELECT
      r.*,
      ((r.date_created AT TIME ZONE 'America/Sao_Paulo'))::date AS sale_date,
      (r.finance_status IN ('settled', 'billed')) AS is_effective,
      (r.finance_status = 'settled') AS is_settled,
      CASE
        WHEN r.finance_status IN ('settled', 'billed') THEN COALESCE(r.charges_total_effective, 0)
        ELSE 0
      END AS financial_charges_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN GREATEST(
          COALESCE(r.settlement_transaction_amount, 0) - COALESCE(r.paid_amount, 0),
          0
        )
        WHEN r.finance_status = 'billed' THEN COALESCE(r.financing_fee_effective, 0)
        ELSE 0
      END AS pass_through_financing_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN GREATEST(
          COALESCE(r.financing_fee_effective, 0)
          - GREATEST(COALESCE(r.settlement_transaction_amount, 0) - COALESCE(r.paid_amount, 0), 0),
          0
        )
        WHEN r.finance_status = 'billed' THEN 0
        ELSE 0
      END AS net_financing_cost_calc,
      CASE
        WHEN r.finance_status IN ('settled', 'billed') THEN ABS(COALESCE(r.settlement_coupon_amount, 0))
        ELSE 0
      END AS coupon_deduction_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN GREATEST(
          COALESCE(r.paid_amount, 0) - COALESCE(r.settlement_net_amount, 0),
          0
        )
        WHEN r.finance_status = 'billed' THEN
          GREATEST(COALESCE(r.charges_total_effective, 0) - COALESCE(r.financing_fee_effective, 0), 0)
          + ABS(COALESCE(r.settlement_coupon_amount, 0))
        ELSE 0
      END AS effective_charges_calc,
      CASE
        WHEN r.finance_status NOT IN ('settled', 'billed') THEN
          COALESCE(r.expected_shipping_amount, 0) +
          GREATEST(COALESCE(r.expected_fee_floor_amount, 0), COALESCE(r.paid_amount, 0) * rate.estimated_fee_rate)
        ELSE 0
      END AS expected_charges_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN COALESCE(r.settlement_net_amount, 0)
        WHEN r.finance_status = 'billed' THEN
          COALESCE(r.paid_amount, 0)
          - (
            GREATEST(COALESCE(r.charges_total_effective, 0) - COALESCE(r.financing_fee_effective, 0), 0)
            + ABS(COALESCE(r.settlement_coupon_amount, 0))
          )
        ELSE 0
      END AS effective_net_calc,
      CASE
        WHEN r.finance_status NOT IN ('settled', 'billed') THEN
          COALESCE(r.paid_amount, 0) -
          (
            COALESCE(r.expected_shipping_amount, 0) +
            GREATEST(COALESCE(r.expected_fee_floor_amount, 0), COALESCE(r.paid_amount, 0) * rate.estimated_fee_rate)
          )
        ELSE 0
      END AS expected_net_calc,
      rate.estimated_fee_rate,
      rate.estimated_fee_rate_days_used
    FROM period_rows r
    CROSS JOIN rate
  ),
  agg AS (
    SELECT
      COALESCE(SUM(paid_amount), 0)::numeric AS revenue,
      COUNT(*)::integer AS order_count,
      COALESCE(SUM(paid_amount) FILTER (WHERE is_effective), 0)::numeric AS effective_revenue,
      COUNT(*) FILTER (WHERE is_effective)::integer AS effective_orders_count,
      COALESCE(SUM(paid_amount) FILTER (WHERE is_settled), 0)::numeric AS settled_revenue,
      COUNT(*) FILTER (WHERE is_settled)::integer AS settled_orders_count,
      COALESCE(SUM(paid_amount) FILTER (WHERE NOT is_effective), 0)::numeric AS expected_revenue,
      COUNT(*) FILTER (WHERE NOT is_effective)::integer AS expected_orders_count,
      COALESCE(SUM(effective_charges_calc), 0)::numeric AS effective_charges_total,
      COALESCE(SUM(financial_charges_calc), 0)::numeric AS effective_financial_charges_total,
      COALESCE(SUM(pass_through_financing_calc), 0)::numeric AS effective_pass_through_financing_fee,
      COALESCE(SUM(net_financing_cost_calc), 0)::numeric AS effective_net_financing_cost,
      COALESCE(SUM(coupon_deduction_calc), 0)::numeric AS effective_coupon_amount,
      COALESCE(SUM(sale_fee_net) FILTER (WHERE is_effective), 0)::numeric AS effective_sale_fee,
      COALESCE(SUM(ml_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_ml_fee,
      COALESCE(SUM(mp_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_mp_fee,
      COALESCE(SUM(financing_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_financing_fee,
      COALESCE(SUM(shipping_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_shipping_fee,
      COALESCE(SUM(taxes_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_taxes,
      COALESCE(SUM(effective_net_calc), 0)::numeric AS effective_net_received,
      COALESCE(SUM(settlement_transaction_amount) FILTER (WHERE is_settled), 0)::numeric AS settled_transaction_amount,
      COALESCE(SUM(settlement_net_amount) FILTER (WHERE is_settled), 0)::numeric AS settled_net_received,
      COALESCE(SUM(expected_charges_calc), 0)::numeric AS expected_charges_total,
      COALESCE(SUM(expected_net_calc), 0)::numeric AS expected_net_received,
      COALESCE(SUM(expected_fee_floor_amount) FILTER (WHERE NOT is_effective), 0)::numeric AS expected_fee_floor_total,
      COALESCE(SUM(expected_shipping_amount) FILTER (WHERE NOT is_effective), 0)::numeric AS expected_shipping_total,
      MAX(estimated_fee_rate) AS estimated_fee_rate,
      MAX(estimated_fee_rate_days_used) AS estimated_fee_rate_days_used
    FROM calc
  )
  SELECT jsonb_build_object(
    'revenue', ROUND(a.revenue::numeric, 2),
    'orderCount', a.order_count,
    'effectiveRevenue', ROUND(a.effective_revenue::numeric, 2),
    'effectiveOrdersCount', a.effective_orders_count,
    'settledRevenue', ROUND(a.settled_revenue::numeric, 2),
    'settledOrdersCount', a.settled_orders_count,
    'expectedRevenue', ROUND(a.expected_revenue::numeric, 2),
    'expectedOrdersCount', a.expected_orders_count,
    'effectiveChargesTotal', ROUND(a.effective_charges_total::numeric, 2),
    'effectiveSellerDeductionsTotal', ROUND(a.effective_charges_total::numeric, 2),
    'effectiveFinancialChargesTotal', ROUND(a.effective_financial_charges_total::numeric, 2),
    'effectivePassThroughFinancingFee', ROUND(a.effective_pass_through_financing_fee::numeric, 2),
    'effectiveNetFinancingCost', ROUND(a.effective_net_financing_cost::numeric, 2),
    'effectiveCouponAmount', ROUND(a.effective_coupon_amount::numeric, 2),
    'effectiveSaleFee', ROUND(a.effective_sale_fee::numeric, 2),
    'effectiveMlFee', ROUND(a.effective_ml_fee::numeric, 2),
    'effectiveMpFee', ROUND(a.effective_mp_fee::numeric, 2),
    'effectiveFinancingFee', ROUND(a.effective_financing_fee::numeric, 2),
    'effectiveShippingFee', ROUND(a.effective_shipping_fee::numeric, 2),
    'effectiveTaxes', ROUND(a.effective_taxes::numeric, 2),
    'effectiveNetReceived', ROUND(a.effective_net_received::numeric, 2),
    'settledTransactionAmount', ROUND(a.settled_transaction_amount::numeric, 2),
    'settledNetReceived', ROUND(a.settled_net_received::numeric, 2),
    'expectedChargesTotal', ROUND(a.expected_charges_total::numeric, 2),
    'expectedNetReceived', ROUND(a.expected_net_received::numeric, 2),
    'expectedFeeFloorTotal', ROUND(a.expected_fee_floor_total::numeric, 2),
    'expectedShippingTotal', ROUND(a.expected_shipping_total::numeric, 2),
    'adjustedChargesTotal', ROUND((a.effective_charges_total + a.expected_charges_total)::numeric, 2),
    'adjustedSellerDeductionsTotal', ROUND((a.effective_charges_total + a.expected_charges_total)::numeric, 2),
    'adjustedNetReceived', ROUND((a.effective_net_received + a.expected_net_received)::numeric, 2),
    'financeCoverageRevenuePct', CASE WHEN a.revenue > 0 THEN ROUND((a.effective_revenue / a.revenue * 100)::numeric, 2) ELSE 0 END,
    'financeCoverageOrdersPct', CASE WHEN a.order_count > 0 THEN ROUND((a.effective_orders_count::numeric / a.order_count::numeric * 100)::numeric, 2) ELSE 0 END,
    'settlementCoverageRevenuePct', CASE WHEN a.revenue > 0 THEN ROUND((a.settled_revenue / a.revenue * 100)::numeric, 2) ELSE 0 END,
    'settlementCoverageOrdersPct', CASE WHEN a.order_count > 0 THEN ROUND((a.settled_orders_count::numeric / a.order_count::numeric * 100)::numeric, 2) ELSE 0 END,
    'estimatedFeeRate', COALESCE(a.estimated_fee_rate, 0),
    'estimatedFeeRateDaysUsed', COALESCE(a.estimated_fee_rate_days_used, 0),
    'pendingBillingOrdersCount', COALESCE((SELECT COUNT(*) FROM calc WHERE finance_status IN ('payment_seen', 'estimated')), 0),
    'pendingSettlementOrdersCount', COALESCE((SELECT COUNT(*) FROM calc WHERE finance_status <> 'settled'), 0),
    'byStatus', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'status', finance_status,
        'orders', orders,
        'revenue', ROUND(revenue::numeric, 2)
      ) ORDER BY finance_status)
      FROM (
        SELECT finance_status, COUNT(*)::integer AS orders, SUM(paid_amount)::numeric AS revenue
        FROM calc
        GROUP BY finance_status
      ) s
    ), '[]'::jsonb),
    'byDate', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', sale_date::text,
        'revenue', ROUND(revenue::numeric, 2),
        'effectiveCharges', ROUND(effective_charges::numeric, 2),
        'expectedCharges', ROUND(expected_charges::numeric, 2),
        'settledOrders', settled_orders,
        'orders', orders
      ) ORDER BY sale_date)
      FROM (
        SELECT
          sale_date,
          SUM(paid_amount)::numeric AS revenue,
          SUM(effective_charges_calc)::numeric AS effective_charges,
          SUM(expected_charges_calc)::numeric AS expected_charges,
          COUNT(*) FILTER (WHERE is_settled)::integer AS settled_orders,
          COUNT(*)::integer AS orders
        FROM calc
        GROUP BY sale_date
      ) d
    ), '[]'::jsonb)
  )
  FROM agg a;
$$;

GRANT EXECUTE ON FUNCTION public.get_ml_finance_summary(timestamptz, timestamptz)
  TO anon, authenticated, service_role;
