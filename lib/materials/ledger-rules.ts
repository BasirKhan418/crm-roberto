/**
 * M06/B2: pure stock-ledger rules (no database), re-exported by lib/materials/stock-ledger.ts. Rules of M06 §4.1 and
 * the requirement status order of M06-D8 (lead decision). 100% branch coverage: tests/unit/materials/stock-ledger.test.ts.
 */
import type { MaterialRequirementStatus, StockMovementType } from "@/lib/materials/constants";
import { roundQty } from "@/lib/money";

// ── errors ───────────────────────────────────────────────────────────────────

export type LedgerErrorCode =
  | "INSUFFICIENT_AVAILABLE"
  | "INSUFFICIENT_RESERVED"
  | "NEGATIVE_ON_HAND"
  | "INVALID_QUANTITY"
  | "INVALID_MOVEMENT"
  | "EXCEEDS_REQUIREMENT"
  | "REQUIREMENT_CLOSED"
  | "MATERIAL_NOT_FOUND"
  | "REQUIREMENT_NOT_FOUND";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  constructor(code: LedgerErrorCode) {
    super(code);
    this.name = "LedgerError";
    this.code = code;
  }
}

export function isLedgerError(error: unknown): error is LedgerError {
  return error instanceof LedgerError;
}

// ── stock ────────────────────────────────────────────────────────────────────

export type StockState = { onHand: number; reserved: number };
export type LedgerMovement = {
  type: StockMovementType;
  /** > 0 with at most 3 decimals; an adjustment carries its sign (≠ 0). */
  quantity: number;
  /** Consumption only: what the linked requirement still has reserved (drawn first). */
  reservedForRequirement?: number;
};
export type AppliedMovement = StockState & { fromReserved: number };

/** A finite number with at most 3 decimals (12.345 yes, 1.2345 no). */
export function hasAtMostThreeDecimals(value: number): boolean {
  return Number.isFinite(value) && roundQty(value) === value;
}

/**
 * New stock state after one movement, or throws LedgerError. Rules (M06 §4.1):
 * receipt / return +q → onHand += q; reservation +q → reserved += q (needs available ≥ q); release +q → reserved −= q
 * (needs reserved ≥ q); consumption +q → onHand −= q, drawing first min(q, reservedForRequirement) from the reservation
 * and the rest from free stock (needs available ≥ rest); adjustment ±q → onHand += q (never below 0, never below
 * what is reserved, so available never becomes negative). `fromReserved` = the part of a consumption taken from the
 * reservation (stored on the movement for the replay).
 */
export function applyMovement(state: StockState, movement: LedgerMovement): AppliedMovement {
  const quantity = movement.quantity;
  if (!hasAtMostThreeDecimals(quantity)) throw new LedgerError("INVALID_QUANTITY");
  if (movement.type === "adjustment" ? quantity === 0 : quantity <= 0) throw new LedgerError("INVALID_QUANTITY");
  const onHand = state.onHand;
  const reserved = state.reserved;
  const available = roundQty(onHand - reserved);

  switch (movement.type) {
    case "receipt":
    case "return":
      return { onHand: roundQty(onHand + quantity), reserved, fromReserved: 0 };
    // Client report 24 Dec 2026 P1-09: goods delivered to, or used from, the site itself: the depot does not move.
    case "site_receipt":
    case "site_consumption":
      return { onHand, reserved, fromReserved: 0 };
    case "reservation":
      if (quantity > available) throw new LedgerError("INSUFFICIENT_AVAILABLE");
      return { onHand, reserved: roundQty(reserved + quantity), fromReserved: 0 };
    case "release":
      if (quantity > reserved) throw new LedgerError("INSUFFICIENT_RESERVED");
      return { onHand, reserved: roundQty(reserved - quantity), fromReserved: 0 };
    case "consumption": {
      const reservable = Math.max(0, Math.min(movement.reservedForRequirement ?? 0, reserved));
      const fromReserved = roundQty(Math.min(quantity, reservable));
      if (roundQty(quantity - fromReserved) > available) throw new LedgerError("INSUFFICIENT_AVAILABLE");
      return { onHand: roundQty(onHand - quantity), reserved: roundQty(reserved - fromReserved), fromReserved };
    }
    case "adjustment": {
      const next = roundQty(onHand + quantity);
      if (next < 0) throw new LedgerError("NEGATIVE_ON_HAND");
      if (next < reserved) throw new LedgerError("INSUFFICIENT_AVAILABLE");
      return { onHand: next, reserved, fromReserved: 0 };
    }
    default:
      throw new LedgerError("INVALID_MOVEMENT");
  }
}

