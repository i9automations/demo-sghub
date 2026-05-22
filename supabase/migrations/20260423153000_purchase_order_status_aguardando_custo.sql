-- Add a new purchase-order status "aguardando_custo".
-- Meaning: goods have physically arrived (Bling already holds the stock) but
-- the nationalization cost has not been entered yet, so the order must NOT
-- count as replenishment (Supply) or as CMV until the cost is locked in by
-- moving to "entregue".
alter table sg_purchase_orders drop constraint if exists sg_purchase_orders_status_check;

alter table sg_purchase_orders
  add constraint sg_purchase_orders_status_check
  check (status in ('pending', 'em_producao', 'em_transito', 'aguardando_custo', 'entregue', 'cancelled'));
