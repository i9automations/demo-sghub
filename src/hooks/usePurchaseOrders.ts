import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabaseSG } from "@/lib/supabase";
import type { PurchaseOrder, PurchaseOrderItem } from "@/lib/sg-types";
import { PURCHASE_ORDER_STATUS_PRIORITY } from "@/lib/purchase-order-status";

const TODAY = () => new Date().toISOString().slice(0, 10);

/**
 * Fetches all purchase orders with their items joined client-side.
 * Sorted: pending first, then active phases, then delivered, then cancelled.
 * Within each group: ascending by expected_at.
 */
export function usePurchaseOrders(enabled: boolean = true) {
  return useQuery<PurchaseOrder[]>({
    queryKey: ["sg-purchase-orders"],
    queryFn: async () => {
      // PostgREST embedding: the 1000-row default limit applies only to
      // the top-level resource (orders), NOT to embedded items.
      // This scales to any number of items per order without pagination.
      const { data, error } = await supabaseSG
        .from("sg_purchase_orders")
        .select(
          "id, name, expected_at, shipped_at, delivered_at, notes, status, created_at, updated_at, " +
          "items:sg_purchase_order_items(id, order_id, sku, quantity, total_cost, created_at)"
        )
        .limit(10000);

      if (error) throw error;

      const orders: PurchaseOrder[] = (data || []).map((o: any) => ({
        id: o.id,
        name: o.name,
        expected_at: o.expected_at,
        shipped_at: o.shipped_at ?? null,
        delivered_at: o.delivered_at ?? null,
        notes: o.notes ?? null,
        status: o.status,
        created_at: o.created_at,
        updated_at: o.updated_at,
        items: (o.items || []).map((i: any) => ({
          id: i.id,
          order_id: i.order_id,
          sku: i.sku,
          quantity: Number(i.quantity),
          total_cost: Number(i.total_cost),
          created_at: i.created_at,
        })),
      }));

      // Sort: pending > em_producao > em_transito > entregue > cancelled, then by expected_at asc
      orders.sort((a, b) => {
        const pa = PURCHASE_ORDER_STATUS_PRIORITY[a.status] ?? 99;
        const pb = PURCHASE_ORDER_STATUS_PRIORITY[b.status] ?? 99;
        if (pa !== pb) return pa - pb;
        return a.expected_at.localeCompare(b.expected_at);
      });

      return orders;
    },
    enabled,
    staleTime: 60 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
  });
}

interface CreatePurchaseOrderPayload {
  name: string;
  expected_at: string;
  notes: string | null;
  items: { sku: string; quantity: number; total_cost: number }[];
}

/**
 * Creates a new purchase order with line items.
 * Inserts header first, then items using the returned order ID.
 */
export function useCreatePurchaseOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreatePurchaseOrderPayload) => {
      const now = new Date().toISOString();

      const { data: order, error: orderError } = await supabaseSG
        .from("sg_purchase_orders")
        .insert({
          name: payload.name,
          expected_at: payload.expected_at,
          notes: payload.notes,
          status: "pending",
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();

      if (orderError) throw orderError;

      if (payload.items.length > 0) {
        const { error: itemsError } = await supabaseSG
          .from("sg_purchase_order_items")
          .insert(
            payload.items.map((item) => ({
              order_id: order.id,
              sku: item.sku,
              quantity: item.quantity,
              total_cost: item.total_cost,
              created_at: now,
            }))
          );

        if (itemsError) throw itemsError;
      }

      return order;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] Create error:", err);
      toast.error("Erro ao criar pedido");
    },
  });
}

interface UpdatePurchaseOrderPayload {
  orderId: string;
  name: string;
  expected_at: string;
  notes: string | null;
  items: { sku: string; quantity: number; total_cost: number }[];
}

/**
 * Updates a pending purchase order header and replaces all items
 * using delete-then-insert pattern.
 */
export function useUpdatePurchaseOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: UpdatePurchaseOrderPayload) => {
      const now = new Date().toISOString();

      const { error: headerError } = await supabaseSG
        .from("sg_purchase_orders")
        .update({
          name: payload.name,
          expected_at: payload.expected_at,
          notes: payload.notes,
          updated_at: now,
        })
        .eq("id", payload.orderId);

      if (headerError) throw headerError;

      // Delete existing items
      const { error: deleteError } = await supabaseSG
        .from("sg_purchase_order_items")
        .delete()
        .eq("order_id", payload.orderId);

      if (deleteError) throw deleteError;

      // Insert fresh items
      if (payload.items.length > 0) {
        const { error: insertError } = await supabaseSG
          .from("sg_purchase_order_items")
          .insert(
            payload.items.map((item) => ({
              order_id: payload.orderId,
              sku: item.sku,
              quantity: item.quantity,
              total_cost: item.total_cost,
              created_at: now,
            }))
          );

        if (insertError) throw insertError;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] Update error:", err);
      toast.error("Erro ao atualizar pedido");
    },
  });
}

