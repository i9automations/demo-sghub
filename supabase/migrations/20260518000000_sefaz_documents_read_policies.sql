-- Open read access on the SEFAZ DF-e tables so the Financeiro > NFs recebidas page
-- can list documents emitted against Saint Germain. The original migration enabled
-- RLS and granted SELECT but never added policies, so the anon/authenticated roles
-- had no rows visible. Service role retains full access via RLS bypass.

CREATE POLICY "read_sefaz_dfe_documents"
  ON public.sefaz_dfe_documents
  FOR SELECT TO anon, authenticated USING (true);

CREATE POLICY "read_sefaz_dfe_sync_state"
  ON public.sefaz_dfe_sync_state
  FOR SELECT TO anon, authenticated USING (true);

NOTIFY pgrst, 'reload schema';
