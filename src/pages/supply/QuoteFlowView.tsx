import { useState } from "react";
import SupplierPanel from "@/components/SupplierPanel";
import ProcessPanel from "@/components/ProcessPanel";
import QuotationMatrixView from "@/pages/supply/QuotationMatrixView";
import ConfirmationPanel from "@/components/ConfirmationPanel";

type QuoteTab = "suppliers" | "processes" | "matrix" | "confirmation";

/**
 * QuoteFlowView — shell for the supplier quoting workflow.
 *
 * Three sub-tabs:
 *   - Fornecedores: supplier management
 *   - Processos: quote process management
 *   - Matriz: quotation matrix with per-supplier pricing
 */
export default function QuoteFlowView() {
  const [activeTab, setActiveTab] = useState<QuoteTab>("suppliers");
  const [selectedProcessId, setSelectedProcessId] = useState<string | null>(null);

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Sub-navigation tab bar */}
      <div className="flex border-b border-sg-border px-6 shrink-0">
        <button
          onClick={() => setActiveTab("suppliers")}
          className={`px-4 py-3 text-xs font-semibold transition-colors ${
            activeTab === "suppliers"
              ? "text-sg-text-primary border-b-2 border-sg-text-primary"
              : "text-sg-text-tertiary hover:text-sg-text-secondary"
          }`}
        >
          Fornecedores
        </button>
        <button
          onClick={() => setActiveTab("processes")}
          className={`px-4 py-3 text-xs font-semibold transition-colors ${
            activeTab === "processes"
              ? "text-sg-text-primary border-b-2 border-sg-text-primary"
              : "text-sg-text-tertiary hover:text-sg-text-secondary"
          }`}
        >
          Processos
        </button>
        <button
          onClick={() => setActiveTab("matrix")}
          className={`px-4 py-3 text-xs font-semibold transition-colors ${
            activeTab === "matrix"
              ? "text-sg-text-primary border-b-2 border-sg-text-primary"
              : "text-sg-text-tertiary hover:text-sg-text-secondary"
          }`}
        >
          Matriz
        </button>
        <button
          onClick={() => setActiveTab("confirmation")}
          className={`px-4 py-3 text-xs font-semibold transition-colors ${
            activeTab === "confirmation"
              ? "text-sg-text-primary border-b-2 border-sg-text-primary"
              : "text-sg-text-tertiary hover:text-sg-text-secondary"
          }`}
        >
          Confirmacao
        </button>
      </div>

      {/* Tab content */}
      {activeTab === "suppliers" && <SupplierPanel />}
      {activeTab === "processes" && <ProcessPanel />}
      {activeTab === "matrix" && (
        <QuotationMatrixView
          processId={selectedProcessId}
          onSelectProcess={setSelectedProcessId}
        />
      )}
      {activeTab === "confirmation" && <ConfirmationPanel />}
    </div>
  );
}
