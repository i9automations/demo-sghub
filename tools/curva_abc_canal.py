"""
Gera planilha SG: Curva ABC + Receita + CMV% por canal, últimos 60 dias.
Foca em SKUs com divergência (A em um canal, B/C em outro).

Roda na VPS com service_role. Output: /tmp/sg-curva-abc-canais.xlsx
"""
import json
import os
import sys
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone

URL = os.environ["SUPABASE_URL"]
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
HDRS = {"apikey": KEY, "Authorization": "Bearer " + KEY}

DAYS = 60
TODAY = datetime.now().date()
START = TODAY - timedelta(days=DAYS)
START_ISO_BRT = f"{START.isoformat()}T00:00:00-03:00"
END_ISO_BRT = f"{TODAY.isoformat()}T23:59:59-03:00"


def get_all(path):
    out = []
    fr = 0
    while True:
        req = urllib.request.Request(URL + "/rest/v1/" + path, headers={**HDRS, "Range": f"{fr}-{fr+999}"})
        rows = json.load(urllib.request.urlopen(req, timeout=120))
        if not isinstance(rows, list):
            print("ERR", rows, file=sys.stderr)
            break
        out.extend(rows)
        if len(rows) < 1000:
            break
        fr += 1000
    return out


def in_clause(values):
    return "(" + ",".join('"' + str(v).replace('"', '\\"') + '"' for v in values) + ")"


# 1) Hierarchy: child_sku → parent_sku. Only count SKUs that resolve to a
# "real" parent — one with at least one child variant linked. Self-only rows
# (parent == child, no real children) are treated as standalone and dropped
# so Site shows only grouped product families.
print(f"[{datetime.now():%H:%M:%S}] hierarchy...", flush=True)
h_rows = get_all("sg_sku_hierarchy?select=parent_sku,parent_name,child_sku")
child_to_parent = {r["child_sku"]: r["parent_sku"] for r in h_rows if r.get("child_sku") and r.get("parent_sku")}
parent_name = {r["parent_sku"]: r.get("parent_name") for r in h_rows if r.get("parent_sku")}

# A "real" parent has at least one child where child_sku != parent_sku.
real_children_count = defaultdict(int)
for r in h_rows:
    p, c = r.get("parent_sku"), r.get("child_sku")
    if p and c and c != p:
        real_children_count[p] += 1
real_parents = {p for p, n in real_children_count.items() if n >= 1}


def to_parent(sku):
    if not sku:
        return None
    p = child_to_parent.get(sku)
    if p in real_parents:
        return p
    if sku in real_parents:
        return sku
    return None


# 2) Cost per SKU — only POs with status='entregue' (matches CMV definition
# in src/lib/purchase-order-status.ts → COSTED_PURCHASE_ORDER_STATUSES).
# Aggregate parent + ALL its children variants into one weighted average so
# child variants without their own PO history still inherit the family cost.
print(f"[{datetime.now():%H:%M:%S}] purchase orders (entregue)...", flush=True)
po_orders = get_all("sg_purchase_orders?select=id,status&status=eq.entregue")
delivered_ids = {o["id"] for o in po_orders}
print(f"  POs entregues: {len(delivered_ids)}", flush=True)

print(f"[{datetime.now():%H:%M:%S}] purchase order items...", flush=True)
po_items = get_all("sg_purchase_order_items?select=order_id,sku,quantity,total_cost")
po_items = [r for r in po_items if r.get("order_id") in delivered_ids]
print(f"  Items em POs entregues: {len(po_items)}", flush=True)

# By raw SKU (variant-level)
po_qty_raw = defaultdict(float)
po_cost_raw = defaultdict(float)
for r in po_items:
    sku = r.get("sku")
    if not sku:
        continue
    po_qty_raw[sku] += float(r.get("quantity") or 0)
    po_cost_raw[sku] += float(r.get("total_cost") or 0)

