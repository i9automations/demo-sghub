export type ShipmentClassification = "not_shipped" | "shipped" | "unknown";
export type FiscalStockDestination = "available_stock" | "fictitious_stock" | "manual_review";

export type FiscalMarketplaceContext = Record<string, unknown> | null | undefined;

export type FiscalLogisticsRow = {
  marketplace: string;
  marketplace_status: string | null;
  marketplace_substatus: string | null;
  return_status: string | null;
  case_type: string;
  marketplace_context?: FiscalMarketplaceContext;
};

export type FiscalLogisticsInfo = {
  shipmentClassification: ShipmentClassification;
  shipmentLabel: string;
  shipmentSignalLabel: string;
  hasShippingSignal: boolean;
  stockDestination: FiscalStockDestination;
  stockDestinationLabel: string;
  stockViewLabel: string;
  stockViewDescription: string;
  blingDepositId: number | null;
  blingDepositName: string | null;
  blingDepositLookup: { endpoint: string; id: number; descricao: string; situacao: 1 } | null;
  shipmentId: string | null;
  trackingCode: string | null;
  shippingStatus: string | null;
  shippingSubstatus: string | null;
};

export const BLING_AVAILABLE_DEPOSIT_ID = 9211640704;
export const BLING_AVAILABLE_DEPOSIT_NAME = "NICHOS";
export const BLING_RETURNS_DEPOSIT_ID = 14886811790;
export const BLING_RETURNS_DEPOSIT_NAME = "Estornos";

const completedReturnStatuses = new Set([
  "return_or_refund_request_complete",
  "return_or_refund_request_success",
  "accepted",
  "completed",
  "closed",
]);

function text(value: unknown) {
  if (value == null) return null;
  const result = String(value).trim();
  return result.length > 0 ? result : null;
}

function contextValue(context: FiscalMarketplaceContext, ...keys: string[]) {
  for (const key of keys) {
    const value = text(context?.[key]);
    if (value) return value;
  }
  return null;
}

function normalized(value: string | null | undefined) {
  return String(value ?? "").trim().toLowerCase();
}

function isReturnCase(row: FiscalLogisticsRow) {
  const caseType = normalized(row.case_type);
  const returnStatus = normalized(row.return_status);
  return (
    caseType === "return_or_refund" ||
    caseType === "return_completed" ||
    caseType === "logistics_reimbursement" ||
    completedReturnStatuses.has(returnStatus)
  );
}

function stockDestinationFor(classification: ShipmentClassification): FiscalStockDestination {
  // All return invoices emitted through fiscal cancellation flow go to Estornos,
  // regardless of shipment classification. Unknown shipment still blocks emission.
  if (classification === "unknown") return "manual_review";
  return "fictitious_stock";
}

function shipmentLabelFor(classification: ShipmentClassification) {
  if (classification === "not_shipped") return "Sem envio";
  if (classification === "shipped") return "Com envio";
  return "Revisar envio";
}

function stockDestinationLabelFor(destination: FiscalStockDestination) {
  if (destination === "available_stock") return BLING_AVAILABLE_DEPOSIT_NAME;
  if (destination === "fictitious_stock") return BLING_RETURNS_DEPOSIT_NAME;
  return "Revisar estoque";
}

function stockViewDescriptionFor(destination: FiscalStockDestination) {
  if (destination === "available_stock") return "Volta direto para o estoque vendavel";
  if (destination === "fictitious_stock") return "Estoque ficticio de devolucao/estorno";
  return "Sem rota automatica";
}

function shipmentSignalLabelFor(info: {
  shipmentId: string | null;
  trackingCode: string | null;
  shippingStatus: string | null;
  shippingSubstatus: string | null;
}) {
  if (info.trackingCode) return `Rastreio ${info.trackingCode}`;
  if (info.shipmentId) return `Shipment ${info.shipmentId}`;
  if (info.shippingStatus) return `Status ${info.shippingStatus}`;
  if (info.shippingSubstatus) return `Substatus ${info.shippingSubstatus}`;
  return "Sem sinal de envio";
}

export function getFiscalLogisticsInfo(row: FiscalLogisticsRow): FiscalLogisticsInfo {
  const context = row.marketplace_context;
  const shipmentId = contextValue(context, "shipment_id");
  const trackingCode = contextValue(context, "return_tracking_number", "tracking_number");
  const shippingStatus = contextValue(context, "shipping_status");
  const shippingSubstatus = contextValue(context, "shipping_substatus");
  const hasShippingSignal = Boolean(shipmentId || trackingCode || shippingStatus || shippingSubstatus || isReturnCase(row));

  const shipmentClassification: ShipmentClassification = hasShippingSignal ? "shipped" : "not_shipped";

  const stockDestination = stockDestinationFor(shipmentClassification);
  const blingDepositName =
    stockDestination === "fictitious_stock"
      ? BLING_RETURNS_DEPOSIT_NAME
      : stockDestination === "available_stock"
        ? BLING_AVAILABLE_DEPOSIT_NAME
        : null;
  const blingDepositId =
    stockDestination === "fictitious_stock"
      ? BLING_RETURNS_DEPOSIT_ID
      : stockDestination === "available_stock"
        ? BLING_AVAILABLE_DEPOSIT_ID
        : null;

  return {
    shipmentClassification,
    shipmentLabel: shipmentLabelFor(shipmentClassification),
    shipmentSignalLabel: shipmentSignalLabelFor({ shipmentId, trackingCode, shippingStatus, shippingSubstatus }),
    hasShippingSignal,
    stockDestination,
    stockDestinationLabel: stockDestinationLabelFor(stockDestination),
    stockViewLabel: stockDestinationLabelFor(stockDestination),
    stockViewDescription: stockViewDescriptionFor(stockDestination),
    blingDepositId,
    blingDepositName,
    blingDepositLookup: blingDepositName
      ? {
          endpoint: "/depositos",
          id: blingDepositId ?? 0,
          descricao: blingDepositName,
          situacao: 1,
        }
      : null,
    shipmentId,
    trackingCode,
    shippingStatus,
    shippingSubstatus,
  };
}
