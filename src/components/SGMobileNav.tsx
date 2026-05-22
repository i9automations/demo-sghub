import { NavLink } from "react-router-dom";
import { LayoutDashboard, Store } from "lucide-react";
import { cn } from "@/lib/utils";

export default function SGMobileNav() {
  return (
    <nav
      className="lg:hidden fixed bottom-0 inset-x-0 z-50 flex items-center justify-around border-t bg-sg-surface border-sg-border-subtle"
    >
      <MobileItem to="/" icon={<LayoutDashboard className="w-5 h-5" />} label="Home" end />
      <MobileItem to="/canais" icon={<Store className="w-5 h-5" />} label="Canais" />
    </nav>
  );
}

function MobileItem({
  to,
  icon,
  label,
  end,
}: {
  to:     string;
  icon:   React.ReactNode;
  label:  string;
  end?:   boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn("flex min-w-0 flex-1 flex-col items-center gap-1 py-3 px-2 text-[11px] transition-colors duration-150", isActive ? "text-sg-info" : "text-sg-text-tertiary")
      }
    >
      {icon}
      <span className="max-w-full truncate">{label}</span>
    </NavLink>
  );
}
