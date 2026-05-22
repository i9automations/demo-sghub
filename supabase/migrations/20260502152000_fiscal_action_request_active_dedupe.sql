CREATE UNIQUE INDEX IF NOT EXISTS idx_fiscal_action_requests_active_case_action
  ON public.fiscal_action_requests (case_key, action)
  WHERE status IN ('queued', 'processing');

NOTIFY pgrst, 'reload schema';
