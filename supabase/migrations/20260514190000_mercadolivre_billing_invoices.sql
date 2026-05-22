-- Mercado Livre billing invoices.
--
-- These tables store the seller account billing periods shown in
-- myaccount.mercadolivre.com.br/billing/detail/YYYYMMDD. They are separate
-- from order-date finance/settlement rows because fees from one sales month can
-- be charged in a later billing period.

CREATE TABLE IF NOT EXISTS public.mercadolivre_billing_periods (
  period_key TEXT PRIMARY KEY,
  group_id TEXT NOT NULL DEFAULT 'ML',
  document_type TEXT NOT NULL DEFAULT 'BILL',
  date_from DATE,
  date_to DATE,
  expiration_date DATE,
  debt_expiration_date DATE,
  amount NUMERIC(14,2),
  unpaid_amount NUMERIC(14,2),
  period_status TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_billing_periods_dates
  ON public.mercadolivre_billing_periods (date_from, date_to);
CREATE INDEX IF NOT EXISTS idx_ml_billing_periods_status
  ON public.mercadolivre_billing_periods (period_status);

CREATE TABLE IF NOT EXISTS public.mercadolivre_billing_documents (
  document_id TEXT PRIMARY KEY,
  period_key TEXT NOT NULL,
  group_id TEXT NOT NULL DEFAULT 'ML',
  document_type TEXT,
  expiration_date DATE,
  amount NUMERIC(14,2),
  unpaid_amount NUMERIC(14,2),
  document_status TEXT,
  site_id TEXT,
  currency_id TEXT,
  count_details INTEGER,
  files JSONB,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_billing_documents_period
  ON public.mercadolivre_billing_documents (period_key);

CREATE TABLE IF NOT EXISTS public.mercadolivre_billing_period_summaries (
  period_key TEXT PRIMARY KEY,
  group_id TEXT NOT NULL DEFAULT 'ML',
  document_type TEXT NOT NULL DEFAULT 'BILL',
  nickname TEXT,
  date_from DATE,
  date_to DATE,
  expiration_date DATE,
  bill_total_amount NUMERIC(14,2),
  total_perception NUMERIC(14,2),
  operation_discount NUMERIC(14,2),
  total_payment NUMERIC(14,2),
  total_credit_note NUMERIC(14,2),
  total_collected NUMERIC(14,2),
  total_debt NUMERIC(14,2),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_billing_period_summaries_dates
  ON public.mercadolivre_billing_period_summaries (date_from, date_to);

CREATE TABLE IF NOT EXISTS public.mercadolivre_billing_summary_items (
  id TEXT PRIMARY KEY,
  period_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('charge', 'bonus')),
  label TEXT,
  type TEXT,
  group_id INTEGER,
  group_description TEXT,
  amount NUMERIC(14,2),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_billing_summary_items_period
  ON public.mercadolivre_billing_summary_items (period_key);
CREATE INDEX IF NOT EXISTS idx_ml_billing_summary_items_group
  ON public.mercadolivre_billing_summary_items (group_id);
CREATE INDEX IF NOT EXISTS idx_ml_billing_summary_items_kind
  ON public.mercadolivre_billing_summary_items (kind);

CREATE TABLE IF NOT EXISTS public.mercadolivre_billing_period_payments (
  id TEXT PRIMARY KEY,
  period_key TEXT NOT NULL,
  payment_id TEXT,
  credit_note_number TEXT,
  payment_date TIMESTAMPTZ,
  payment_type TEXT,
  payment_type_description TEXT,
  payment_method TEXT,
  payment_method_description TEXT,
  payment_status TEXT,
  payment_status_description TEXT,
  payment_amount NUMERIC(14,2),
  amount_in_this_period NUMERIC(14,2),
  amount_in_other_period NUMERIC(14,2),
  remaining_amount NUMERIC(14,2),
  return_amount NUMERIC(14,2),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_billing_period_payments_period
  ON public.mercadolivre_billing_period_payments (period_key);
CREATE INDEX IF NOT EXISTS idx_ml_billing_period_payments_payment_id
  ON public.mercadolivre_billing_period_payments (payment_id);

CREATE TABLE IF NOT EXISTS public.mercadolivre_billing_period_charges (
  id TEXT PRIMARY KEY,
  period_key TEXT NOT NULL,
  document_id TEXT,
  detail_id TEXT,
  legal_document_number TEXT,
  creation_date_time TIMESTAMPTZ,
  transaction_detail TEXT,
  detail_type TEXT,
  detail_sub_type TEXT,
  detail_amount NUMERIC(14,2),
  debited_from_operation TEXT,
  charge_amount_without_discount NUMERIC(14,2),
  discount_amount NUMERIC(14,2),
  discount_reason TEXT,
  rebate_amount NUMERIC(14,2),
  order_id TEXT,
  sale_id TEXT,
  payment_id TEXT,
  shipping_id TEXT,
  pack_id TEXT,
  item_id TEXT,
  marketplace TEXT,
  currency_id TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ml_billing_period_charges_period
  ON public.mercadolivre_billing_period_charges (period_key);
CREATE INDEX IF NOT EXISTS idx_ml_billing_period_charges_order
  ON public.mercadolivre_billing_period_charges (order_id);
CREATE INDEX IF NOT EXISTS idx_ml_billing_period_charges_payment
  ON public.mercadolivre_billing_period_charges (payment_id);
CREATE INDEX IF NOT EXISTS idx_ml_billing_period_charges_type
  ON public.mercadolivre_billing_period_charges (detail_sub_type);

ALTER TABLE public.mercadolivre_billing_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadolivre_billing_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadolivre_billing_period_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadolivre_billing_summary_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadolivre_billing_period_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadolivre_billing_period_charges ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
  pol TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'mercadolivre_billing_periods',
    'mercadolivre_billing_documents',
    'mercadolivre_billing_period_summaries',
    'mercadolivre_billing_summary_items',
    'mercadolivre_billing_period_payments',
    'mercadolivre_billing_period_charges'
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
  public.mercadolivre_billing_periods,
  public.mercadolivre_billing_documents,
  public.mercadolivre_billing_period_summaries,
  public.mercadolivre_billing_summary_items,
  public.mercadolivre_billing_period_payments,
  public.mercadolivre_billing_period_charges
TO anon, authenticated;

GRANT ALL ON
  public.mercadolivre_billing_periods,
  public.mercadolivre_billing_documents,
  public.mercadolivre_billing_period_summaries,
  public.mercadolivre_billing_summary_items,
  public.mercadolivre_billing_period_payments,
  public.mercadolivre_billing_period_charges
TO service_role;

CREATE OR REPLACE VIEW public.ml_billing_invoice_summary AS
WITH item_totals AS (
  SELECT
    period_key,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'charge'), 0)::numeric, 2) AS charges_total,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'bonus'), 0)::numeric, 2) AS bonuses_total,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'charge' AND group_id = 11), 0)::numeric, 2) AS shipping_amount,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'charge' AND group_id = 14), 0)::numeric, 2) AS sale_fee_amount,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'charge' AND group_id = 24), 0)::numeric, 2) AS advertising_amount,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'charge' AND group_id = 32), 0)::numeric, 2) AS financing_amount,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'charge' AND group_id = 37), 0)::numeric, 2) AS affiliate_amount,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'charge' AND group_id = 39), 0)::numeric, 2) AS taxes_amount,
    ROUND(COALESCE(SUM(amount) FILTER (WHERE kind = 'charge' AND group_id = 6), 0)::numeric, 2) AS full_shipping_amount,
    ROUND(COALESCE(SUM(amount) FILTER (
      WHERE kind = 'charge'
        AND COALESCE(group_id, -1) NOT IN (6, 11, 14, 24, 32, 37, 39)
    ), 0)::numeric, 2) AS other_amount
  FROM public.mercadolivre_billing_summary_items
  GROUP BY period_key
),
documents AS (
  SELECT
    period_key,
    COUNT(*)::integer AS document_count,
    ROUND(COALESCE(SUM(amount), 0)::numeric, 2) AS documents_amount,
    ROUND(COALESCE(SUM(unpaid_amount), 0)::numeric, 2) AS documents_unpaid_amount
  FROM public.mercadolivre_billing_documents
  GROUP BY period_key
),
payments AS (
  SELECT
    period_key,
    COUNT(*)::integer AS payment_count,
    ROUND(COALESCE(SUM(payment_amount), 0)::numeric, 2) AS payment_amount,
    ROUND(COALESCE(SUM(amount_in_this_period), 0)::numeric, 2) AS amount_in_this_period,
    ROUND(COALESCE(SUM(amount_in_other_period), 0)::numeric, 2) AS amount_in_other_period
  FROM public.mercadolivre_billing_period_payments
  GROUP BY period_key
)
SELECT
  s.period_key,
  COALESCE(s.group_id, p.group_id) AS group_id,
  COALESCE(s.document_type, p.document_type) AS document_type,
  s.nickname,
  COALESCE(s.date_from, p.date_from) AS date_from,
  COALESCE(s.date_to, p.date_to) AS date_to,
  COALESCE(s.expiration_date, p.expiration_date) AS expiration_date,
  p.debt_expiration_date,
  COALESCE(p.period_status, CASE WHEN COALESCE(s.total_debt, p.unpaid_amount, 0) = 0 THEN 'PAID' ELSE 'OPEN' END) AS period_status,
  COALESCE(s.bill_total_amount, p.amount, 0)::numeric AS bill_total_amount,
  COALESCE(s.total_perception, 0)::numeric AS total_perception,
  COALESCE(s.operation_discount, 0)::numeric AS operation_discount,
  COALESCE(s.total_payment, 0)::numeric AS total_payment,
  COALESCE(s.total_credit_note, 0)::numeric AS total_credit_note,
  COALESCE(s.total_collected, 0)::numeric AS total_collected,
  COALESCE(s.total_debt, p.unpaid_amount, 0)::numeric AS total_debt,
  COALESCE(i.charges_total, 0)::numeric AS charges_total,
  COALESCE(i.bonuses_total, 0)::numeric AS bonuses_total,
  COALESCE(i.shipping_amount, 0)::numeric AS shipping_amount,
  COALESCE(i.sale_fee_amount, 0)::numeric AS sale_fee_amount,
  COALESCE(i.advertising_amount, 0)::numeric AS advertising_amount,
  COALESCE(i.financing_amount, 0)::numeric AS financing_amount,
  COALESCE(i.affiliate_amount, 0)::numeric AS affiliate_amount,
  COALESCE(i.taxes_amount, 0)::numeric AS taxes_amount,
  COALESCE(i.full_shipping_amount, 0)::numeric AS full_shipping_amount,
  COALESCE(i.other_amount, 0)::numeric AS other_amount,
  COALESCE(d.document_count, 0)::integer AS document_count,
  COALESCE(d.documents_amount, 0)::numeric AS documents_amount,
  COALESCE(d.documents_unpaid_amount, 0)::numeric AS documents_unpaid_amount,
  COALESCE(pm.payment_count, 0)::integer AS payment_count,
  COALESCE(pm.payment_amount, 0)::numeric AS payment_amount,
  COALESCE(pm.amount_in_this_period, 0)::numeric AS amount_in_this_period,
  COALESCE(pm.amount_in_other_period, 0)::numeric AS amount_in_other_period,
  s.synced_at
FROM public.mercadolivre_billing_period_summaries s
LEFT JOIN public.mercadolivre_billing_periods p ON p.period_key = s.period_key
LEFT JOIN item_totals i ON i.period_key = s.period_key
LEFT JOIN documents d ON d.period_key = s.period_key
LEFT JOIN payments pm ON pm.period_key = s.period_key;

GRANT SELECT ON public.ml_billing_invoice_summary TO anon, authenticated, service_role;
