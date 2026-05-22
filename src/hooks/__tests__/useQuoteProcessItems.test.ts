import { describe, it } from "vitest";

describe("useQuoteProcessItems", () => {
  it.todo("fetches items filtered by processId (PROC-02)");
  it.todo("is disabled when processId is null (PROC-02)");
});

describe("useCreateProcessItem", () => {
  it.todo("inserts item with sku, quantity, bath_type, tool_type, is_sample (PROC-02)");
  it.todo("invalidates sg-quote-process-items for the given process_id (PROC-02)");
});

describe("useBulkCreateProcessItems", () => {
  it.todo("inserts multiple items in a single call (PROC-03)");
  it.todo("invalidates sg-quote-process-items for the given process_id (PROC-03)");
});

describe("useDeleteProcessItem", () => {
  it.todo("deletes single item by id, not by process_id (PROC-02)");
});
