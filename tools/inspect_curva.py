from openpyxl import load_workbook
wb = load_workbook("/tmp/sg-curva-abc-canais.xlsx")
ws = wb["Divergência ABC"]
print(f"Sheet 1 (Divergência ABC): {ws.max_row - 2} SKUs / {ws.max_column} colunas")

divergentes = 0
for r in range(3, ws.max_row + 1):
    cd = ws.cell(row=r, column=ws.max_column - 1).value
    if cd and cd >= 2:
        divergentes += 1
print(f"  com 2+ curvas distintas: {divergentes}")
print()
print("Top 10 SKUs com divergência (Site / ML / TikTok / Shopee / Atacado | Total):")
shown = 0
for r in range(3, ws.max_row + 1):
    cd = ws.cell(row=r, column=ws.max_column - 1).value
    if not cd or cd < 2:
        continue
    sku = ws.cell(row=r, column=1).value or ""
    curves = [ws.cell(row=r, column=c).value or "-" for c in (3, 6, 9, 12, 15)]
    total = ws.cell(row=r, column=ws.max_column).value or 0
    print(f"  {sku:<12} {curves[0]:>3} {curves[1]:>3} {curves[2]:>3} {curves[3]:>3} {curves[4]:>3}   R$ {total:>12,.2f}")
    shown += 1
    if shown >= 10:
        break

ws2 = wb["Resumo"]
print()
print("Resumo por canal:")
for r in range(6, 11):
    vals = [ws2.cell(r, c).value for c in range(1, 7)]
    rev = vals[2] or 0
    print(f"  {vals[0]:<10} ativos={vals[1]:<5} receita=R$ {rev:>14,.2f}  A={vals[3]} B={vals[4]} C={vals[5]}")
