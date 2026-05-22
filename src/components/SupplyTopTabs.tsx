export type SupplyView =
  | "stock"
  | "recomendacao"
  | "demanda"
  | "linking"
  | "invoice"
  | "quoteflow";

interface SupplyTopTabsProps {
  active: SupplyView;
  onChange: (v: SupplyView) => void;
}

const TABS: { key: SupplyView; label: string }[] = [
  { key: "stock",        label: "Estoque Unificado" },
  { key: "recomendacao", label: "Recomendacao de Pedidos" },
  { key: "demanda",      label: "Demanda" },
  { key: "linking",      label: "Vinculo SKUs" },
  { key: "invoice",      label: "Pedidos" },
  { key: "quoteflow",    label: "Cotacoes" },
];

export default function SupplyTopTabs({ active, onChange }: SupplyTopTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Supply sub-views"
      className="flex gap-1 px-4 lg:px-6 pt-4 pb-2 overflow-x-auto shrink-0 border-b border-sg-border-subtle"
      style={{ background: "#0c0c0c" }}
    >
      {TABS.map(({ key, label }) => {
        const isActive = active === key;
        return (
          <button
            key={key}
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(key)}
            className={`shrink-0 px-3 sm:px-4 py-2 rounded-md text-sg-xs font-medium whitespace-nowrap transition-all border ${
              isActive
                ? "bg-[#C8A960]/15 text-[#C8A960] border-[#C8A960]/60"
                : "bg-transparent text-sg-text-tertiary border-transparent hover:text-sg-text-secondary hover:bg-white/5"
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
