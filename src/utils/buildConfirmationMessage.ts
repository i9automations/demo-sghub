export interface ConfirmationItem {
  sku: string;
  quantity: number;
  finalPrice: number | null;
  tooling: Record<string, number> | null;
}

/** Aggregate tooling across all items, keyed by tool name → total cost */
export function aggregateTooling(items: ConfirmationItem[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of items) {
    if (!item.tooling) continue;
    for (const [name, perUnit] of Object.entries(item.tooling)) {
      map.set(name, (map.get(name) ?? 0) + perUnit * item.quantity);
    }
  }
  return map;
}

export function calcGrandTotal(items: ConfirmationItem[]): number {
  let total = 0;
  for (const item of items) {
    total += (item.finalPrice ?? 0) * item.quantity;
    if (item.tooling) {
      total += Object.values(item.tooling).reduce((s, v) => s + v, 0) * item.quantity;
    }
  }
  return total;
}

export function buildConfirmationMessage(
  supplierName: string,
  items: ConfirmationItem[]
): string {
  const itemLines = items
    .map((item) => {
      const price = item.finalPrice ?? 0;
      const subtotal = price * item.quantity;
      return `  • ${item.sku}: ${item.quantity} pcs — US$ ${price.toFixed(2)}/pc — US$ ${subtotal.toFixed(2)}`;
    })
    .join("\n");

  // Tooling summary grouped by type
  const toolingAgg = aggregateTooling(items);
  let toolingBlock = "";
  if (toolingAgg.size > 0) {
    const toolingLines = Array.from(toolingAgg.entries())
      .map(([name, total]) => `  • ${name}: US$ ${total.toFixed(2)}`)
      .join("\n");
    toolingBlock = `\n\nTooling:\n${toolingLines}`;
  }

  const grandTotal = calcGrandTotal(items);

  return `Dear ${supplierName},

We are pleased to confirm our purchase order for the following products:

${itemLines}${toolingBlock}

Total: US$ ${grandTotal.toFixed(2)}

Kindly acknowledge receipt of this confirmation and provide us with the expected production start date and estimated delivery schedule.

Thank you for your continued partnership.

Best regards,
Saint-Germain Purchasing Team`;
}

export async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    document.execCommand("copy");
    document.body.removeChild(el);
  }
}
