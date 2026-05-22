import { Monitor } from "lucide-react";
import { Link } from "react-router-dom";

interface MobileBlockerProps {
  /** PT-BR name of the blocked screen — e.g. "Planejamento de Demanda". */
  label: string;
}

export default function MobileBlocker({ label }: MobileBlockerProps) {
  return (
    <div className="flex-1 flex items-center justify-center px-6 py-10">
      <div className="w-full max-w-sm rounded-2xl border bg-sg-surface border-sg-border p-6 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-sg-surface-alt border border-sg-border-subtle">
          <Monitor aria-hidden="true" className="h-7 w-7 text-sg-text-secondary" />
        </div>
        <h2 className="text-base font-semibold text-sg-text-primary">
          {label} so abre no desktop
        </h2>
        <p className="mt-2 text-sm text-sg-text-secondary">
          Esta tela usa tabelas densas pensadas pra telas maiores. Abra num
          computador pra ver tudo sem cortar.
        </p>
        <Link
          to="/"
          className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-md border border-sg-border bg-sg-surface-alt px-4 py-2 text-sm font-medium text-sg-text-primary transition-colors hover:bg-sg-hover-bg"
        >
          Voltar para o Dashboard
        </Link>
      </div>
    </div>
  );
}
