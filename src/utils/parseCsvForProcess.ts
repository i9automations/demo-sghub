import Papa from "papaparse";

export type CsvParseResult = {
  valid: Array<{ sku: string; quantity: number }>;
  rejected: Array<{ row: number; sku: string; reason: string }>;
};

/**
 * Parses a CSV file and validates each row against the known parent SKU catalog.
 *
 * Accepted column headers (case-insensitive aliases):
 *   SKU: sku, SKU, codigo, Codigo, ref
 *   Quantity: quantity, qtd, quantidade, Quantidade (default: 1)
 *
 * Rejects:
 *   - Rows with a blank SKU
 *   - Rows with a SKU not present in parentSkuSet
 *
 * Valid rows with an invalid or missing quantity default to quantity=1.
 */
export function parseCsvForProcess(
  file: File,
  parentSkuSet: Set<string>
): Promise<CsvParseResult> {
  return new Promise((resolve) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        const valid: CsvParseResult["valid"] = [];
        const rejected: CsvParseResult["rejected"] = [];

        const rows = results.data as Record<string, string>[];

        rows.forEach((row, idx) => {
          const sku = String(
            row.sku ?? row.SKU ?? row.codigo ?? row.Codigo ?? row.ref ?? ""
          ).trim();

          const rawQty =
            row.quantity ?? row.qtd ?? row.quantidade ?? row.Quantidade ?? "1";
          const qty = parseInt(String(rawQty), 10);

          if (!sku) {
            rejected.push({
              row: idx + 2, // +1 for header, +1 for 1-based index
              sku: "(vazio)",
              reason: "SKU em branco",
            });
            return;
          }

          if (!parentSkuSet.has(sku)) {
            rejected.push({
              row: idx + 2,
              sku,
              reason: "SKU nao encontrado no catalogo",
            });
            return;
          }

          valid.push({
            sku,
            quantity: isNaN(qty) || qty < 1 ? 1 : qty,
          });
        });

        resolve({ valid, rejected });
      },
    });
  });
}
