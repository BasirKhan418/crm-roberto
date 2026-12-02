/**
 * M06/B3: HTTP mapping of the stock-ledger errors (server messages are i18n keys, never the raw error).
 * Invalid quantities are 400 on the `quantity` field; state conflicts (not enough stock, closed requirement) are 409;
 * an unknown material / requirement is 404.
 */
import { createI18nKey } from "@/lib/i18n/messages";
import type { LedgerError, LedgerErrorCode } from "@/lib/materials/ledger-rules";

export type HttpFailure = { success: false; status: number; message: string; field?: string };

const LEDGER_FAILURES: Record<LedgerErrorCode, { status: number; key: string; field?: string }> = {
  INVALID_QUANTITY: { status: 400, key: "materials.validation.invalidQuantity", field: "quantity" },
  INVALID_MOVEMENT: { status: 400, key: "materials.ledger.invalidMovement" },
  INSUFFICIENT_AVAILABLE: { status: 409, key: "materials.ledger.insufficientAvailable" },
  INSUFFICIENT_RESERVED: { status: 409, key: "materials.ledger.insufficientReserved" },
  NEGATIVE_ON_HAND: { status: 409, key: "materials.ledger.negativeOnHand" },
  EXCEEDS_REQUIREMENT: { status: 409, key: "materials.ledger.exceedsRequirement" },
  REQUIREMENT_CLOSED: { status: 409, key: "materials.ledger.requirementClosed" },
  MATERIAL_NOT_FOUND: { status: 404, key: "materials.notFound" },
  REQUIREMENT_NOT_FOUND: { status: 404, key: "materials.requirementNotFound" },
};

export function ledgerFailure(error: LedgerError): HttpFailure {
  const entry = LEDGER_FAILURES[error.code];
  return { success: false, status: entry.status, message: createI18nKey(entry.key), ...(entry.field ? { field: entry.field } : {}) };
}
