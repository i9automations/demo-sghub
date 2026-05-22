-- Mercado Livre finance reconciliation.
--
-- Stores the three layers needed to mirror the TikTok finance model:
-- 1. order/payment discovery from Mercado Livre orders
-- 2. billing/charge details from Mercado Livre billing integration
-- 3. final account-money settlement rows from Mercado Pago

CREATE TABLE IF NOT EXISTS public.mercadolivre_order_payments (
  payment_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  status TEXT,
  status_detail TEXT,
  payment_method_id TEXT,
  payment_type_id TEXT,
  transaction_amount NUMERIC(14,2),
  total_paid_amount NUMERIC(14,2),
  marketplace_fee NUMERIC(14,2),
  shipping_cost NUMERIC(14,2),
  coupon_amount NUMERIC(14,2),
  date_approved TIMESTAMPTZ,
  money_release_date TIMESTAMPTZ,
  money_release_status TEXT,
  raw_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_order_payments_order_id
  ON public.mercadolivre_order_payments (order_id);
CREATE INDEX IF NOT EXISTS idx_ml_order_payments_release_date
  ON public.mercadolivre_order_payments (money_release_date);

CREATE TABLE IF NOT EXISTS public.mercadopago_payments (
  payment_id TEXT PRIMARY KEY,
  order_id TEXT,
  status TEXT,
  status_detail TEXT,
  payment_method_id TEXT,
  payment_type_id TEXT,
  transaction_amount NUMERIC(14,2),
  transaction_amount_refunded NUMERIC(14,2),
  total_paid_amount NUMERIC(14,2),
  net_received_amount NUMERIC(14,2),
  installments INTEGER,
  installment_amount NUMERIC(14,2),
  fee_details_total NUMERIC(14,2),
  money_release_date TIMESTAMPTZ,
  raw_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mp_payments_order_id
  ON public.mercadopago_payments (order_id);
CREATE INDEX IF NOT EXISTS idx_mp_payments_release_date
  ON public.mercadopago_payments (money_release_date);

CREATE TABLE IF NOT EXISTS public.mercadolivre_billing_order_details (
  order_id TEXT PRIMARY KEY,
  payment_ids TEXT[],
  money_release_date TIMESTAMPTZ,
  money_release_status TEXT,
  sale_fee_gross NUMERIC(14,2),
  sale_fee_net NUMERIC(14,2),
  sale_fee_rebate NUMERIC(14,2),
  sale_fee_discount NUMERIC(14,2),
  tax_withholding_amount NUMERIC(14,2),
  charges_total NUMERIC(14,2),
  raw_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_billing_order_details_release_date
  ON public.mercadolivre_billing_order_details (money_release_date);

CREATE TABLE IF NOT EXISTS public.mercadolivre_billing_charges (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  payment_id TEXT,
  detail_id TEXT,
  transaction_detail TEXT,
  detail_type TEXT,
  detail_sub_type TEXT,
  detail_amount NUMERIC(14,2),
  debited_from_operation TEXT,
  discount_amount NUMERIC(14,2),
  rebate_amount NUMERIC(14,2),
  shipping_id TEXT,
  pack_id TEXT,
  raw_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_billing_charges_order_id
  ON public.mercadolivre_billing_charges (order_id);
CREATE INDEX IF NOT EXISTS idx_ml_billing_charges_payment_id
  ON public.mercadolivre_billing_charges (payment_id);
CREATE INDEX IF NOT EXISTS idx_ml_billing_charges_subtype
  ON public.mercadolivre_billing_charges (detail_sub_type);

CREATE TABLE IF NOT EXISTS public.mercadopago_account_money_reports (
  id TEXT PRIMARY KEY,
  begin_date TIMESTAMPTZ,
  end_date TIMESTAMPTZ,
  status TEXT,
  file_name TEXT,
  format TEXT,
  date_created TIMESTAMPTZ,
  downloaded_at TIMESTAMPTZ,
  rows_imported INTEGER,
  raw_json JSONB,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mp_account_reports_period
  ON public.mercadopago_account_money_reports (begin_date, end_date);
CREATE INDEX IF NOT EXISTS idx_mp_account_reports_status
  ON public.mercadopago_account_money_reports (status);

CREATE TABLE IF NOT EXISTS public.mercadopago_account_money_movements (
  id TEXT PRIMARY KEY,
  report_id TEXT,
  file_name TEXT,
  source_id TEXT,
  order_id TEXT,
  external_reference TEXT,
  transaction_type TEXT,
  transaction_amount NUMERIC(14,2),
  fee_amount NUMERIC(14,2),
  mkp_fee_amount NUMERIC(14,2),
  financing_fee_amount NUMERIC(14,2),
  shipping_fee_amount NUMERIC(14,2),
  taxes_amount NUMERIC(14,2),
  coupon_amount NUMERIC(14,2),
  settlement_net_amount NUMERIC(14,2),
  real_amount NUMERIC(14,2),
  payment_method TEXT,
  payment_method_type TEXT,
  installments INTEGER,
  shipping_id TEXT,
  pack_id TEXT,
  raw_row JSONB NOT NULL,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mp_account_movements_order_id
  ON public.mercadopago_account_money_movements (order_id);
CREATE INDEX IF NOT EXISTS idx_mp_account_movements_source_id
  ON public.mercadopago_account_money_movements (source_id);
CREATE INDEX IF NOT EXISTS idx_mp_account_movements_report_id
  ON public.mercadopago_account_money_movements (report_id);
CREATE INDEX IF NOT EXISTS idx_mp_account_movements_transaction_type
  ON public.mercadopago_account_money_movements (transaction_type);

ALTER TABLE public.mercadolivre_order_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadopago_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadolivre_billing_order_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadolivre_billing_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadopago_account_money_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadopago_account_money_movements ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
  pol TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'mercadolivre_order_payments',
    'mercadopago_payments',
    'mercadolivre_billing_order_details',
    'mercadolivre_billing_charges',
    'mercadopago_account_money_reports',
    'mercadopago_account_money_movements'
  ] LOOP
    pol := 'read_all_' || tbl;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = tbl
        AND policyname = pol
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO anon, authenticated USING (true)',
        pol,
        tbl
      );
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON
  public.mercadolivre_order_payments,
  public.mercadopago_payments,
  public.mercadolivre_billing_order_details,
  public.mercadolivre_billing_charges,
  public.mercadopago_account_money_reports,
  public.mercadopago_account_money_movements
TO anon, authenticated;

GRANT ALL ON
  public.mercadolivre_order_payments,
  public.mercadopago_payments,
  public.mercadolivre_billing_order_details,
  public.mercadolivre_billing_charges,
  public.mercadopago_account_money_reports,
  public.mercadopago_account_money_movements
TO service_role;

CREATE OR REPLACE VIEW public.ml_order_finance_summary AS
WITH item_fees AS (
  SELECT
    order_id::text AS order_id,
    ROUND(COALESCE(SUM(sale_fee), 0)::numeric, 2) AS legacy_sale_fee_amount
  FROM public.mercadolivre_order_items
  GROUP BY order_id::text
),
ml_payments AS (
  SELECT
    order_id,
    ARRAY_AGG(payment_id ORDER BY payment_id) AS payment_ids,
    COUNT(*)::integer AS payment_count,
    ROUND(COALESCE(SUM(transaction_amount), 0)::numeric, 2) AS ml_transaction_amount,
    ROUND(COALESCE(SUM(total_paid_amount), 0)::numeric, 2) AS ml_total_paid_amount,
    MIN(money_release_date) AS ml_money_release_date,
    MAX(money_release_status) AS ml_money_release_status
  FROM public.mercadolivre_order_payments
  GROUP BY order_id
),
mp_payments AS (
  SELECT
    order_id,
    COUNT(*)::integer AS mp_payment_count,
    ROUND(COALESCE(SUM(transaction_amount), 0)::numeric, 2) AS mp_transaction_amount,
    ROUND(COALESCE(SUM(total_paid_amount), 0)::numeric, 2) AS mp_total_paid_amount,
    ROUND(COALESCE(SUM(net_received_amount), 0)::numeric, 2) AS payment_net_received_amount,
    ROUND(COALESCE(SUM(fee_details_total), 0)::numeric, 2) AS mp_fee_details_total,
    MIN(money_release_date) AS mp_money_release_date
  FROM public.mercadopago_payments
  WHERE order_id IS NOT NULL
  GROUP BY order_id
),
billing_charges AS (
  SELECT
    order_id,
    ROUND(COALESCE(SUM(CASE WHEN COALESCE(debited_from_operation, 'YES') = 'YES' THEN detail_amount ELSE 0 END), 0)::numeric, 2) AS charges_total,
    ROUND(COALESCE(SUM(CASE
      WHEN detail_sub_type IN ('CVVML')
        OR transaction_detail ILIKE '%Mercado Livre%'
      THEN detail_amount ELSE 0 END), 0)::numeric, 2) AS ml_fee_effective,
    ROUND(COALESCE(SUM(CASE
      WHEN detail_sub_type IN ('CVVPRC')
        OR transaction_detail ILIKE '%Mercado Pago%'
      THEN detail_amount ELSE 0 END), 0)::numeric, 2) AS mp_fee_effective,
    ROUND(COALESCE(SUM(CASE
      WHEN detail_sub_type IN ('CFONPN')
        OR transaction_detail ILIKE '%parcelamento%'
      THEN detail_amount ELSE 0 END), 0)::numeric, 2) AS financing_fee_effective,
    ROUND(COALESCE(SUM(CASE
      WHEN detail_sub_type LIKE 'CFF%'
        OR transaction_detail ILIKE '%envio%'
      THEN detail_amount ELSE 0 END), 0)::numeric, 2) AS shipping_fee_effective
  FROM public.mercadolivre_billing_charges
  GROUP BY order_id
),
account_money AS (
  SELECT
    COALESCE(order_id, external_reference) AS order_id,
    ARRAY_AGG(DISTINCT source_id) FILTER (WHERE source_id IS NOT NULL) AS settlement_source_ids,
    COUNT(*)::integer AS settlement_movement_count,
    ROUND(COALESCE(SUM(transaction_amount), 0)::numeric, 2) AS settlement_transaction_amount,
    ROUND(COALESCE(SUM(fee_amount), 0)::numeric, 2) AS settlement_fee_amount,
    ROUND(COALESCE(SUM(mkp_fee_amount), 0)::numeric, 2) AS settlement_mkp_fee_amount,
    ROUND(COALESCE(SUM(financing_fee_amount), 0)::numeric, 2) AS settlement_financing_fee_amount,
    ROUND(COALESCE(SUM(shipping_fee_amount), 0)::numeric, 2) AS settlement_shipping_fee_amount,
    ROUND(COALESCE(SUM(taxes_amount), 0)::numeric, 2) AS settlement_taxes_amount,
    ROUND(COALESCE(SUM(coupon_amount), 0)::numeric, 2) AS settlement_coupon_amount,
    ROUND(COALESCE(SUM(settlement_net_amount), 0)::numeric, 2) AS settlement_net_amount,
    ROUND(COALESCE(SUM(real_amount), 0)::numeric, 2) AS settlement_real_amount
  FROM public.mercadopago_account_money_movements
  WHERE COALESCE(order_id, external_reference) IS NOT NULL
    AND (transaction_type IS NULL OR transaction_type = 'SETTLEMENT')
  GROUP BY COALESCE(order_id, external_reference)
)
SELECT
  o.id::text AS order_id,
  o.date_created,
  o.status,
  o.status_detail,
  COALESCE(o.paid_amount, o.total_amount, 0)::numeric AS paid_amount,
  o.total_amount::numeric AS total_amount,
  o.seller_shipping_cost::numeric AS seller_shipping_cost,
  o.shipment_id::text AS shipment_id,
  o.pack_id::text AS pack_id,
  COALESCE(ife.legacy_sale_fee_amount, 0)::numeric AS legacy_sale_fee_amount,
  mlp.payment_ids,
  COALESCE(mlp.payment_count, 0)::integer AS payment_count,
  COALESCE(mlp.ml_transaction_amount, mpp.mp_transaction_amount, 0)::numeric AS transaction_amount,
  COALESCE(mlp.ml_total_paid_amount, mpp.mp_total_paid_amount, 0)::numeric AS total_paid_amount,
  mpp.payment_net_received_amount,
  COALESCE(mlp.ml_money_release_date, mpp.mp_money_release_date, b.money_release_date) AS money_release_date,
  COALESCE(mlp.ml_money_release_status, b.money_release_status) AS money_release_status,
  b.sale_fee_gross,
  b.sale_fee_net,
  b.sale_fee_rebate,
  b.sale_fee_discount,
  b.tax_withholding_amount,
  bc.ml_fee_effective,
  bc.mp_fee_effective,
  bc.financing_fee_effective,
  COALESCE(bc.shipping_fee_effective, ABS(am.settlement_shipping_fee_amount), o.seller_shipping_cost, 0)::numeric AS shipping_fee_effective,
  ABS(am.settlement_taxes_amount)::numeric AS taxes_effective,
  CASE
    WHEN am.order_id IS NOT NULL THEN ABS(am.settlement_fee_amount)
    WHEN b.order_id IS NOT NULL THEN COALESCE(bc.charges_total, b.charges_total, 0)
    ELSE NULL
  END::numeric AS charges_total_effective,
  am.settlement_source_ids,
  COALESCE(am.settlement_movement_count, 0)::integer AS settlement_movement_count,
  am.settlement_transaction_amount,
  am.settlement_fee_amount,
  am.settlement_mkp_fee_amount,
  am.settlement_financing_fee_amount,
  am.settlement_shipping_fee_amount,
  am.settlement_taxes_amount,
  am.settlement_coupon_amount,
  am.settlement_net_amount,
  am.settlement_real_amount,
  CASE
    WHEN am.order_id IS NOT NULL THEN 'settled'
    WHEN b.order_id IS NOT NULL THEN 'billed'
    WHEN COALESCE(mlp.payment_count, 0) > 0 OR COALESCE(mpp.mp_payment_count, 0) > 0 THEN 'payment_seen'
    ELSE 'estimated'
  END AS finance_status,
  CASE
    WHEN am.order_id IS NOT NULL THEN 'account_money'
    WHEN b.order_id IS NOT NULL THEN 'billing'
    WHEN COALESCE(mpp.mp_payment_count, 0) > 0 THEN 'mercadopago_payment'
    WHEN COALESCE(mlp.payment_count, 0) > 0 THEN 'mercadolivre_order_payment'
    ELSE 'orders_estimate'
  END AS coverage_source,
  GREATEST(
    COALESCE(o.seller_shipping_cost, 0)::numeric,
    COALESCE(ABS(am.settlement_shipping_fee_amount), 0)::numeric,
    COALESCE(bc.shipping_fee_effective, 0)::numeric
  ) AS expected_shipping_amount,
  COALESCE(ife.legacy_sale_fee_amount, 0)::numeric AS expected_fee_floor_amount
FROM public.mercadolivre_orders o
LEFT JOIN item_fees ife ON ife.order_id = o.id::text
LEFT JOIN ml_payments mlp ON mlp.order_id = o.id::text
LEFT JOIN mp_payments mpp ON mpp.order_id = o.id::text
LEFT JOIN public.mercadolivre_billing_order_details b ON b.order_id = o.id::text
LEFT JOIN billing_charges bc ON bc.order_id = o.id::text
LEFT JOIN account_money am ON am.order_id = o.id::text;

GRANT SELECT ON public.ml_order_finance_summary TO anon, authenticated, service_role;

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
      COALESCE(SUM(GREATEST(COALESCE(charges_total_effective, 0) - COALESCE(shipping_fee_effective, 0), 0)), 0)::numeric AS non_shipping_charges,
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
      END AS effective_charges_calc,
      CASE
        WHEN r.finance_status NOT IN ('settled', 'billed') THEN
          COALESCE(r.expected_shipping_amount, 0) +
          GREATEST(COALESCE(r.expected_fee_floor_amount, 0), COALESCE(r.paid_amount, 0) * rate.estimated_fee_rate)
        ELSE 0
      END AS expected_charges_calc,
      CASE
        WHEN r.finance_status = 'settled' THEN COALESCE(r.settlement_net_amount, 0)
        WHEN r.finance_status = 'billed' THEN COALESCE(r.paid_amount, 0) - COALESCE(r.charges_total_effective, 0)
        ELSE 0
      END AS effective_net_calc,
      CASE
        WHEN r.finance_status NOT IN ('settled', 'billed') THEN
          COALESCE(
            r.payment_net_received_amount,
            COALESCE(r.paid_amount, 0) -
              (
                COALESCE(r.expected_shipping_amount, 0) +
                GREATEST(COALESCE(r.expected_fee_floor_amount, 0), COALESCE(r.paid_amount, 0) * rate.estimated_fee_rate)
              )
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
      COALESCE(SUM(sale_fee_net) FILTER (WHERE is_effective), 0)::numeric AS effective_sale_fee,
      COALESCE(SUM(ml_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_ml_fee,
      COALESCE(SUM(mp_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_mp_fee,
      COALESCE(SUM(financing_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_financing_fee,
      COALESCE(SUM(shipping_fee_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_shipping_fee,
      COALESCE(SUM(taxes_effective) FILTER (WHERE is_effective), 0)::numeric AS effective_taxes,
      COALESCE(SUM(effective_net_calc), 0)::numeric AS effective_net_received,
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
    'effectiveSaleFee', ROUND(a.effective_sale_fee::numeric, 2),
    'effectiveMlFee', ROUND(a.effective_ml_fee::numeric, 2),
    'effectiveMpFee', ROUND(a.effective_mp_fee::numeric, 2),
    'effectiveFinancingFee', ROUND(a.effective_financing_fee::numeric, 2),
    'effectiveShippingFee', ROUND(a.effective_shipping_fee::numeric, 2),
    'effectiveTaxes', ROUND(a.effective_taxes::numeric, 2),
    'effectiveNetReceived', ROUND(a.effective_net_received::numeric, 2),
    'settledNetReceived', ROUND(a.settled_net_received::numeric, 2),
    'expectedChargesTotal', ROUND(a.expected_charges_total::numeric, 2),
    'expectedNetReceived', ROUND(a.expected_net_received::numeric, 2),
    'expectedFeeFloorTotal', ROUND(a.expected_fee_floor_total::numeric, 2),
    'expectedShippingTotal', ROUND(a.expected_shipping_total::numeric, 2),
    'adjustedChargesTotal', ROUND((a.effective_charges_total + a.expected_charges_total)::numeric, 2),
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
