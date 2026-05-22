import { describe, it, expect } from "vitest";

// Pure logic extracted from SupplierPortal — tests the submit guard condition
// The component uses: items.every(i => responses[i.process_item_id]?.status)

interface PortalItem {
  invitation_item_id: string;
  process_item_id: string;
  sku: string;
  quantity: number;
  bath_type: string | null;
  tool_type: string | null;
  is_sample: boolean;
  notes: string | null;
}

type ResponseType = "accepted" | "rejected" | "counter_proposal";

interface ItemResponse {
  status: ResponseType;
  proposed_price: string;
  lead_time_days: string;
  observations: string;
}

function isSubmitReady(items: PortalItem[], responses: Record<string, ItemResponse>): boolean {
  return items.length > 0 && items.every(i => responses[i.process_item_id]?.status);
}

const makeItem = (id: string): PortalItem => ({
  invitation_item_id: `inv-${id}`,
  process_item_id: id,
  sku: `SKU-${id}`,
  quantity: 10,
  bath_type: null,
  tool_type: null,
  is_sample: false,
  notes: null,
});

const makeResponse = (status: ResponseType = "accepted"): ItemResponse => ({
  status,
  proposed_price: "",
  lead_time_days: "",
  observations: "",
});

describe("SupplierResponseForm submit readiness", () => {
  it("is disabled when responses map is empty and items exist", () => {
    const items = [makeItem("1"), makeItem("2"), makeItem("3")];
    const responses: Record<string, ItemResponse> = {};
    expect(isSubmitReady(items, responses)).toBe(false);
  });

  it("is disabled when responses map has fewer entries than items array", () => {
    const items = [makeItem("1"), makeItem("2"), makeItem("3")];
    const responses: Record<string, ItemResponse> = {
      "1": makeResponse("accepted"),
    };
    expect(isSubmitReady(items, responses)).toBe(false);
  });

  it("is disabled when items array is empty", () => {
    const items: PortalItem[] = [];
    const responses: Record<string, ItemResponse> = {};
    expect(isSubmitReady(items, responses)).toBe(false);
  });

  it("is enabled when every item has a response with a status", () => {
    const items = [makeItem("1"), makeItem("2")];
    const responses: Record<string, ItemResponse> = {
      "1": makeResponse("accepted"),
      "2": makeResponse("rejected"),
    };
    expect(isSubmitReady(items, responses)).toBe(true);
  });

  it("is enabled when all items have counter_proposal status", () => {
    const items = [makeItem("1")];
    const responses: Record<string, ItemResponse> = {
      "1": makeResponse("counter_proposal"),
    };
    expect(isSubmitReady(items, responses)).toBe(true);
  });

  it("is disabled when one item has a response but another does not", () => {
    const items = [makeItem("1"), makeItem("2")];
    const responses: Record<string, ItemResponse> = {
      "1": makeResponse("accepted"),
      // "2" missing
    };
    expect(isSubmitReady(items, responses)).toBe(false);
  });
});