# Roll up to parent: include the parent's own purchases + every linked child.
po_qty_parent = defaultdict(float)
po_cost_parent = defaultdict(float)
for sku, q in po_qty_raw.items():
    parent = child_to_parent.get(sku, sku)
    po_qty_parent[parent] += q
    po_cost_parent[parent] += po_cost_raw[sku]

cost_per_parent = {
    p: (po_cost_parent[p] / po_qty_parent[p]) if po_qty_parent[p] else 0
    for p in po_qty_parent
}


def avg_cost(parent_sku):
    return cost_per_parent.get(parent_sku, 0)


# 3) Sales per channel — aggregated to parent SKU
def fetch_ml():
    print(f"[{datetime.now():%H:%M:%S}] ML orders...", flush=True)
    orders = get_all(
        f"mercadolivre_orders?select=id,status&status=eq.paid"
        f"&date_created=gte.{START_ISO_BRT}&date_created=lte.{END_ISO_BRT}"
    )
    ids = [o["id"] for o in orders]
    items = []
    for i in range(0, len(ids), 200):
        batch = ids[i : i + 200]
        items.extend(
            get_all(
                "mercadolivre_order_items?select=order_id,sku,quantity,total_price,unit_price"
                f"&order_id=in.{in_clause(batch)}"
            )
        )
    return items, "sku", "total_price", "quantity"


def fetch_ns(store_id):
    label = "site" if store_id == "1116055" else "atacado"
    print(f"[{datetime.now():%H:%M:%S}] NS {label}...", flush=True)
    orders = get_all(
        f"nuvemshop_orders?select=id,status,payment_status&store_id=eq.{store_id}"
        f"&status=neq.cancelled&payment_status=eq.paid"
        f"&nuvemshop_created_at=gte.{START_ISO_BRT}&nuvemshop_created_at=lte.{END_ISO_BRT}"
    )
    ids = [o["id"] for o in orders]
    items = []
    for i in range(0, len(ids), 200):
        batch = ids[i : i + 200]
        items.extend(
            get_all(
                f"nuvemshop_order_items?select=order_id,sku,quantity,total_price&store_id=eq.{store_id}"
                f"&order_id=in.{in_clause(batch)}"
            )
        )
    return items, "sku", "total_price", "quantity"


def fetch_shopee():
    print(f"[{datetime.now():%H:%M:%S}] Shopee orders...", flush=True)
    orders = get_all(
        "shopee_orders?select=order_sn,order_status"
        "&order_status=not.in.(CANCELLED,TO_RETURN)&pay_time=not.is.null"
        f"&create_time=gte.{START_ISO_BRT}&create_time=lte.{END_ISO_BRT}"
    )
    sns = [o["order_sn"] for o in orders]
    items = []
    for i in range(0, len(sns), 200):
        batch = sns[i : i + 200]
        items.extend(
            get_all(
                "shopee_order_line_items?select=order_sn,model_sku,item_sku,quantity,discounted_price"
                f"&order_sn=in.{in_clause(batch)}"
            )
        )
    return items


def fetch_tiktok():
    print(f"[{datetime.now():%H:%M:%S}] TikTok orders...", flush=True)
    orders = get_all(
        "tiktok_orders?select=id,status,order_type,return_status,sub_total,original_total_product_price,seller_discount,platform_discount"
        "&order_type=neq.SELLER_FUND_FREE_SAMPLE"
        "&status=not.in.(CANCELLED,ON_HOLD)"
        f"&paid_time=gte.{START_ISO_BRT}&paid_time=lte.{END_ISO_BRT}"
    )
    REFUNDED = {"RETURN_OR_REFUND_REQUEST_COMPLETE", "RETURN_OR_REFUND_REQUEST_SUCCESS"}
    orders = [o for o in orders if o.get("return_status") not in REFUNDED]
    factor = {}
    for o in orders:
        sub = o.get("sub_total") or 0
        orig = o.get("original_total_product_price")
        sd = o.get("seller_discount") or 0
        pd = o.get("platform_discount") or 0
        if orig is not None and sub > 0:
            factor[o["id"]] = (orig - sd - pd) / sub
        else:
            factor[o["id"]] = 1
    ids = [o["id"] for o in orders]
    items = []
    for i in range(0, len(ids), 200):
        batch = ids[i : i + 200]
        items.extend(
            get_all(
                "tiktok_order_line_items?select=order_id,seller_sku,sku_id,quantity,sale_price"
                f"&order_id=in.{in_clause(batch)}"
            )
        )
    return items, factor


