-- Split Account Money total fees into visible buckets when Billing details are
-- not available for the order. Account Money exposes FEE_AMOUNT as the total
-- deduction and separate shipping/financing/tax columns, so the remaining
-- amount is the sale/payment fee bucket.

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
account_money_deduped AS (
  SELECT *
  FROM (
    SELECT
      m.*,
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
    FROM public.mercadopago_account_money_movements m
    WHERE COALESCE(m.order_id, m.external_reference) IS NOT NULL
      AND (m.transaction_type IS NULL OR m.transaction_type = 'SETTLEMENT')
  ) ranked
  WHERE dedupe_rank = 1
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
    ROUND(COALESCE(SUM(real_amount), 0)::numeric, 2) AS settlement_real_amount,
    ROUND(GREATEST(
      ABS(COALESCE(SUM(fee_amount), 0)::numeric)
      - ABS(COALESCE(SUM(financing_fee_amount), 0)::numeric)
      - ABS(COALESCE(SUM(shipping_fee_amount), 0)::numeric)
      - ABS(COALESCE(SUM(taxes_amount), 0)::numeric)
      - ABS(COALESCE(SUM(mkp_fee_amount), 0)::numeric),
      0
    ), 2) AS settlement_sale_fee_amount
  FROM account_money_deduped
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
  COALESCE(b.sale_fee_gross, am.settlement_sale_fee_amount)::numeric(14,2) AS sale_fee_gross,
  COALESCE(b.sale_fee_net, am.settlement_sale_fee_amount)::numeric(14,2) AS sale_fee_net,
  b.sale_fee_rebate,
  b.sale_fee_discount,
  b.tax_withholding_amount,
  COALESCE(bc.ml_fee_effective, am.settlement_sale_fee_amount, 0)::numeric AS ml_fee_effective,
  COALESCE(bc.mp_fee_effective, ABS(am.settlement_mkp_fee_amount), 0)::numeric AS mp_fee_effective,
  COALESCE(bc.financing_fee_effective, ABS(am.settlement_financing_fee_amount), 0)::numeric AS financing_fee_effective,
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
