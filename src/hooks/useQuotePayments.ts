import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { SGQuotePayment } from "@/lib/sg-types";

/**
 * Fetches all payments for a given allocation, ordered by due_date ascending.
 * Disabled when allocationId is null.
 */
export function useQuotePayments(allocationId: string | null) {
  return useQuery<SGQuotePayment[]>({
    queryKey: ["sg-quote-payments", allocationId],
    queryFn: async () => {
      const { data, error } = await supabaseSG
        .from("sg_quote_payments")
        .select("*")
        .eq("allocation_id", allocationId!)
        .order("due_date", { ascending: true });

      if (error) throw error;
      return (data || []) as SGQuotePayment[];
    },
    enabled: allocationId !== null,
    staleTime: 2 * 60 * 1000,
  });
}

interface CreatePaymentPayload {
  allocation_id: string;
  amount: number;
  due_date: string;
  notes: string | null;
}

/**
 * Creates a new payment entry for an allocation.
 * Always inserts with status "pending" and paid_at null.
 */
export function useCreatePayment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (vars: CreatePaymentPayload) => {
      const { error } = await supabaseSG
        .from("sg_quote_payments")
        .insert({
          allocation_id: vars.allocation_id,
          amount: vars.amount,
          due_date: vars.due_date,
          notes: vars.notes,
          status: "pending",
          paid_at: null,
          created_at: new Date().toISOString(),
        });

      if (error) throw error;
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({
        queryKey: ["sg-quote-payments", vars.allocation_id],
      });
      toast.success("Pagamento registrado");
    },
    onError: () => {
      toast.error("Erro ao registrar pagamento");
    },
  });
}

/**
 * Toggles a payment between "pending" and "paid".
 * Uses optimistic update pattern for immediate UI feedback.
 * - pending → paid: sets paid_at to current ISO timestamp
 * - paid → pending: clears paid_at to null
 */
export function useTogglePaymentPaid() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payment: SGQuotePayment) => {
      const newStatus = payment.status === "pending" ? "paid" : "pending";
      const newPaidAt = newStatus === "paid" ? new Date().toISOString() : null;

      const { error } = await supabaseSG
        .from("sg_quote_payments")
        .update({ status: newStatus, paid_at: newPaidAt })
        .eq("id", payment.id);

      if (error) throw error;
    },
    onMutate: async (payment: SGQuotePayment) => {
      const queryKey = ["sg-quote-payments", payment.allocation_id];
      await queryClient.cancelQueries({ queryKey });

      const previous = queryClient.getQueryData<SGQuotePayment[]>(queryKey);

      const newStatus = payment.status === "pending" ? "paid" : "pending";
      const newPaidAt = newStatus === "paid" ? new Date().toISOString() : null;

      queryClient.setQueryData<SGQuotePayment[]>(queryKey, (old) =>
        (old || []).map((p) =>
          p.id === payment.id ? { ...p, status: newStatus, paid_at: newPaidAt } : p
        )
      );

      return { previous, queryKey };
    },
    onError: (_err, _payment, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toast.error("Erro ao atualizar pagamento");
    },
    onSettled: (_data, _err, payment) => {
      queryClient.invalidateQueries({
        queryKey: ["sg-quote-payments", payment.allocation_id],
      });
    },
  });
}