# Aggregate per channel: { channel: { parent_sku: {qty, revenue} } }
sales = defaultdict(lambda: defaultdict(lambda: {"qty": 0, "revenue": 0.0}))

# ML
ml_items, _, _, _ = fetch_ml()
for it in ml_items:
    parent = to_parent(it.get("sku"))
    if not parent:
        continue
    qty = float(it.get("quantity") or 0)
    rev = float(it.get("total_price") or 0)
    sales["ML"][parent]["qty"] += qty
    sales["ML"][parent]["revenue"] += rev

# NS — site + atacado
for store_id, label in [("1116055", "Site"), ("4766214", "Atacado")]:
    ns_items, _, _, _ = fetch_ns(store_id)
    for it in ns_items:
        parent = to_parent(it.get("sku"))
        if not parent:
            continue
        qty = float(it.get("quantity") or 0)
        rev = float(it.get("total_price") or 0)
        sales[label][parent]["qty"] += qty
        sales[label][parent]["revenue"] += rev

# Shopee
sh_items = fetch_shopee()
for it in sh_items:
    sku = it.get("model_sku") or it.get("item_sku")
    parent = to_parent(sku)
    if not parent:
        continue
    qty = float(it.get("quantity") or 0)
    rev = float(it.get("discounted_price") or 0) * qty
    sales["Shopee"][parent]["qty"] += qty
    sales["Shopee"][parent]["revenue"] += rev

# TikTok
tk_items, factor = fetch_tiktok()
for it in tk_items:
    sku = it.get("seller_sku") or it.get("sku_id")
    parent = to_parent(sku)
    if not parent:
        continue
    qty = float(it.get("quantity") or 0)
    f = factor.get(it.get("order_id"), 1)
    rev = float(it.get("sale_price") or 0) * qty * f
    sales["TikTok"][parent]["qty"] += qty
    sales["TikTok"][parent]["revenue"] += rev


# 4) ABC classification per channel (revenue-based Pareto)
def classify_abc(channel_dict):
    items = sorted(channel_dict.items(), key=lambda kv: -kv[1]["revenue"])
    total = sum(v["revenue"] for v in channel_dict.values())
    if total <= 0:
        return {}
    out = {}
    cum = 0
    for sku, v in items:
        if v["revenue"] <= 0:
            continue
        cum += v["revenue"]
        pct = cum / total
        if pct <= 0.80:
            out[sku] = "A"
        elif pct <= 0.95:
            out[sku] = "B"
        else:
            out[sku] = "C"
    return out


CHANNELS = ["Site", "ML", "TikTok", "Shopee", "Atacado"]
abc = {ch: classify_abc(sales.get(ch, {})) for ch in CHANNELS}

# All parent SKUs that appear anywhere
all_skus = set()
for ch in CHANNELS:
    all_skus.update(sales.get(ch, {}).keys())

# Build product names: prefer hierarchy, else fallback to first item title (we don't have that easy here)
def label_for(sku):
    return parent_name.get(sku) or sku


# 5) Build worksheet rows
def cmv_pct(parent_sku, channel):
    s = sales.get(channel, {}).get(parent_sku)
    if not s or s["revenue"] <= 0:
        return None
    cost = avg_cost(parent_sku)
    if cost <= 0:
        return None
    return (cost * s["qty"]) / s["revenue"] * 100


