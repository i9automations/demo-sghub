ALTER TABLE public.fiscal_action_requests
  DROP CONSTRAINT IF EXISTS fiscal_action_requests_case_key_fkey;

NOTIFY pgrst, 'reload schema';
