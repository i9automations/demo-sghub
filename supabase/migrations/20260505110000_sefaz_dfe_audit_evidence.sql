CREATE TABLE IF NOT EXISTS public.sefaz_dfe_sync_state (
  cnpj TEXT NOT NULL,
  uf TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'producao',
  last_nsu TEXT NOT NULL DEFAULT '000000000000000',
  max_nsu TEXT,
  last_status_code TEXT,
  last_status_reason TEXT,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (cnpj, uf, environment)
);

CREATE TABLE IF NOT EXISTS public.sefaz_dfe_documents (
  access_key TEXT PRIMARY KEY,
  nsu TEXT,
  cnpj TEXT NOT NULL,
  uf TEXT,
  environment TEXT NOT NULL DEFAULT 'producao',
  schema_name TEXT,
  document_type TEXT NOT NULL,
  status TEXT,
  status_code TEXT,
  status_reason TEXT,
  operation_type TEXT,
  finality TEXT,
  issuer_cnpj TEXT,
  issuer_name TEXT,
  recipient_cnpj TEXT,
  recipient_name TEXT,
  invoice_number TEXT,
  invoice_series TEXT,
  issued_at TIMESTAMPTZ,
  total_amount NUMERIC,
  referenced_access_keys TEXT[] NOT NULL DEFAULT '{}',
  raw_xml TEXT,
  raw_json JSONB,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sefaz_dfe_documents_nsu
  ON public.sefaz_dfe_documents (cnpj, environment, nsu);

CREATE INDEX IF NOT EXISTS idx_sefaz_dfe_documents_referenced_keys
  ON public.sefaz_dfe_documents USING GIN (referenced_access_keys);

CREATE INDEX IF NOT EXISTS idx_sefaz_dfe_documents_return_lookup
  ON public.sefaz_dfe_documents (operation_type, finality, issued_at DESC);

CREATE OR REPLACE VIEW public.sefaz_dfe_return_invoice_matches AS
SELECT
  ref.original_access_key,
  d.access_key AS return_access_key,
  d.nsu,
  d.cnpj,
  d.uf,
  d.environment,
  d.status,
  d.status_code,
  d.status_reason,
  d.invoice_number,
  d.invoice_series,
  d.issued_at,
  d.total_amount,
  d.issuer_cnpj,
  d.issuer_name,
  d.recipient_cnpj,
  d.recipient_name,
  d.schema_name,
  d.document_type,
  d.raw_json,
  d.updated_at
FROM public.sefaz_dfe_documents d
CROSS JOIN LATERAL UNNEST(d.referenced_access_keys) AS ref(original_access_key)
WHERE d.operation_type = 'entrada'
  AND d.finality = 'devolucao';

CREATE OR REPLACE VIEW public.fiscal_cancellation_sefaz_evidence AS
SELECT
  c.case_key,
  c.marketplace,
  c.marketplace_order_id,
  c.original_invoice_key,
  m.return_access_key,
  m.invoice_number AS return_invoice_number,
  m.invoice_series AS return_invoice_series,
  m.status AS return_invoice_status,
  m.status_code AS return_invoice_status_code,
  m.status_reason AS return_invoice_status_reason,
  m.issued_at AS return_invoice_issued_at,
  m.total_amount AS return_invoice_amount,
  m.issuer_cnpj AS return_invoice_issuer_cnpj,
  m.issuer_name AS return_invoice_issuer_name,
  m.nsu AS sefaz_nsu,
  m.updated_at AS sefaz_checked_at
FROM public.fiscal_cancellation_audited_orders c
JOIN public.sefaz_dfe_return_invoice_matches m
  ON m.original_access_key = c.original_invoice_key;

GRANT SELECT ON public.sefaz_dfe_sync_state TO anon, authenticated, service_role;
GRANT SELECT ON public.sefaz_dfe_documents TO anon, authenticated, service_role;
GRANT SELECT ON public.sefaz_dfe_return_invoice_matches TO anon, authenticated, service_role;
GRANT SELECT ON public.fiscal_cancellation_sefaz_evidence TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
