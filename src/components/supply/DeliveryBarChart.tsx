import { useMemo, useState, useCallback } from "react";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
  Cell,
} from "recharts";
import type { PurchaseOrder } from "@/lib/sg-types";
import { ACTIVE_PURCHASE_ORDER_STATUSES, PURCHASE_ORDER_STATUS_CONFIG } from "@/lib/purchase-order-status";

// ── Types ───────────────────────────────────────────────────────

interface BarData {
  date: string; // YYYY-MM-DD
  label: string; // dd/MM
  fullLabel: string; // dd MMM yyyy
  totalQty: number;
  totalCost: number;
  orders: {
    name: string;
    id: string;
    status: PurchaseOrder["status"];
    items: { sku: string; quantity: number }[];
  }[];
}

// ── Main component ──────────────────────────────────────────────

interface DeliveryBarChartProps {
  orders: PurchaseOrder[];
  onSelectOrder: (orderId: string) => void;
}

export default function DeliveryBarChart({
  orders,
  onSelectOrder,
}: DeliveryBarChartProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const barData = useMemo((): BarData[] => {
    const pendingOrders = orders.filter((o) => ACTIVE_PURCHASE_ORDER_STATUSES.includes(o.status));
    const groupMap = new Map<string, BarData>();

    for (const order of pendingOrders) {
      const key = order.expected_at;
      const existing = groupMap.get(key);
      const orderQty = order.items.reduce((s, i) => s + i.quantity, 0);
      const orderCost = order.items.reduce((s, i) => s + i.total_cost, 0);

      const orderEntry = {
        name: order.name,
        id: order.id,
        status: order.status,
        items: order.items.map((i) => ({ sku: i.sku, quantity: i.quantity })),
      };

      if (existing) {
        existing.totalQty += orderQty;
        existing.totalCost += orderCost;
        existing.orders.push(orderEntry);
      } else {
        groupMap.set(key, {
          date: key,
          label: format(parseISO(key), "dd/MM"),
          fullLabel: format(parseISO(key), "EEEE, dd 'de' MMMM yyyy", { locale: ptBR }),
          totalQty: orderQty,
          totalCost: orderCost,
          orders: [orderEntry],
        });
      }
    }

    return Array.from(groupMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );
  }, [orders]);

  const selectedData = useMemo(
    () => barData.find((d) => d.date === selectedDate) ?? null,
    [barData, selectedDate]
  );

  // Auto-select first date if none selected
  const effectiveSelected = selectedData ?? barData[0] ?? null;

  const handleBarClick = useCallback(
    (data: BarData) => {
      setSelectedDate(data.date);
    },
    []
  );

  if (barData.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-sg-text-tertiary">
        <p className="text-sm">Nenhuma entrega pendente</p>
      </div>
    );
  }

  const totalQty = barData.reduce((s, d) => s + d.totalQty, 0);
  const totalOrders = barData.reduce((s, d) => s + d.orders.length, 0);
  const activeDate = effectiveSelected?.date ?? null;

  return (
    <div className="flex flex-col h-full p-6">
      {/* Header */}
      <div className="mb-4">
        <h3 className="text-lg font-semibold text-sg-text-primary">
          Entregas Pendentes
        </h3>
        <p className="text-xs text-sg-text-tertiary mt-0.5">
          {barData.length} datas · {totalOrders} pedidos · {totalQty.toLocaleString("pt-BR")} un.
          <span className="text-white/20 ml-2">Clique numa barra para ver detalhes</span>
        </p>
      </div>

      {/* Chart — fixed height */}
      <div className="h-[220px] flex-shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={barData}
            margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
            onClick={(state) => {
              if (state?.activePayload?.[0]) {
                handleBarClick(state.activePayload[0].payload);
              }
            }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="rgba(255,255,255,0.05)"
              vertical={false}
            />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: "rgba(255,255,255,0.40)" }}
              axisLine={{ stroke: "rgba(255,255,255,0.08)" }}
              tickLine={false}
            />
            <YAxis
              tick={{ fontSize: 10, fill: "rgba(255,255,255,0.30)" }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) =>
                v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)
              }
              width={45}
            />
            <Bar
              dataKey="totalQty"
              radius={[4, 4, 0, 0]}
              maxBarSize={60}
              cursor="pointer"
            >
              {barData.map((entry) => (
                <Cell
                  key={entry.date}
                  fill={
                    activeDate === entry.date
                      ? "#FBBF24"
                      : "rgba(251,191,36,0.35)"
                  }
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Detail panel — scrollable */}
      {effectiveSelected && (
        <div className="flex-1 min-h-0 mt-4 border-t border-sg-border pt-4 overflow-y-auto">
          {/* Date header */}
          <div className="mb-4">
            <p className="text-sm font-semibold text-sg-text-primary capitalize">
              {effectiveSelected.fullLabel}
            </p>
            <p className="text-[11px] text-sg-text-tertiary mt-0.5">
              {effectiveSelected.totalQty.toLocaleString("pt-BR")} un. · {effectiveSelected.orders.length} pedido{effectiveSelected.orders.length !== 1 ? "s" : ""}
            </p>
          </div>

          {/* Orders with ALL SKUs */}
          <div className="space-y-4">
            {effectiveSelected.orders.map((order) => (
              <div
                key={order.id}
                className="bg-white/[0.03] border border-sg-border rounded-xl p-4 cursor-pointer hover:bg-white/[0.05] transition-colors"
                onClick={() => onSelectOrder(order.id)}
              >
                <p className="text-xs font-semibold text-sg-text-primary mb-2">
                  {order.name}
                  <span className="text-white/30 font-normal ml-2">
                    {order.items.length} SKUs
                  </span>
                </p>
                <span
                  className="inline-flex rounded px-2 py-0.5 text-[10px] font-semibold mb-2"
                  style={{
                    color: PURCHASE_ORDER_STATUS_CONFIG[order.status].color,
                    backgroundColor: PURCHASE_ORDER_STATUS_CONFIG[order.status].bg,
                  }}
                >
                  {PURCHASE_ORDER_STATUS_CONFIG[order.status].label}
                </span>
                <div className="flex flex-wrap gap-1">
                  {order.items
                    .sort((a, b) => b.quantity - a.quantity)
                    .map((item) => (
                      <span
                        key={item.sku}
                        className="inline-flex items-center gap-1 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-white/60"
                      >
                        {item.sku}
                        <span className="text-white/30">
                          {item.quantity.toLocaleString("pt-BR")}
                        </span>
                      </span>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