/**
 * Moves a pending purchase order into production.
 * Invalidates purchase orders and SKU cost caches on success.
 */
export function useStartProduction() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await supabaseSG
        .from("sg_purchase_orders")
        .update({ status: "em_producao", updated_at: new Date().toISOString() })
        .eq("id", orderId);

      if (error) throw error;
    },
    onSuccess: () => {
      // useSkuCost is a useMemo derived from orders — invalidating orders is enough
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] StartProduction error:", err);
      toast.error("Erro ao iniciar produção");
    },
  });
}

/**
 * Marks a production order as in transit.
 */
export function useMarkInTransit() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await supabaseSG
        .from("sg_purchase_orders")
        .update({
          status: "em_transito",
          shipped_at: TODAY(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] MarkInTransit error:", err);
      toast.error("Erro ao marcar pedido em trânsito");
    },
  });
}

/**
 * Moves an in-transit order to "aguardando_custo": goods have arrived
 * (Bling already holds the stock) but the nationalization cost hasn't
 * been entered yet. Sets delivered_at since the goods physically arrived.
 *
 * Side-effects:
 *   - Supply stops counting the order as incoming replenishment.
 *   - CMV still ignores the order until the user moves it to "entregue".
 */
export function useMarkAwaitingCost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await supabaseSG
        .from("sg_purchase_orders")
        .update({
          status: "aguardando_custo",
          delivered_at: TODAY(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] MarkAwaitingCost error:", err);
      toast.error("Erro ao registrar chegada da mercadoria");
    },
  });
}

/**
 * Finalizes an order as delivered, locking in the nationalization cost so
 * it starts contributing to CMV. Works from both `em_transito` (legacy
 * direct jump) and `aguardando_custo` (preferred new flow). Preserves the
 * original `delivered_at` when already set.
 */
export function useMarkDelivered() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: string) => {
      // Read current delivered_at so we don't clobber an arrival date that
      // was already recorded during the aguardando_custo transition.
      const { data: current, error: readError } = await supabaseSG
        .from("sg_purchase_orders")
        .select("delivered_at")
        .eq("id", orderId)
        .single();
      if (readError) throw readError;

      const { error } = await supabaseSG
        .from("sg_purchase_orders")
        .update({
          status: "entregue",
          delivered_at: current?.delivered_at ?? TODAY(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] MarkDelivered error:", err);
      toast.error("Erro ao marcar pedido como entregue");
    },
  });
}

/**
 * Cancels a pending or production purchase order.
 */
export function useCancelPurchaseOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await supabaseSG
        .from("sg_purchase_orders")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("id", orderId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] Cancel error:", err);
      toast.error("Erro ao cancelar pedido");
    },
  });
}

/**
 * Permanently deletes a cancelled purchase order and its items.
 */
export function useDeletePurchaseOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: string) => {
      const { error: itemsErr } = await supabaseSG
        .from("sg_purchase_order_items")
        .delete()
        .eq("order_id", orderId);
      if (itemsErr) throw itemsErr;

      const { error } = await supabaseSG
        .from("sg_purchase_orders")
        .delete()
        .eq("id", orderId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] Delete error:", err);
      toast.error("Erro ao excluir pedido");
    },
  });
}

interface DuplicatePurchaseOrderPayload {
  sourceOrder: PurchaseOrder;
  newName: string;
  newExpectedAt: string;
}

/**
 * Duplicates any order into a new pending order
 * with the same items (SKUs, quantities, costs).
 */
export function useDuplicatePurchaseOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: DuplicatePurchaseOrderPayload) => {
      const now = new Date().toISOString();

      const { data: order, error: orderError } = await supabaseSG
        .from("sg_purchase_orders")
        .insert({
          name: payload.newName,
          expected_at: payload.newExpectedAt,
          shipped_at: null,
          delivered_at: null,
          notes: payload.sourceOrder.notes,
          status: "pending",
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();

      if (orderError) throw orderError;

      if (payload.sourceOrder.items.length > 0) {
        const { error: itemsError } = await supabaseSG
          .from("sg_purchase_order_items")
          .insert(
            payload.sourceOrder.items.map((item) => ({
              order_id: order.id,
              sku: item.sku,
              quantity: item.quantity,
              total_cost: item.total_cost,
              created_at: now,
            }))
          );

        if (itemsError) throw itemsError;
      }

      return order;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
      toast.success("Pedido duplicado");
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] Duplicate error:", err);
      toast.error("Erro ao duplicar pedido");
    },
  });
}

