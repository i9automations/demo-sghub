alter table sg_purchase_orders
drop constraint if exists sg_purchase_orders_status_check;

alter table sg_purchase_orders
add column if not exists shipped_at date;

alter table sg_purchase_orders
add column if not exists delivered_at date;

update sg_purchase_orders
set status = 'entregue', delivered_at = current_date
where status = 'confirmed';

alter table sg_purchase_orders
add constraint sg_purchase_orders_status_check
check (status in ('pending', 'em_producao', 'em_transito', 'entregue', 'cancelled'));
