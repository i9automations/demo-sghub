-- TikTok Shop financial statements and statement transactions.
--
-- Mirrors the Popozuda financial storage, adapted for SG Hub. The sync that
-- reads TikTok Finance API can upsert these rows idempotently by primary key.

CREATE TABLE IF NOT EXISTS public.tiktok_statements (
  id TEXT PRIMARY KEY,
  statement_time TIMESTAMPTZ NOT NULL,
  payment_id TEXT,
  payment_status TEXT,
  payment_time TIMESTAMPTZ,
  currency TEXT,
  revenue_amount NUMERIC(14,2),
  fee_amount NUMERIC(14,2),
  shipping_cost_amount NUMERIC(14,2),
  adjustment_amount NUMERIC(14,2),
  net_sales_amount NUMERIC(14,2),
  settlement_amount NUMERIC(14,2),
  raw_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tiktok_statements_time
  ON public.tiktok_statements (statement_time DESC);
CREATE INDEX IF NOT EXISTS idx_tiktok_statements_payment_time
  ON public.tiktok_statements (payment_time DESC);
CREATE INDEX IF NOT EXISTS idx_tiktok_statements_payment_status
  ON public.tiktok_statements (payment_status);

ALTER TABLE public.tiktok_statements ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tiktok_statements'
      AND policyname = 'read_all_tiktok_statements'
  ) THEN
    CREATE POLICY "read_all_tiktok_statements"
      ON public.tiktok_statements
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.tiktok_statement_transactions (
  id TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL,
  statement_time TIMESTAMPTZ NOT NULL,
  type TEXT NOT NULL,
  order_id TEXT,
  adjustment_id TEXT,
  adjustment_order_id TEXT,
  order_create_time TIMESTAMPTZ,
  currency TEXT,

  fee_amount NUMERIC(14,2),
  settlement_amount NUMERIC(14,2),
  adjustment_amount NUMERIC(14,2),

  platform_commission_amount NUMERIC(14,2),
  affiliate_commission_amount NUMERIC(14,2),
  affiliate_ads_commission_amount NUMERIC(14,2),
  affiliate_commission_before_pit NUMERIC(14,2),
  affiliate_partner_commission_amount NUMERIC(14,2),
  referral_fee_amount NUMERIC(14,2),
  transaction_fee_amount NUMERIC(14,2),
  sales_tax_amount NUMERIC(14,2),
  iva_vat_amount NUMERIC(14,2),
  isr_income_tax_amount NUMERIC(14,2),
  refund_administration_fee_amount NUMERIC(14,2),
  retail_delivery_fee_amount NUMERIC(14,2),
  signature_confirmation_fee_amount NUMERIC(14,2),

  gross_sales_amount NUMERIC(14,2),
  gross_sales_refund_amount NUMERIC(14,2),
  net_sales_amount NUMERIC(14,2),
  revenue_amount NUMERIC(14,2),
  after_seller_discounts_subtotal_amount NUMERIC(14,2),

  seller_discount_amount NUMERIC(14,2),
  seller_discount_refund_amount NUMERIC(14,2),
  platform_discount_amount NUMERIC(14,2),
  platform_discount_refund_amount NUMERIC(14,2),
  platform_refund_subsidy_amount NUMERIC(14,2),

  actual_shipping_fee_amount NUMERIC(14,2),
  actual_return_shipping_fee_amount NUMERIC(14,2),
  customer_paid_shipping_fee_amount NUMERIC(14,2),
  customer_paid_shipping_fee_refund_amount NUMERIC(14,2),
  customer_shipping_fee_amount NUMERIC(14,2),
  customer_shipping_fee_offset_amount NUMERIC(14,2),
  shipping_fee_amount NUMERIC(14,2),
  shipping_cost_amount NUMERIC(14,2),
  shipping_cost_discount_amount NUMERIC(14,2),
  fbm_shipping_cost_amount NUMERIC(14,2),
  fbt_shipping_cost_amount NUMERIC(14,2),
  fbt_fulfillment_fee_amount NUMERIC(14,2),
  fbt_fulfillment_fee_reimbursement_amount NUMERIC(14,2),
  platform_shipping_fee_discount_amount NUMERIC(14,2),
  refund_shipping_cost_discount_amount NUMERIC(14,2),
  return_shipping_fee_amount NUMERIC(14,2),
  shipping_fee_subsidy_amount NUMERIC(14,2),
  shipping_insurance_fee_amount NUMERIC(14,2),
  promo_shipping_incentive_amount NUMERIC(14,2),

  customer_payment_amount NUMERIC(14,2),
  customer_order_refund_amount NUMERIC(14,2),
  customer_refund_amount NUMERIC(14,2),

  raw_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tiktok_statement_txns_order_id
  ON public.tiktok_statement_transactions (order_id);
CREATE INDEX IF NOT EXISTS idx_tiktok_statement_txns_adjustment_order_id
  ON public.tiktok_statement_transactions (adjustment_order_id);
CREATE INDEX IF NOT EXISTS idx_tiktok_statement_txns_statement_id
  ON public.tiktok_statement_transactions (statement_id);
CREATE INDEX IF NOT EXISTS idx_tiktok_statement_txns_statement_time
  ON public.tiktok_statement_transactions (statement_time);
CREATE INDEX IF NOT EXISTS idx_tiktok_statement_txns_type
  ON public.tiktok_statement_transactions (type);

ALTER TABLE public.tiktok_statement_transactions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tiktok_statement_transactions'
      AND policyname = 'read_all_tiktok_statement_transactions'
  ) THEN
    CREATE POLICY "read_all_tiktok_statement_transactions"
      ON public.tiktok_statement_transactions
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;
END $$;
