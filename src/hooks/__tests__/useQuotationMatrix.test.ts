import { describe, it, expect } from "vitest";
import {
  buildResponseMap,
  buildMinPriceMap,
  buildRowTotalMap,
  buildInvitationsList,
} from "../useQuotationMatrix";

// ── Shared mock data ──────────────────────────────────────────────────────────

const mockInvitations = [
  {
    id: "inv-1",
    supplier_id: "sup-1",
    sg_suppliers: { id: "sup-1", name: "Fornecedor Alpha" },
    sg_quote_responses: [
      {
        id: "resp-1",
        invitation_id: "inv-1",
        process_item_id: "item-1",
        status: "accepted" as const,
        proposed_price: 100,
        lead_time_days: 10,
        observations: null,
        responded_at: "2024-01-01T00:00:00Z",
      },
      {
        id: "resp-2",
        invitation_id: "inv-1",
        process_item_id: "item-2",
        status: "rejected" as const,
        proposed_price: null,
        lead_time_days: null,
        observations: null,
        responded_at: "2024-01-01T00:00:00Z",
      },
    ],
  },
  {
    id: "inv-2",
    supplier_id: "sup-2",
    sg_suppliers: { id: "sup-2", name: "Fornecedor Beta" },
    sg_quote_responses: [
      {
        id: "resp-3",
        invitation_id: "inv-2",
        process_item_id: "item-1",
        status: "counter_proposal" as const,
        proposed_price: 85,
        lead_time_days: 15,
        observations: "Precisa de ajuste",
        responded_at: "2024-01-01T00:00:00Z",
      },
    ],
  },
];

const mockAllocations = [
  {
    id: "alloc-1",
    process_id: "proc-1",
    process_item_id: "item-1",
    supplier_id: "sup-1",
    allocated_quantity: 50,
    final_price: 100,
    status: "allocated" as const,
    purchase_order_id: null,
    created_at: "2024-01-01T00:00:00Z",
  },
  {
    id: "alloc-2",
    process_id: "proc-1",
    process_item_id: "item-1",
    supplier_id: "sup-2",
    allocated_quantity: 30,
    final_price: 85,
    status: "allocated" as const,
    purchase_order_id: null,
    created_at: "2024-01-01T00:00:00Z",
  },
  {
    id: "alloc-3",
    process_id: "proc-1",
    process_item_id: "item-2",
    supplier_id: "sup-1",
    allocated_quantity: 20,
    final_price: 95,
    status: "allocated" as const,
    purchase_order_id: null,
    created_at: "2024-01-01T00:00:00Z",
  },
];

// ── buildResponseMap ──────────────────────────────────────────────────────────

describe("buildResponseMap", () => {
  it("returns Map keyed by invitationId::processItemId", () => {
    const map = buildResponseMap(mockInvitations);

    expect(map.get("inv-1::item-1")).toBeDefined();
    expect(map.get("inv-1::item-1")?.proposed_price).toBe(100);
    expect(map.get("inv-1::item-2")).toBeDefined();
    expect(map.get("inv-2::item-1")).toBeDefined();
    expect(map.get("inv-2::item-1")?.proposed_price).toBe(85);
  });

  it("returns empty Map for empty invitations array", () => {
    const map = buildResponseMap([]);
    expect(map.size).toBe(0);
  });
});

// ── buildMinPriceMap ──────────────────────────────────────────────────────────

describe("buildMinPriceMap", () => {
  it("returns minimum non-rejected price per processItemId", () => {
    const map = buildMinPriceMap(mockInvitations);
    // item-1 has 100 (accepted) and 85 (counter_proposal) → min = 85
    expect(map.get("item-1")).toBe(85);
  });

  it("excludes rejected responses from minimum calculation", () => {
    const map = buildMinPriceMap(mockInvitations);
    // item-2 only has a rejected response → no min price
    expect(map.has("item-2")).toBe(false);
  });

  it("excludes null proposed_price responses", () => {
    const invitationsWithNull = [
      {
        id: "inv-1",
        supplier_id: "sup-1",
        sg_suppliers: { id: "sup-1", name: "Alpha" },
        sg_quote_responses: [
          {
            id: "resp-1",
            invitation_id: "inv-1",
            process_item_id: "item-1",
            status: "accepted" as const,
            proposed_price: null,
            lead_time_days: null,
            observations: null,
            responded_at: "2024-01-01T00:00:00Z",
          },
        ],
      },
    ];
    const map = buildMinPriceMap(invitationsWithNull);
    expect(map.has("item-1")).toBe(false);
  });
});

// ── buildRowTotalMap ──────────────────────────────────────────────────────────

describe("buildRowTotalMap", () => {
  it("sums allocated_quantity per process_item_id", () => {
    const map = buildRowTotalMap(mockAllocations);
    // item-1: 50 + 30 = 80
    expect(map.get("item-1")).toBe(80);
    // item-2: 20
    expect(map.get("item-2")).toBe(20);
  });

  it("returns empty Map for empty allocations array", () => {
    const map = buildRowTotalMap([]);
    expect(map.size).toBe(0);
  });
});

// ── buildInvitationsList ──────────────────────────────────────────────────────

describe("buildInvitationsList", () => {
  it("extracts id, supplier_id, supplier_name from raw invitation data", () => {
    const list = buildInvitationsList(mockInvitations);
    expect(list).toHaveLength(2);
    expect(list[0]).toEqual({
      id: "inv-1",
      supplier_id: "sup-1",
      supplier_name: "Fornecedor Alpha",
    });
    expect(list[1]).toEqual({
      id: "inv-2",
      supplier_id: "sup-2",
      supplier_name: "Fornecedor Beta",
    });
  });
});
