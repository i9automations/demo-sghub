import { NavLink } from "react-router-dom";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/financeiro/cancelamentos", label: "Cancelamentos fiscais" },
  { to: "/financeiro/nfs-recebidas", label: "NFs recebidas" },
] as const;

export default function FinanceiroTabs() {
  return (
    <nav className="fiscal-tabs" aria-label="Financeiro">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end
          className={({ isActive }) => cn("fiscal-tab", isActive && "is-active")}
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
