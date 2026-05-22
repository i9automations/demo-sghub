CREATE TABLE IF NOT EXISTS public.tiktok_order_return_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL,
  return_id text,
  order_line_item_id text,
  line_item_id text,
  sku_id text,
  seller_sku text,
  product_id text,
  product_name text,
  sku_name text,
  quantity numeric(14,4) NOT NULL CHECK (quantity > 0),
  raw_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tiktok_order_return_items_order
  ON public.tiktok_order_return_items (order_id);

CREATE INDEX IF NOT EXISTS idx_tiktok_order_return_items_return
  ON public.tiktok_order_return_items (return_id);

ALTER TABLE public.tiktok_order_return_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_tiktok_order_return_items"
  ON public.tiktok_order_return_items;

CREATE POLICY "read_tiktok_order_return_items"
  ON public.tiktok_order_return_items
  FOR SELECT TO anon, authenticated USING (true);

GRANT SELECT ON public.tiktok_order_return_items
  TO anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tiktok_order_return_items
  TO service_role;

CREATE TABLE IF NOT EXISTS public.fiscal_return_lookup_cache (
  cache_key text PRIMARY KEY,
  original_invoice_id text,
  original_invoice_key text,
  start_key date,
  next_start_key date,
  end_key date,
  found_nfes jsonb NOT NULL DEFAULT '[]'::jsonb,
  found_active_return boolean NOT NULL DEFAULT false,
  exhausted boolean NOT NULL DEFAULT false,
  reason text,
  scanned_count integer NOT NULL DEFAULT 0,
  page_count integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_return_lookup_cache_expires
  ON public.fiscal_return_lookup_cache (expires_at);

ALTER TABLE public.fiscal_return_lookup_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_fiscal_return_lookup_cache"
  ON public.fiscal_return_lookup_cache;

CREATE POLICY "read_fiscal_return_lookup_cache"
  ON public.fiscal_return_lookup_cache
  FOR SELECT TO anon, authenticated USING (true);

GRANT SELECT ON public.fiscal_return_lookup_cache
  TO anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fiscal_return_lookup_cache
  TO service_role;

NOTIFY pgrst, 'reload schema';