/**
 * Splits an em_producao order into two and marks both as em_transito.
 * Supports partial quantities: splitMap is SKU → qty going to the new order.
 * If splitQty equals the item's full quantity, the item moves entirely.
 * If splitQty is less, the original item's qty/cost is reduced and a new item
 * is created in the new order with the split qty/cost.
 * Both orders get shipped_at = today.
 */
export function useSplitAndTransit() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: {
      order: PurchaseOrder;
      /** SKU → quantity going to the NEW (split-off) order */
      splitMap: Map<string, number>;
    }) => {
      const { order, splitMap } = payload;
      const now = new Date().toISOString();
      const today = TODAY();

      // Build new-order items and determine what changes in the original
      const newItems: { sku: string; quantity: number; total_cost: number }[] = [];
      const deleteFromOriginal: string[] = [];     // SKUs fully moved
      const updateInOriginal: { id: string; quantity: number; total_cost: number }[] = [];

      for (const item of order.items) {
        const splitQty = splitMap.get(item.sku);
        if (!splitQty || splitQty <= 0) continue;

        const unitCost = item.quantity > 0 ? item.total_cost / item.quantity : 0;

        if (splitQty >= item.quantity) {
          // Full move
          deleteFromOriginal.push(item.sku);
          newItems.push({ sku: item.sku, quantity: item.quantity, total_cost: item.total_cost });
        } else {
          // Partial move
          const remainQty = item.quantity - splitQty;
          updateInOriginal.push({
            id: item.id,
            quantity: remainQty,
            total_cost: Math.round(unitCost * remainQty * 100) / 100,
          });
          newItems.push({
            sku: item.sku,
            quantity: splitQty,
            total_cost: Math.round(unitCost * splitQty * 100) / 100,
          });
        }
      }

      if (newItems.length === 0) {
        throw new Error("Selecione pelo menos 1 item para dividir");
      }

      // Check original keeps at least 1 item with qty > 0
      const originalKeeps = order.items.some(
        (i) => !deleteFromOriginal.includes(i.sku) && !updateInOriginal.some((u) => u.id === i.id && u.quantity <= 0)
      );
      if (!originalKeeps) {
        throw new Error("O pedido original deve manter pelo menos 1 item");
      }

      // 1. Mark original as em_transito
      const { error: statusErr } = await supabaseSG
        .from("sg_purchase_orders")
        .update({ status: "em_transito", shipped_at: today, updated_at: now })
        .eq("id", order.id);
      if (statusErr) throw statusErr;

      // 2. Delete fully-moved items from original
      if (deleteFromOriginal.length > 0) {
        const { error: delErr } = await supabaseSG
          .from("sg_purchase_order_items")
          .delete()
          .eq("order_id", order.id)
          .in("sku", deleteFromOriginal);
        if (delErr) throw delErr;
      }

      // 3. Update partially-moved items in original (reduce qty & cost)
      for (const upd of updateInOriginal) {
        const { error: updErr } = await supabaseSG
          .from("sg_purchase_order_items")
          .update({ quantity: upd.quantity, total_cost: upd.total_cost })
          .eq("id", upd.id);
        if (updErr) throw updErr;
      }

      // 4. Create new order with split items
      const { data: newOrder, error: newErr } = await supabaseSG
        .from("sg_purchase_orders")
        .insert({
          name: `${order.name} (parte 2)`,
          expected_at: order.expected_at,
          notes: order.notes,
          status: "em_transito",
          shipped_at: today,
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();
      if (newErr) throw newErr;

      const { error: itemsErr } = await supabaseSG
        .from("sg_purchase_order_items")
        .insert(
          newItems.map((item) => ({
            order_id: newOrder.id,
            sku: item.sku,
            quantity: item.quantity,
            total_cost: item.total_cost,
            created_at: now,
          }))
        );
      if (itemsErr) throw itemsErr;

      return newOrder;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-purchase-orders"] });
    },
    onError: (err: Error) => {
      console.error("[PurchaseOrders] SplitAndTransit error:", err);
      toast.error("Erro ao dividir pedido");
    },
  });
}

/** @deprecated Use useStartProduction instead. */
export const useConfirmPurchaseOrder = useStartProduction;
