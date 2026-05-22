import { describe, it, expect, vi, beforeEach } from "vitest";

// Use vi.hoisted so mock variables are available inside vi.mock factories
const {
  mockInsert,
  mockSelectSingle,
  mockUpdate,
  mockEq,
  mockFrom,
  mockToastError,
  mockToastSuccess,
  mockInvalidateQueries,
} = vi.hoisted(() => {
  const mockSelectSingle = vi.fn();
  const mockSelect = vi.fn(() => ({ single: mockSelectSingle }));
  const mockInsert = vi.fn(() => ({ select: mockSelect }));
  const mockEq = vi.fn();
  const mockUpdate = vi.fn(() => ({ eq: mockEq }));
  const mockFrom = vi.fn((table: string) => {
    if (table === "sg_purchase_orders") return { insert: mockInsert };
    if (table === "sg_quote_allocations") return { update: mockUpdate };
    return {};
  });
  const mockToastError = vi.fn();
  const mockToastSuccess = vi.fn();
  const mockInvalidateQueries = vi.fn();
  return {
    mockInsert,
    mockSelectSingle,
    mockUpdate,
    mockEq,
    mockFrom,
    mockToastError,
    mockToastSuccess,
    mockInvalidateQueries,
  };
});

vi.mock("@/lib/supabase", () => ({
  supabaseSG: {
    from: mockFrom,
  },
}));

vi.mock("sonner", () => ({
  toast: {
    error: mockToastError,
    success: mockToastSuccess,
  },
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return {
    ...actual,
    useQueryClient: () => ({
      invalidateQueries: mockInvalidateQueries,
    }),
    useMutation: (opts: {
      mutationFn: (payload: unknown) => Promise<unknown>;
      onSuccess?: (data: unknown, vars: unknown) => void;
      onError?: (err: unknown) => void;
    }) => ({
      mutateAsync: async (payload: unknown) => {
        try {
          const data = await opts.mutationFn(payload);
          opts.onSuccess?.(data, payload);
          return data;
        } catch (err) {
          opts.onError?.(err);
          throw err;
        }
      },
    }),
  };
});

import { useConfirmAllocation } from "../useConfirmAllocation";

const mockAllocation = {
  id: "alloc-1",
  process_id: "proc-1",
  process_item_id: "item-1",
  supplier_id: "sup-1",
  allocated_quantity: 50,
  final_price: 100,
  status: "allocated" as const,
  purchase_order_id: null,
  created_at: "2024-01-01T00:00:00Z",
};

const validPayload = {
  allocation: mockAllocation,
  processName: "Processo Teste",
  supplierName: "Acme Corp",
  sku: "SKU-001",
  expectedAt: "2024-06-01",
};

describe("useConfirmAllocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelectSingle.mockResolvedValue({ data: { id: "po-123" }, error: null });
    mockEq.mockResolvedValue({ error: null });
  });

  it("calls supabaseSG.from('sg_purchase_orders').insert() with correct fields", async () => {
    const { mutateAsync } = useConfirmAllocation();
    await mutateAsync(validPayload);

    expect(mockFrom).toHaveBeenCalledWith("sg_purchase_orders");
    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        name: expect.stringContaining("Processo Teste"),
        expected_at: "2024-06-01",
        status: "pending",
      })
    );
  });

  it("after PO insert succeeds, calls allocation update with purchase_order_id and status 'confirmed'", async () => {
    const { mutateAsync } = useConfirmAllocation();
    await mutateAsync(validPayload);

    expect(mockFrom).toHaveBeenCalledWith("sg_quote_allocations");
    expect(mockUpdate).toHaveBeenCalledWith({
      purchase_order_id: "po-123",
      status: "confirmed",
    });
    expect(mockEq).toHaveBeenCalledWith("id", "alloc-1");
  });

  it("if PO insert throws (returns error), does NOT call allocation update", async () => {
    mockSelectSingle.mockResolvedValue({
      data: null,
      error: new Error("PO insert failed"),
    });

    const { mutateAsync } = useConfirmAllocation();
    await expect(mutateAsync(validPayload)).rejects.toThrow();

    expect(mockFrom).not.toHaveBeenCalledWith("sg_quote_allocations");
  });

  it("invalidates query keys on success", async () => {
    const { mutateAsync } = useConfirmAllocation();
    await mutateAsync(validPayload);

    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sg-quote-allocations-detail", "proc-1"],
    });
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sg-purchase-orders"],
    });
  });
});