// ── requirements ─────────────────────────────────────────────────────────────

export type RequirementQuantities = {
  requiredQty: number;
  reservedQty: number;
  orderedQty: number;
  receivedQty: number;
  consumedQty: number;
  /** Delivered on site for it and still there (missing = 0). */
  siteQty?: number;
  status: MaterialRequirementStatus;
};

/**
 * M06-D8 (lead decision), first match wins: cancelled stays cancelled → consumed (consumed ≥ required) → available
 * (reserved + consumed ≥ required AND something was received) → reserved (covered from stock) → partially_received
 * (received > 0 and ordered > received) → ordered (ordered > received) → partially_reserved (reserved > 0) → open.
 */
export function deriveRequirementStatus(requirement: RequirementQuantities): MaterialRequirementStatus {
  if (requirement.status === "cancelled") return "cancelled";
  if (requirement.consumedQty >= requirement.requiredQty) return "consumed";
  const covered = roundQty(requirement.reservedQty + requirement.consumedQty + (requirement.siteQty ?? 0)) >= requirement.requiredQty;
  if (covered && requirement.receivedQty > 0) return "available";
  if (covered) return "reserved";
  if (requirement.receivedQty > 0 && requirement.orderedQty > requirement.receivedQty) return "partially_received";
  if (requirement.orderedQty > requirement.receivedQty) return "ordered";
  if (requirement.reservedQty > 0) return "partially_reserved";
  return "open";
}

/**
 * The requirement after a stock movement linked to it (quantities rounded, status re-derived), or throws LedgerError.
 * reservation: reserved + consumed + q ≤ required; release: q ≤ reserved; consumption: reserved −= fromReserved,
 * consumed += q; receipt (PO line): received += q; return: q ≤ consumed, consumed −= q. Adjustments never carry a
 * requirement. A cancelled requirement accepts no movement.
 */
export function applyRequirementMovement(
  requirement: RequirementQuantities,
  movement: { type: StockMovementType; quantity: number; fromReserved: number }
): RequirementQuantities {
  if (requirement.status === "cancelled") throw new LedgerError("REQUIREMENT_CLOSED");
  const next: RequirementQuantities = { ...requirement };
  const quantity = movement.quantity;
  switch (movement.type) {
    case "reservation":
      if (roundQty(requirement.reservedQty + requirement.consumedQty + quantity) > requirement.requiredQty) throw new LedgerError("EXCEEDS_REQUIREMENT");
      next.reservedQty = roundQty(requirement.reservedQty + quantity);
      break;
    case "release":
      if (quantity > requirement.reservedQty) throw new LedgerError("INSUFFICIENT_RESERVED");
      next.reservedQty = roundQty(requirement.reservedQty - quantity);
      break;
    case "consumption":
      next.reservedQty = roundQty(requirement.reservedQty - movement.fromReserved);
      next.consumedQty = roundQty(requirement.consumedQty + quantity);
      break;
    case "receipt":
      next.receivedQty = roundQty(requirement.receivedQty + quantity);
      break;
    case "site_receipt":
      next.receivedQty = roundQty(requirement.receivedQty + quantity);
      next.siteQty = roundQty((requirement.siteQty ?? 0) + quantity);
      break;
    case "site_consumption":
      next.consumedQty = roundQty(requirement.consumedQty + quantity);
      next.siteQty = roundQty(Math.max(0, (requirement.siteQty ?? 0) - quantity));
      break;
    case "return":
      if (quantity > requirement.consumedQty) throw new LedgerError("INVALID_QUANTITY");
      next.consumedQty = roundQty(requirement.consumedQty - quantity);
      break;
    default:
      throw new LedgerError("INVALID_MOVEMENT");
  }
  next.status = deriveRequirementStatus(next);
  return next;
}

/** What stock can still cover for a requirement: required − reserved − consumed (never below 0). */
export function remainingNeed(requirement: Pick<RequirementQuantities, "requiredQty" | "reservedQty" | "consumedQty" | "siteQty">): number {
  return Math.max(0, roundQty(requirement.requiredQty - requirement.reservedQty - requirement.consumedQty - (requirement.siteQty ?? 0)));
}