rows = []
for sku in all_skus:
    row = {"SKU": sku, "Produto": label_for(sku)}
    curves = []
    for ch in CHANNELS:
        c = abc[ch].get(sku, "—")
        s = sales.get(ch, {}).get(sku, {"qty": 0, "revenue": 0})
        cmv = cmv_pct(sku, ch)
        row[f"{ch} Curva"] = c
        row[f"{ch} Receita"] = round(s["revenue"], 2)
        row[f"{ch} CMV%"] = round(cmv, 1) if cmv is not None else None
        if c in ("A", "B", "C"):
            curves.append(c)
    row["Curvas Distintas"] = len(set(curves))
    row["Receita Total"] = round(sum(sales.get(ch, {}).get(sku, {}).get("revenue", 0) for ch in CHANNELS), 2)
    rows.append(row)

# Sort: divergent first by total revenue
rows.sort(key=lambda r: (-r["Curvas Distintas"], -r["Receita Total"]))

# 6) Write xlsx
print(f"[{datetime.now():%H:%M:%S}] writing xlsx...", flush=True)
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

wb = Workbook()
ws = wb.active
ws.title = "Divergência ABC"

CURVE_FILL = {
    "A": PatternFill("solid", fgColor="3CB371"),
    "B": PatternFill("solid", fgColor="F4C430"),
    "C": PatternFill("solid", fgColor="E25822"),
    "—": PatternFill("solid", fgColor="3A3A3A"),
}
CURVE_FONT = {
    "A": Font(color="FFFFFF", bold=True),
    "B": Font(color="000000", bold=True),
    "C": Font(color="FFFFFF", bold=True),
    "—": Font(color="888888"),
}
HEADER_FILL = PatternFill("solid", fgColor="1F2937")
HEADER_FONT = Font(color="FFFFFF", bold=True, size=10)
THIN = Side(border_style="thin", color="404040")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

# Header rows: top = grouped channel, second = field
ws.cell(row=1, column=1, value="SKU").fill = HEADER_FILL
ws.cell(row=1, column=2, value="Produto").fill = HEADER_FILL
ws.cell(row=2, column=1, value="").fill = HEADER_FILL
ws.cell(row=2, column=2, value="").fill = HEADER_FILL
ws.merge_cells(start_row=1, start_column=1, end_row=2, end_column=1)
ws.merge_cells(start_row=1, start_column=2, end_row=2, end_column=2)
ws.cell(row=1, column=1).font = HEADER_FONT
ws.cell(row=1, column=2).font = HEADER_FONT

col = 3
for ch in CHANNELS:
    c1 = ws.cell(row=1, column=col, value=ch.upper())
    c1.fill = HEADER_FILL
    c1.font = HEADER_FONT
    c1.alignment = Alignment(horizontal="center")
    ws.merge_cells(start_row=1, start_column=col, end_row=1, end_column=col + 2)
    for j, sub in enumerate(["Curva", "Receita", "CMV%"]):
        cell = ws.cell(row=2, column=col + j, value=sub)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="center")
    col += 3

# Right-most cols
for j, label in enumerate(["Curvas Distintas", "Receita Total"]):
    cell = ws.cell(row=1, column=col + j, value=label)
    cell.fill = HEADER_FILL
    cell.font = HEADER_FONT
    cell.alignment = Alignment(horizontal="center", wrap_text=True)
    ws.merge_cells(start_row=1, start_column=col + j, end_row=2, end_column=col + j)

