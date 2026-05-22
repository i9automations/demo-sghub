import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";

// Saint Germain's CNPJ — the only CNPJ that has a SEFAZ DF-e cert in this project.
// Documents are pulled by /opt/sg-sync/src/syncs/sefaz-dfe-distribution.ts on the VPS
// every 15 min and written to public.sefaz_dfe_documents.
export const SG_CNPJ = "40772534000150";

export const SEFAZ_PAGE_SIZE = 50;

export interface SefazDocumentRow {
  access_key: string;
  document_type: string;
  status: string | null;
  status_code: string | null;
  status_reason: string | null;
  operation_type: string | null;
  issuer_cnpj: string | null;
  issuer_name: string | null;
  recipient_cnpj: string | null;
  recipient_name: string | null;
  invoice_number: string | null;
  invoice_series: string | null;
  issued_at: string | null;
  total_amount: number | null;
  received_at: string | null;
  updated_at: string | null;
}

export type SefazStatusFilter = "all" | "authorized" | "cancelled" | "denied" | "received" | "other";
export type SefazDocTypeFilter = "all" | "NFe" | "resNFe" | "procEventoNFe" | "other";

export interface SefazDocumentsFilters {
  eventMonth: string; // "all" or YYYY-MM
  status: SefazStatusFilter;
  documentType: SefazDocTypeFilter;
  search: string;
  page: number;
}

export const DEFAULT_SEFAZ_FILTERS: SefazDocumentsFilters = {
  eventMonth: "all",
  status: "all",
  documentType: "all",
  search: "",
  page: 0,
};

function monthRange(eventMonth: string): { from: string; to: string } | null {
  if (eventMonth === "all" || !/^\d{4}-\d{2}$/.test(eventMonth)) return null;
  const [yearStr, monthStr] = eventMonth.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const from = new Date(Date.UTC(year, month - 1, 1)).toISOString();
  const to = new Date(Date.UTC(year, month, 1)).toISOString();
  return { from, to };
}

export interface SefazDocumentsResult {
  rows: SefazDocumentRow[];
  total: number;
  lastSyncAt: string | null;
}

export function useSefazDocuments(filters: SefazDocumentsFilters) {
  return useQuery<SefazDocumentsResult>({
    queryKey: ["sg-sefaz-documents", filters],
    queryFn: async () => {
      let query = supabaseSG
        .from("sefaz_dfe_documents")
        .select(
          [
            "access_key",
            "document_type",
            "status",
            "status_code",
            "status_reason",
            "operation_type",
            "issuer_cnpj",
            "issuer_name",
            "recipient_cnpj",
            "recipient_name",
            "invoice_number",
            "invoice_series",
            "issued_at",
            "total_amount",
            "received_at",
            "updated_at",
          ].join(","),
          { count: "exact" },
        )
        .eq("cnpj", SG_CNPJ)
        // Exclude anything Saint Germain itself emitted — this view is strictly
        // notes that third parties issued against the company.
        .neq("issuer_cnpj", SG_CNPJ)
        .order("issued_at", { ascending: false, nullsFirst: false });

      const window = monthRange(filters.eventMonth);
      if (window) {
        query = query.gte("issued_at", window.from).lt("issued_at", window.to);
      }

      if (filters.status !== "all") {
        if (filters.status === "other") {
          query = query.not("status", "in", "(authorized,cancelled,denied,received)");
        } else {
          query = query.eq("status", filters.status);
        }
      }

      if (filters.documentType !== "all") {
        if (filters.documentType === "other") {
          query = query.not("document_type", "in", "(NFe,resNFe,procEventoNFe)");
        } else {
          query = query.eq("document_type", filters.documentType);
        }
      }

      const search = filters.search.trim();
      if (search) {
        const digits = search.replace(/\D/g, "");
        const orClauses: string[] = [
          `issuer_name.ilike.%${search}%`,
          `invoice_number.ilike.%${search}%`,
        ];
        if (digits.length >= 8) {
          orClauses.push(`issuer_cnpj.ilike.%${digits}%`);
        }
        if (digits.length >= 12) {
          orClauses.push(`access_key.ilike.%${digits}%`);
        }
        query = query.or(orClauses.join(","));
      }

      const from = filters.page * SEFAZ_PAGE_SIZE;
      const to = from + SEFAZ_PAGE_SIZE - 1;
      query = query.range(from, to);

      const { data, error, count } = await query;
      if (error) throw new Error(error.message);

      const rows = (data ?? []) as SefazDocumentRow[];
      const lastSyncAt = rows.reduce<string | null>((acc, row) => {
        if (!row.updated_at) return acc;
        return acc && acc > row.updated_at ? acc : row.updated_at;
      }, null);

      return {
        rows,
        total: count ?? rows.length,
        lastSyncAt,
      };
    },
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export interface SefazSyncState {
  cnpj: string;
  last_nsu: string | null;
  max_nsu: string | null;
  last_synced_at: string | null;
  last_status_reason: string | null;
  last_error: string | null;
}

export function useSefazSyncState() {
  return useQuery<SefazSyncState | null>({
    queryKey: ["sg-sefaz-sync-state", SG_CNPJ],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sefaz_dfe_sync_state")
        .select("cnpj,last_nsu,max_nsu,last_synced_at,last_status_reason,last_error")
        .eq("cnpj", SG_CNPJ)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as SefazSyncState | null) ?? null;
    },
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}
