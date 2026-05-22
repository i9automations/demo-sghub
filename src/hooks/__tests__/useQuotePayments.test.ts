import { describe, it, expect, vi, beforeEach } from "vitest";

// Use vi.hoisted so mock variables are available inside vi.mock factories
const {
  mockInsert,
  mockUpdate,
  mockEqUpdate,
  mockSelect,
  mockEqSelect,
  mockOrder,
  mockFrom,
  mockToastError,
  mockToastSuccess,
  mockInvalidateQueries,
  mockGetQueryData,
  mockSetQueryData,
  mockCancelQueries,
} = vi.hoisted(() => {
  const mockOrder = vi.fn();
  const mockEqSelect = vi.fn(() => ({ order: mockOrder }));
  const mockSelect = vi.fn(() => ({ eq: mockEqSelect }));
  const mockInsert = vi.fn();
  const mockEqUpdate = vi.fn();
  const mockUpdate = vi.fn(() => ({ eq: mockEqUpdate }));
  const mockFrom = vi.fn((table: string) => {
    if (table === "sg_quote_payments") {
      return { select: mockSelect, insert: mockInsert, update: mockUpdate };
    }
    return {};
  });
  const mockToastError = vi.fn();
  const mockToastSuccess = vi.fn();
  const mockInvalidateQueries = vi.fn();
  const mockGetQueryData = vi.fn();
  const mockSetQueryData = vi.fn();
  const mockCancelQueries = vi.fn();
  return {
    mockInsert,
    mockUpdate,
    mockEqUpdate,
    mockSelect,
    mockEqSelect,
    mockOrder,
    mockFrom,
    mockToastError,
    mockToastSuccess,
    mockInvalidateQueries,
    mockGetQueryData,
    mockSetQueryData,
    mockCancelQueries,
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
      getQueryData: mockGetQueryData,
      setQueryData: mockSetQueryData,
      cancelQueries: mockCancelQueries,
    }),
    useMutation: (opts: {
      mutationFn: (payload: unknown) => Promise<unknown>;
      onSuccess?: (data: unknown, vars: unknown) => void;
      onError?: (err: unknown, vars: unknown, context: unknown) => void;
      onSettled?: (data: unknown, err: unknown, vars: unknown) => void;
      onMutate?: (vars: unknown) => Promise<unknown>;
    }) => ({
      mutateAsync: async (payload: unknown) => {
        let context: unknown;
        if (opts.onMutate) {
          context = await opts.onMutate(payload);
        }
        try {
          const data = await opts.mutationFn(payload);
          opts.onSuccess?.(data, payload);
          opts.onSettled?.(data, null, payload);
          return data;
        } catch (err) {
          opts.onError?.(err, payload, context);
          opts.onSettled?.(undefined, err, payload);
          throw err;
        }
      },
    }),
  };
});

import { useCreatePayment, useTogglePaymentPaid } from "../useQuotePayments";

const mockPendingPayment = {
  id: "pay-1",
  allocation_id: "alloc-1",
  amount: 500,
  due_date: "2024-07-01",
  status: "pending" as const,
  paid_at: null,
  notes: null,
  created_at: "2024-01-01T00:00:00Z",
};

const mockPaidPayment = {
  ...mockPendingPayment,
  id: "pay-2",
  status: "paid" as const,
  paid_at: "2024-06-15T10:00:00Z",
};

describe("useCreatePayment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInsert.mockResolvedValue({ error: null });
  });

  it("inserts with status 'pending' and paid_at null", async () => {
    const { mutateAsync } = useCreatePayment();
    await mutateAsync({
      allocation_id: "alloc-1",
      amount: 500,
      due_date: "2024-07-01",
      notes: null,
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "pending",
        paid_at: null,
        allocation_id: "alloc-1",
        amount: 500,
        due_date: "2024-07-01",
      })
    );
  });

  it("insert includes created_at as ISO string", async () => {
    const { mutateAsync } = useCreatePayment();
    await mutateAsync({
      allocation_id: "alloc-1",
      amount: 500,
      due_date: "2024-07-01",
      notes: null,
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        created_at: expect.any(String),
      })
    );
  });

  it("on success, invalidates ['sg-quote-payments', allocation_id]", async () => {
    const { mutateAsync } = useCreatePayment();
    await mutateAsync({
      allocation_id: "alloc-1",
      amount: 500,
      due_date: "2024-07-01",
      notes: null,
    });

    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sg-quote-payments", "alloc-1"],
    });
  });
});

describe("useTogglePaymentPaid", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEqUpdate.mockResolvedValue({ error: null });
    mockGetQueryData.mockReturnValue([]);
    mockCancelQueries.mockResolvedValue(undefined);
  });

  it("when payment.status is 'pending', updates to status 'paid' with paid_at set", async () => {
    const { mutateAsync } = useTogglePaymentPaid();
    await mutateAsync(mockPendingPayment);

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "paid",
        paid_at: expect.any(String),
      })
    );
    expect(mockEqUpdate).toHaveBeenCalledWith("id", "pay-1");
  });

  it("when payment.status is 'paid', updates to status 'pending' with paid_at null", async () => {
    const { mutateAsync } = useTogglePaymentPaid();
    await mutateAsync(mockPaidPayment);

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "pending",
        paid_at: null,
      })
    );
    expect(mockEqUpdate).toHaveBeenCalledWith("id", "pay-2");
  });
});
