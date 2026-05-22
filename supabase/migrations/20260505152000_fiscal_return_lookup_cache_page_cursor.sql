ALTER TABLE public.fiscal_return_lookup_cache
  ADD COLUMN IF NOT EXISTS next_page integer NOT NULL DEFAULT 1;

UPDATE public.fiscal_return_lookup_cache
SET next_page = 1
WHERE next_page IS NULL;
