import { useMemo, useState } from "react";
import { format, differenceInCalendarDays, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { motion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { formatCurrency } from "@/lib/sg-utils";
import type { PurchaseOrder } from "@/lib/sg-types";
import { PURCHASE_ORDER_STATUS_CONFIG, PURCHASE_ORDER_STATUS_PRIORITY } from "@/lib/purchase-order-status";

// ── Status badge (mirrors InvoiceView) ──────────────────────────

function StatusBadge({ status }: { status: PurchaseOrder["status"] }) {
  const cfg = PURCHASE_ORDER_STATUS_CONFIG[status];
  return (
    <span
      className="inline-flex items-center rounded px-2 py-0.5 text-[10px] font-semibold"
      style={{
        borderLeft: `3px solid ${cfg.color}`,
        backgroundColor: cfg.bg,
        color: cfg.color,
      }}
    >
      {cfg.label}
    </span>
  );
}

// ── Relative label ──────────────────────────────────────────────

function getRelativeLabel(dateStr: string): { text: string; isOverdue: boolean } {
  const diff = differenceInCalendarDays(parseISO(dateStr), new Date());
  if (diff < 0) return { text: `Atrasado ${Math.abs(diff)}d`, isOverdue: true };
  if (diff === 0) return { text: "Hoje", isOverdue: false };
  if (diff === 1) return { text: "Amanhã", isOverdue: false };
  return { text: `em ${diff} dias`, isOverdue: false };
}

// ── SKU chips ───────────────────────────────────────────────────

const MAX_VISIBLE_SKUS = 8;

function SkuChips({ items }: { items: PurchaseOrder["items"] }) {
  const [expanded, setExpanded] = useState(false);
  const sorted = useMemo(
    () => [...items].sort((a, b) => a.sku.localeCompare(b.sku)),
    [items],
  );
  const visible = expanded ? sorted : sorted.slice(0, MAX_VISIBLE_SKUS);
  const remaining = sorted.length - MAX_VISIBLE_SKUS;

  return (
    <div className="flex flex-wrap gap-1 mt-2">
      {visible.map((item) => (
        <span
          key={item.sku}
          className="inline-flex items-center gap-1 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold text-white/70"
        >
          {item.sku}
          <span className="text-white/40">{item.quantity} un.</span>
        </span>
      ))}
      {remaining > 0 && !expanded && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(true);
          }}
          className="inline-flex items-center gap-0.5 rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-white/40 hover:text-white/60 transition-colors"
        >
          +{remaining} SKUs
          <ChevronDown className="h-2.5 w-2.5" />
        </button>
      )}
    </div>
  );
}

// ── Date group ──────────────────────────────────────────────────

interface DateGroup {
  date: string; // YYYY-MM-DD
  orders: PurchaseOrder[];
}

// ── Animation variants ──────────────────────────────────────────

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.04, delayChildren: 0.02 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 6 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.15, ease: [0.25, 0.1, 0.25, 1] },
  },
};

// ── Main component ──────────────────────────────────────────────

interface DeliveryTimelineProps {
  orders: PurchaseOrder[];
  onSelectOrder: (orderId: string) => void;
  selectedOrderId?: string;
}

export default function DeliveryTimeline({
  orders,
  onSelectOrder,
  selectedOrderId,
}: DeliveryTimelineProps) {
  const dateGroups = useMemo((): DateGroup[] => {
    // Group by expected_at
    const groupMap = new Map<string, PurchaseOrder[]>();
    for (const order of orders) {
      const existing = groupMap.get(order.expected_at) ?? [];
      existing.push(order);
      groupMap.set(order.expected_at, existing);
    }

    // Sort date groups chronologically
    return Array.from(groupMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, groupOrders]) => ({
        date,
        orders: groupOrders.sort((a, b) => {
          return (PURCHASE_ORDER_STATUS_PRIORITY[a.status] ?? 99)
            - (PURCHASE_ORDER_STATUS_PRIORITY[b.status] ?? 99)
            || a.name.localeCompare(b.name);
        }),
      }));
  }, [orders]);

  // Totals per date group
  const groupTotals = useMemo(() => {
    const map = new Map<string, { totalCost: number; totalSkus: number; totalQty: number }>();
    for (const group of dateGroups) {
      let totalCost = 0;
      let totalQty = 0;
      const skuSet = new Set<string>();
      for (const order of group.orders) {
        for (const item of order.items) {
          totalCost += item.total_cost;
          totalQty += item.quantity;
          skuSet.add(item.sku);
        }
      }
      map.set(group.date, { totalCost, totalSkus: skuSet.size, totalQty });
    }
    return map;
  }, [dateGroups]);

  if (dateGroups.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full py-16 gap-3 text-sg-text-tertiary">
        <p className="text-sm">Nenhum pedido para exibir</p>
      </div>
    );
  }

  return (
    <motion.div
      className="space-y-1"
      variants={containerVariants}
      initial="hidden"
      animate="visible"
    >
      {dateGroups.map((group) => {
        const { text, isOverdue } = getRelativeLabel(group.date);
        const totals = groupTotals.get(group.date);

        return (
          <motion.div key={group.date} variants={itemVariants}>
            {/* Date header */}
            <div
              className={`sticky top-0 z-10 flex items-center gap-2 px-1 py-2 ${
                isOverdue ? "text-sg-danger" : "text-sg-text-secondary"
              }`}
            >
              <div
                className={`h-px flex-1 ${isOverdue ? "bg-sg-danger/30" : "bg-sg-border"}`}
              />
              <span className="text-[11px] font-semibold whitespace-nowrap">
                {format(parseISO(group.date), "dd MMM yyyy", { locale: ptBR })}
                <span className="ml-1.5 font-normal opacity-70">{text}</span>
              </span>
              {totals && (
                <span className="text-[10px] font-normal opacity-50 whitespace-nowrap">
                  {totals.totalSkus} SKUs · {totals.totalQty.toLocaleString("pt-BR")} un.
                </span>
              )}
              <div
                className={`h-px flex-1 ${isOverdue ? "bg-sg-danger/30" : "bg-sg-border"}`}
              />
            </div>

            {/* Order cards */}
            <div className="space-y-2 pb-1">
              {group.orders.map((order) => {
                const totalCost = order.items.reduce((s, i) => s + i.total_cost, 0);
                const isSelected = selectedOrderId === order.id;
                return (
                  <button
                    key={order.id}
                    onClick={() => onSelectOrder(order.id)}
                    className={`w-full text-left rounded-xl border p-3 transition-colors hover:bg-white/[0.04] ${
                      isSelected
                        ? "bg-white/[0.06] border-white/20"
                        : "bg-sg-surface-alt border-sg-border"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold truncate text-sg-text-primary">
                          {order.name}
                        </p>
                        <p className="text-[11px] mt-0.5 text-sg-text-secondary">
                          {order.items.length} item{order.items.length !== 1 ? "s" : ""}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                        <StatusBadge status={order.status} />
                        <p className="text-xs font-semibold tabular-nums text-sg-text-primary">
                          {formatCurrency(totalCost)}
                        </p>
                      </div>
                    </div>
                    <SkuChips items={order.items} />
                  </button>
                );
              })}
            </div>
          </motion.div>
        );
      })}
    </motion.div>
  );
}
