/**
 * M06 §4.1: materials, stock ledger, requirements and purchase orders. Enum values are append-only (00-GROUND-RULES §12).
 * Kept free of mongoose so client components can import them.
 */
export const STOCK_MOVEMENT_TYPES = ["receipt", "reservation", "release", "consumption", "adjustment", "return", "site_receipt", "site_consumption"] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const MATERIAL_REQUIREMENT_STATUSES = [
  "open",
  "partially_reserved",
  "reserved",
  "ordered",
  "partially_received",
  "available",
  "consumed",
  "cancelled",
] as const;
export type MaterialRequirementStatus = (typeof MATERIAL_REQUIREMENT_STATUSES)[number];

export const PURCHASE_ORDER_STATUSES = ["draft", "pending_approval", "approved", "sent", "partially_received", "received", "cancelled"] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const PURCHASE_ORDER_RISK_FLAGS = ["overdue", "short_delivery", "needed_before_expected"] as const;
export type PurchaseOrderRiskFlag = (typeof PURCHASE_ORDER_RISK_FLAGS)[number];

/** Luxembourg standard VAT rate, the default of a material and of a PO line (overridable). */
export const DEFAULT_MATERIAL_VAT_RATE = 17;

export const MATERIAL_SKU_MAX = 60;
export const MATERIAL_NAME_MAX = 200;
export const MATERIAL_DESCRIPTION_MAX = 2000;
export const MATERIAL_UNIT_MAX = 20;
export const MATERIAL_CATEGORY_MAX = 80;
export const STOCK_MOVEMENT_NOTE_MAX = 500;
export const MATERIAL_REQUIREMENT_NOTES_MAX = 1000;
export const PURCHASE_ORDER_NOTES_MAX = 2000;

/** Smallest quantity step: quantities carry at most 3 decimals (roundQty). */
export const MIN_QUANTITY = 0.001;

/** Counter key and number pattern of purchase orders (M06-D7): "BC-2026-001", key "po:2026". */
export const PURCHASE_ORDER_NUMBER_PATTERN = "BC-{YYYY}-{SEQ:3}";
