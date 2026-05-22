import { describe, it, expect, vi, beforeEach } from "vitest";

// Use vi.hoisted so mock variables are available inside vi.mock factories
const {
  mockFrom,
  mockInsert,
  mockMaybeSingle,
  mockSelect,
  mockSelectEq,
  mockToastError,
  mockToastSuccess,
  mockUpdate,
  mockUpdateEq,
  mockInvalidateQueries,
} = vi.hoisted(() => {
  const mockSelectEq = vi.fn();
  const mockMaybeSingle = vi.fn();
  const selectQuery = {
    eq: mockSelectEq,
    maybeSingle: mockMaybeSingle,
  };
  mockSelectEq.mockReturnValue(selectQuery);

  const mockUpdateEq = vi.fn();
  const updateQuery = {
    eq: mockUpdateEq,
  };

  const mockSelect = vi.fn(() => selectQuery);
  const mockInsert = vi.fn();
  const mockUpdate = vi.fn(() => updateQuery);
  const mockFrom = vi.fn(() => ({
    select: mockSelect,
    insert: mockInsert,
    update: mockUpdate,
  }));
  const mockToastError = vi.fn();
  const mockToastSuccess = vi.fn();
  const mockInvalidateQueries = vi.fn();

  return {
    mockFrom,
    mockInsert,
    mockMaybeSingle,
    mockSelect,
    mockSelectEq,
    mockToastError,
    mockToastSuccess,
    mockUpdate,
    mockUpdateEq,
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

import { useUpsertAllocation } from "../useQuoteAllocations";

const validPayload = {
  process_id: "proc-1",
  process_item_id: "item-1",
  supplier_id: "sup-1",
  allocated_quantity: 50,
  final_price: 100,
};

describe("useUpsertAllocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    mockInsert.mockResolvedValue({ error: null });
    mockUpdateEq.mockResolvedValue({ error: null });
  });

  it("checks for an existing allocation by process item and supplier", async () => {
    const { mutateAsync } = useUpsertAllocation();
    await mutateAsync(validPayload);

    expect(mockFrom).toHaveBeenCalledWith("sg_quote_allocations");
    expect(mockSelect).toHaveBeenCalledWith("id");
    expect(mockSelectEq).toHaveBeenCalledWith("process_item_id", "item-1");
    expect(mockSelectEq).toHaveBeenCalledWith("supplier_id", "sup-1");
    expect(mockMaybeSingle).toHaveBeenCalled();
  });

  it("inserts a new allocation with status 'allocated' when none exists", async () => {
    const { mutateAsync } = useUpsertAllocation();
    await mutateAsync(validPayload);

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        process_id: "proc-1",
        process_item_id: "item-1",
        supplier_id: "sup-1",
        allocated_quantity: 50,
        final_price: 100,
        status: "allocated",
        created_at: expect.any(String),
      }),
    );
  });

  it("updates the existing allocation when one already exists", async () => {
    mockMaybeSingle.mockResolvedValue({ data: { id: "alloc-1" }, error: null });

    const { mutateAsync } = useUpsertAllocation();
    await mutateAsync(validPayload);

    expect(mockUpdate).toHaveBeenCalledWith({
      allocated_quantity: 50,
      final_price: 100,
      status: "allocated",
    });
    expect(mockUpdateEq).toHaveBeenCalledWith("id", "alloc-1");
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("on success, invalidates queryKey ['sg-quote-allocations', processId]", async () => {
    const { mutateAsync } = useUpsertAllocation();
    await mutateAsync(validPayload);

    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sg-quote-allocations", "proc-1"],
    });
  });

  it("on error, fires toast.error with 'Erro ao salvar alocacao'", async () => {
    mockInsert.mockResolvedValue({ error: new Error("DB error") });

    const { mutateAsync } = useUpsertAllocation();
    await expect(mutateAsync(validPayload)).rejects.toThrow();

    expect(mockToastError).toHaveBeenCalledWith(
      expect.stringContaining("Erro ao salvar alocacao")
    );
  });
});
