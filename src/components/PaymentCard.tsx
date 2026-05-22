import { useState } from "react";
import { Plus, Clock, CheckCircle } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { SGBadge } from "@/components/sg/SGBadge";
import {
  useQuotePayments,
  useCreatePayment,
  useTogglePaymentPaid,
} from "@/hooks/useQuotePayments";

interface PaymentCardProps {
  allocationId: string;
}

export default function PaymentCard({ allocationId }: PaymentCardProps) {
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");

  const paymentsQuery = useQuotePayments(allocationId);
  const createPayment = useCreatePayment();
  const togglePaid = useTogglePaymentPaid();

  const payments = paymentsQuery.data ?? [];

  function handleAdd() {
    if (!amount || !dueDate) return;
    createPayment.mutate(
      {
        allocation_id: allocationId,
        amount: parseFloat(amount),
        due_date: dueDate,
        notes: notes || null,
      },
      {
        onSuccess: () => {
          setAmount("");
          setDueDate("");
          setNotes("");
        },
      }
    );
  }

  return (
    <div className="space-y-3">
      {/* Payment list */}
      {payments.length === 0 ? (
        <p className="text-sg-text-tertiary text-[13px]">
          Nenhum pagamento registrado para esta alocacao.
        </p>
      ) : (
        <div className="space-y-2">
          {payments.map((payment) => (
            <div
              key={payment.id}
              className="bg-sg-surface-alt rounded-lg p-3 flex items-center justify-between"
            >
              <div>
                <p className="text-[14px] font-semibold text-sg-text-primary">
                  R$ {payment.amount.toFixed(2)}
                </p>
                <p className="text-[13px] text-sg-text-secondary">
                  {format(new Date(payment.due_date + "T00:00:00"), "dd/MM/yyyy")}
                </p>
                {payment.notes && (
                  <p className="text-sg-text-secondary text-[13px]">{payment.notes}</p>
                )}
              </div>
              <button
                onClick={() => togglePaid.mutate(payment)}
                className="flex items-center gap-1.5"
              >
                {payment.status === "pending" ? (
                  <SGBadge
                    variant="warning"
                    label="Pendente"
                  />
                ) : (
                  <SGBadge
                    variant="success"
                    label="Pago"
                  />
                )}
                {payment.status === "pending" ? (
                  <Clock className="h-3.5 w-3.5 text-yellow-300" />
                ) : (
                  <CheckCircle className="h-3.5 w-3.5 text-emerald-300" />
                )}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Inline add form */}
      <div className="flex items-center gap-2 flex-wrap">
        <input
          type="number"
          step="0.01"
          min="0"
          placeholder="0,00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="h-9 bg-sg-surface border border-white/[0.07] rounded-md px-3 text-[14px] text-sg-text-primary w-28"
        />
        <input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="h-9 bg-sg-surface border border-white/[0.07] rounded-md px-3 text-[14px] text-sg-text-primary"
        />
        <input
          type="text"
          placeholder="Observacoes (opcional)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="h-9 bg-sg-surface border border-white/[0.07] rounded-md px-3 text-[14px] text-sg-text-primary flex-1"
        />
        <Button
          variant="ghost"
          size="sm"
          className="text-xs"
          disabled={!amount || !dueDate || createPayment.isPending}
          onClick={handleAdd}
        >
          <Plus className="h-3.5 w-3.5 mr-1" />
          Adicionar Pagamento
        </Button>
      </div>
    </div>
  );
}
