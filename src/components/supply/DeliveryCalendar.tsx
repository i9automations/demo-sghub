import { useMemo, useState } from "react";
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  getDay,
  addMonths,
  subMonths,
  isSameMonth,
  isSameDay,
  isToday,
  parseISO,
  differenceInCalendarDays,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatCurrency } from "@/lib/sg-utils";
import type { PurchaseOrder } from "@/lib/sg-types";
import { ACTIVE_PURCHASE_ORDER_STATUSES, PURCHASE_ORDER_STATUS_CONFIG } from "@/lib/purchase-order-status";

// ── Status colors ───────────────────────────────────────────────

// ── Day data ────────────────────────────────────────────────────

interface DayData {
  orders: PurchaseOrder[];
  totalQty: number;
  totalCost: number;
  skuCount: number;
  hasPending: boolean;
  hasActive: boolean;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

// ── Main component ──────────────────────────────────────────────

interface DeliveryCalendarProps {
  orders: PurchaseOrder[];
  onSelectOrder: (orderId: string) => void;
}

export default function DeliveryCalendar({
  orders,
  onSelectOrder,
}: DeliveryCalendarProps) {
  const [currentMonth, setCurrentMonth] = useState(() => startOfMonth(new Date()));

  // Build day -> data map
  const dayMap = useMemo(() => {
    const map = new Map<string, DayData>();
    const activeOrders = orders.filter((o) => ACTIVE_PURCHASE_ORDER_STATUSES.includes(o.status));

    for (const order of activeOrders) {
      const key = order.expected_at; // YYYY-MM-DD
      const existing = map.get(key);
      const orderQty = order.items.reduce((s, i) => s + i.quantity, 0);
      const orderCost = order.items.reduce((s, i) => s + i.total_cost, 0);
      const orderSkus = new Set(order.items.map((i) => i.sku));

      if (existing) {
        existing.orders.push(order);
        existing.totalQty += orderQty;
        existing.totalCost += orderCost;
        // Merge SKU count
        const allSkus = new Set<string>();
        for (const o of existing.orders) {
          for (const item of o.items) allSkus.add(item.sku);
        }
        existing.skuCount = allSkus.size;
        existing.hasPending = existing.hasPending || order.status === "pending";
        existing.hasActive = existing.hasActive || order.status !== "pending";
      } else {
        map.set(key, {
          orders: [order],
          totalQty: orderQty,
          totalCost: orderCost,
          skuCount: orderSkus.size,
          hasPending: order.status === "pending",
          hasActive: order.status !== "pending",
        });
      }
    }
    return map;
  }, [orders]);

  // Calendar grid
  const calendarDays = useMemo(() => {
    const monthStart = startOfMonth(currentMonth);
    const monthEnd = endOfMonth(currentMonth);
    const days = eachDayOfInterval({ start: monthStart, end: monthEnd });

    // Pad start with empty cells for alignment
    const startDayOfWeek = getDay(monthStart); // 0=Sun
    const paddedDays: (Date | null)[] = [
      ...Array(startDayOfWeek).fill(null),
      ...days,
    ];

    return paddedDays;
  }, [currentMonth]);

  // Stats for month
  const monthStats = useMemo(() => {
    let deliveryDays = 0;
    let totalOrders = 0;
    let totalQty = 0;

    for (const [dateStr, data] of dayMap) {
      const d = parseISO(dateStr);
      if (isSameMonth(d, currentMonth)) {
        deliveryDays++;
        totalOrders += data.orders.length;
        totalQty += data.totalQty;
      }
    }
    return { deliveryDays, totalOrders, totalQty };
  }, [dayMap, currentMonth]);

  return (
    <div className="flex flex-col h-full p-6">
      {/* Month header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h3 className="text-lg font-semibold text-sg-text-primary capitalize">
            {format(currentMonth, "MMMM yyyy", { locale: ptBR })}
          </h3>
          <p className="text-xs text-sg-text-tertiary mt-0.5">
            {monthStats.deliveryDays} dias com entrega · {monthStats.totalOrders} pedidos · {monthStats.totalQty.toLocaleString("pt-BR")} un.
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setCurrentMonth((m) => subMonths(m, 1))}
            className="p-1.5 rounded-lg text-sg-text-tertiary hover:text-sg-text-primary hover:bg-white/5 transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={() => setCurrentMonth(startOfMonth(new Date()))}
            className="px-2.5 py-1 rounded-lg text-xs font-medium text-sg-text-secondary hover:text-sg-text-primary hover:bg-white/5 transition-colors"
          >
            Hoje
          </button>
          <button
            onClick={() => setCurrentMonth((m) => addMonths(m, 1))}
            className="p-1.5 rounded-lg text-sg-text-tertiary hover:text-sg-text-primary hover:bg-white/5 transition-colors"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 mb-1">
        {WEEKDAYS.map((day) => (
          <div
            key={day}
            className="text-center text-[10px] font-semibold uppercase tracking-wider text-white/30 py-2"
          >
            {day}
          </div>
        ))}
      </div>

      {/* Calendar grid */}
      <div className="grid grid-cols-7 flex-1 gap-px bg-white/[0.03] rounded-xl overflow-hidden border border-sg-border">
        {calendarDays.map((day, idx) => {
          if (!day) {
            return <div key={`empty-${idx}`} className="bg-sg-surface min-h-[80px]" />;
          }

          const dateStr = format(day, "yyyy-MM-dd");
          const data = dayMap.get(dateStr);
          const today = isToday(day);
          const inMonth = isSameMonth(day, currentMonth);
          const isPast = differenceInCalendarDays(day, new Date()) < 0;

          const cellContent = (
            <div
              className={`relative min-h-[80px] p-1.5 transition-colors ${
                inMonth ? "bg-sg-surface" : "bg-sg-surface-alt"
              } ${data ? "cursor-pointer hover:bg-white/[0.06]" : ""}`}
            >
              {/* Day number */}
              <div className="flex items-center justify-between mb-1">
                <span
                  className={`text-xs font-medium w-6 h-6 flex items-center justify-center rounded-full ${
                    today
                      ? "bg-sg-warning text-black font-bold"
                      : isPast && data
                        ? "text-sg-danger"
                        : inMonth
                          ? "text-sg-text-secondary"
                          : "text-white/20"
                  }`}
                >
                  {format(day, "d")}
                </span>
                {data && (
                  <span className="text-[9px] font-medium text-white/30">
                    {data.orders.length} ped.
                  </span>
                )}
              </div>

              {/* Delivery indicators */}
              {data && (
                <div className="space-y-0.5">
                  {data.orders.slice(0, 3).map((order) => (
                    <div
                      key={order.id}
                      className="flex items-center gap-1 rounded px-1 py-0.5"
                      style={{
                        backgroundColor: PURCHASE_ORDER_STATUS_CONFIG[order.status].bg,
                        borderLeft: `2px solid ${PURCHASE_ORDER_STATUS_CONFIG[order.status].color}`,
                      }}
                    >
                      <span className="text-[9px] font-medium text-sg-text-primary truncate">
                        {order.name}
                      </span>
                    </div>
                  ))}
                  {data.orders.length > 3 && (
                    <span className="text-[9px] text-white/30 px-1">
                      +{data.orders.length - 3} pedidos
                    </span>
                  )}
                </div>
              )}
            </div>
          );

          if (!data) {
            return <div key={dateStr}>{cellContent}</div>;
          }

          return (
            <Popover key={dateStr}>
              <PopoverTrigger asChild>
                {cellContent}
              </PopoverTrigger>
              <PopoverContent
                side="right"
                align="start"
                className="w-80 p-0 border bg-sg-surface border-sg-border"
              >
                {/* Date header */}
                <div className="px-4 py-3 border-b border-sg-border">
                  <p className="text-sm font-semibold text-sg-text-primary capitalize">
                    {format(day, "EEEE, dd 'de' MMMM", { locale: ptBR })}
                  </p>
                  <p className="text-[11px] text-sg-text-tertiary mt-0.5">
                    {data.orders.length} pedido{data.orders.length !== 1 ? "s" : ""}
                    {" · "}{data.skuCount} SKUs
                    {" · "}{data.totalQty.toLocaleString("pt-BR")} un.
                    {" · "}{formatCurrency(data.totalCost)}
                  </p>
                </div>

                {/* Orders with SKUs */}
                <div className="max-h-[400px] overflow-y-auto">
                  {data.orders.map((order) => {
                    const orderCost = order.items.reduce((s, i) => s + i.total_cost, 0);
                    return (
                      <div
                        key={order.id}
                        className="px-4 py-3 border-b border-sg-border last:border-0 hover:bg-white/[0.03] cursor-pointer transition-colors"
                        onClick={() => onSelectOrder(order.id)}
                      >
                        {/* Order header */}
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-sg-text-primary">
                            {order.name}
                          </span>
                          <div className="flex items-center gap-2">
                            {(() => {
                              const statusCfg = PURCHASE_ORDER_STATUS_CONFIG[order.status];
                              return (
                            <span
                              className="text-[10px] font-semibold rounded px-1.5 py-0.5"
                              style={{
                                borderLeft: `3px solid ${statusCfg.color}`,
                                backgroundColor: statusCfg.bg,
                                color: statusCfg.color,
                              }}
                            >
                              {statusCfg.label}
                            </span>
                              );
                            })()}
                            <span className="text-[11px] font-semibold text-sg-text-primary tabular-nums">
                              {formatCurrency(orderCost)}
                            </span>
                          </div>
                        </div>

                        {/* SKU list */}
                        <div className="flex flex-wrap gap-1">
                          {order.items
                            .sort((a, b) => a.sku.localeCompare(b.sku))
                            .slice(0, 12)
                            .map((item) => (
                              <span
                                key={item.sku}
                                className="inline-flex items-center gap-1 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold text-white/70"
                              >
                                {item.sku}
                                <span className="text-white/40">{item.quantity.toLocaleString("pt-BR")}</span>
                              </span>
                            ))}
                          {order.items.length > 12 && (
                            <span className="text-[10px] text-white/30 px-1 py-0.5">
                              +{order.items.length - 12} SKUs
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </PopoverContent>
            </Popover>
          );
        })}
      </div>
    </div>
  );
}