# Body
r = 3
for row in rows:
    ws.cell(row=r, column=1, value=row["SKU"]).font = Font(bold=True)
    ws.cell(row=r, column=2, value=row["Produto"])
    col = 3
    for ch in CHANNELS:
        c = row[f"{ch} Curva"]
        cell = ws.cell(row=r, column=col, value=c)
        cell.alignment = Alignment(horizontal="center")
        cell.fill = CURVE_FILL.get(c, CURVE_FILL["—"])
        cell.font = CURVE_FONT.get(c, CURVE_FONT["—"])
        rev = row[f"{ch} Receita"]
        rev_cell = ws.cell(row=r, column=col + 1, value=rev if rev > 0 else None)
        rev_cell.number_format = 'R$ #,##0.00'
        rev_cell.alignment = Alignment(horizontal="right")
        cmv = row[f"{ch} CMV%"]
        cmv_cell = ws.cell(row=r, column=col + 2, value=cmv)
        cmv_cell.number_format = '0.0"%"'
        cmv_cell.alignment = Alignment(horizontal="right")
        col += 3
    ws.cell(row=r, column=col, value=row["Curvas Distintas"]).alignment = Alignment(horizontal="center")
    rt = ws.cell(row=r, column=col + 1, value=row["Receita Total"])
    rt.number_format = 'R$ #,##0.00'
    rt.alignment = Alignment(horizontal="right")
    rt.font = Font(bold=True)
    r += 1

# Column widths
widths = [14, 50] + [8, 14, 8] * len(CHANNELS) + [10, 16]
for i, w in enumerate(widths, start=1):
    ws.column_dimensions[get_column_letter(i)].width = w

ws.freeze_panes = "C3"
ws.row_dimensions[1].height = 22
ws.row_dimensions[2].height = 18

# Auto filter
last_col_letter = get_column_letter(2 + 3 * len(CHANNELS) + 2)
ws.auto_filter.ref = f"A2:{last_col_letter}{r-1}"

# Sheet 2: Resumo
ws2 = wb.create_sheet("Resumo")
ws2.cell(1, 1, "Período").font = Font(bold=True)
ws2.cell(1, 2, f"{START.isoformat()} a {TODAY.isoformat()}  ({DAYS} dias)")
ws2.cell(2, 1, "SKUs únicos").font = Font(bold=True)
ws2.cell(2, 2, len(all_skus))
ws2.cell(3, 1, "SKUs com divergência (≥2 curvas)").font = Font(bold=True)
ws2.cell(3, 2, sum(1 for r in rows if r["Curvas Distintas"] >= 2))

ws2.cell(5, 1, "Canal").font = Font(bold=True)
ws2.cell(5, 2, "SKUs ativos").font = Font(bold=True)
ws2.cell(5, 3, "Receita total").font = Font(bold=True)
ws2.cell(5, 4, "Curva A").font = Font(bold=True)
ws2.cell(5, 5, "Curva B").font = Font(bold=True)
ws2.cell(5, 6, "Curva C").font = Font(bold=True)
for i, ch in enumerate(CHANNELS, start=6):
    ws2.cell(i, 1, ch)
    ws2.cell(i, 2, sum(1 for v in sales.get(ch, {}).values() if v["revenue"] > 0))
    ws2.cell(i, 3, sum(v["revenue"] for v in sales.get(ch, {}).values())).number_format = 'R$ #,##0.00'
    ws2.cell(i, 4, sum(1 for c in abc[ch].values() if c == "A"))
    ws2.cell(i, 5, sum(1 for c in abc[ch].values() if c == "B"))
    ws2.cell(i, 6, sum(1 for c in abc[ch].values() if c == "C"))

ws2.column_dimensions["A"].width = 18
ws2.column_dimensions["B"].width = 16
ws2.column_dimensions["C"].width = 18
for c in "DEF":
    ws2.column_dimensions[c].width = 11

OUT = "/tmp/sg-curva-abc-canais.xlsx"
wb.save(OUT)
print(f"[{datetime.now():%H:%M:%S}] OK -> {OUT}")
print(f"  total SKUs: {len(all_skus)}")
print(f"  divergentes (≥2 curvas): {sum(1 for r in rows if r['Curvas Distintas'] >= 2)}")
