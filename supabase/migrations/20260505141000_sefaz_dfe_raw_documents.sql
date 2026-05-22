CREATE TABLE IF NOT EXISTS public.sefaz_dfe_raw_documents (
  cnpj TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'producao',
  nsu TEXT NOT NULL,
  uf TEXT,
  schema_name TEXT,
  document_type TEXT,
  access_key TEXT,
  event_id TEXT,
  status_code TEXT,
  status_reason TEXT,
  parsed_document_saved BOOLEAN NOT NULL DEFAULT false,
  raw_xml TEXT NOT NULL,
  raw_json JSONB,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (cnpj, environment, nsu)
);

CREATE INDEX IF NOT EXISTS idx_sefaz_dfe_raw_documents_access_key
  ON public.sefaz_dfe_raw_documents(access_key)
  WHERE access_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sefaz_dfe_raw_documents_type
  ON public.sefaz_dfe_raw_documents(document_type, received_at DESC);

GRANT SELECT ON public.sefaz_dfe_raw_documents
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
