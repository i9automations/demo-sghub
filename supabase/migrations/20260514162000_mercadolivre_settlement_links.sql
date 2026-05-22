-- Exposes the Account Money settlement rows linked to each Mercado Livre order.
-- This lets the UI show the concrete Mercado Pago repasse/source row behind
-- each reconciled order.

CREATE OR REPLACE VIEW public.ml_order_settlement_links AS
WITH ranked AS (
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
)
SELECT
  COALESCE(m.order_id, m.external_reference) AS order_id,
  m.source_id,
  m.report_id,
  m.file_name,
  m.transaction_type,
  NULLIF(m.raw_row->>'TRANSACTION_DATE', '') AS transaction_date,
  NULLIF(m.raw_row->>'SETTLEMENT_DATE', '') AS settlement_date,
  m.transaction_amount,
  m.fee_amount,
  m.mkp_fee_amount,
  m.financing_fee_amount,
  m.shipping_fee_amount,
  m.taxes_amount,
  m.coupon_amount,
  m.settlement_net_amount,
  m.real_amount,
  m.payment_method,
  m.payment_method_type,
  m.installments,
  COALESCE(m.shipping_id, NULLIF(m.raw_row->>'SHIPPING_ID', '')) AS shipping_id,
  COALESCE(m.pack_id, NULLIF(m.raw_row->>'PACK_ID', '')) AS pack_id,
  m.synced_at,
  m.raw_row
FROM ranked m
WHERE m.dedupe_rank = 1;

GRANT SELECT ON public.ml_order_settlement_links TO anon, authenticated, service_role;
