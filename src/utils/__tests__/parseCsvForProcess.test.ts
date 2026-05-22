import { describe, it } from "vitest";

describe("parseCsvForProcess", () => {
  it.todo("parses valid CSV rows with sku and quantity columns (PROC-03)");
  it.todo("accepts alternative header aliases: SKU, codigo, Codigo, ref (PROC-03)");
  it.todo("accepts alternative quantity aliases: qtd, quantidade, Quantidade (PROC-03)");
  it.todo("rejects rows with blank SKU (PROC-03)");
  it.todo("rejects rows with unknown SKU not in parentSkuSet (PROC-03)");
  it.todo("defaults quantity to 1 when missing or invalid (PROC-03)");
  it.todo("returns separate valid and rejected arrays (PROC-03)");
  it.todo("skips empty lines (PROC-03)");
});
