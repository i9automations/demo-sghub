import { describe, it, expect, vi, beforeEach } from "vitest";

// Use vi.hoisted so mock variables are available inside vi.mock factories
const { mockUpdate, mockEq, mockFrom, mockInvalidateQueries } = vi.hoisted(() => {
  const mockEq = vi.fn();
  const mockUpdate = vi.fn(() => ({ eq: mockEq }));
  const mockFrom = vi.fn(() => ({ update: mockUpdate }));
  const mockInvalidateQueries = vi.fn();
  return { mockUpdate, mockEq, mockFrom, mockInvalidateQueries };
});

vi.mock("@/lib/supabase", () => ({
  supabaseSG: {
    from: mockFrom,
  },
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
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

import { useUpdateQuoteProcess } from "../useQuoteProcesses";

describe("useQuoteProcesses", () => {
  it.todo("fetches processes ordered by created_at descending (PROC-01)");
  it.todo("returns SGQuoteProcess[] with correct shape (PROC-01)");
});

describe("useCreateQuoteProcess", () => {
  it.todo("inserts process with name, status, notes (PROC-01)");
  it.todo("invalidates sg-quote-processes query on success (PROC-01)");
});

describe("useUpdateQuoteProcess", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEq.mockResolvedValue({ error: null });
  });

  it("patches process fields and sets updated_at — status 'finalized' (CONF-04)", async () => {
    const { mutateAsync } = useUpdateQuoteProcess();
    await mutateAsync({ id: "proc-1", status: "finalized" });

    expect(mockFrom).toHaveBeenCalledWith("sg_quote_processes");
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "finalized",
        updated_at: expect.any(String),
      })
    );
    expect(mockEq).toHaveBeenCalledWith("id", "proc-1");
  });

  it("invalidates ['sg-quote-processes'] query key on success", async () => {
    const { mutateAsync } = useUpdateQuoteProcess();
    await mutateAsync({ id: "proc-1", status: "finalized" });

    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sg-quote-processes"],
    });
  });
});
