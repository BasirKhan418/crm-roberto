/**
 * Garage sector (automotive requirements §5, §7): shared constants of the workshop core. Append-only lists (stored values).
 */

/** Priority of a repair order (§7). */
export const REPAIR_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type RepairPriority = (typeof REPAIR_PRIORITIES)[number];

/**
 * Bookable resources (append-only). Garage (§5): bays, lifts, workstations, paint booths, tyre and diagnostic stations.
 * Universal Planning spec (18 Dec 2026, §4 / §6): every sector books its equipment, machines, tools, company vehicles,
 * rooms and spaces in the same collection (WorkshopResource), so one planner shows them all.
 */
export const WORKSHOP_RESOURCE_KINDS = [
  "bay",
  "lift",
  "workstation",
  "other",
  "paint_booth",
  "tyre_station",
  "diagnostic_station",
  "machine",
  "equipment",
  "tool",
  "company_vehicle",
  "room",
  "space",
] as const;
export type WorkshopResourceKind = (typeof WORKSHOP_RESOURCE_KINDS)[number];

/** Bays, machines, company vehicles, tools… (Fleet & equipment lists them all). */
export const WORKSHOP_RESOURCE_MAX = 300;

// ── vehicle reception report (§6) ────────────────────────────────────────────

/** Zones of the damage map. */
export const RECEPTION_ZONES = ["front", "rear", "left", "right", "roof", "bonnet", "windscreen", "wheels", "interior", "other"] as const;
export type ReceptionZone = (typeof RECEPTION_ZONES)[number];

export const RECEPTION_DAMAGE_KINDS = ["scratch", "dent", "crack", "broken", "missing", "other"] as const;
export type ReceptionDamageKind = (typeof RECEPTION_DAMAGE_KINDS)[number];

/** Dashboard warning lights on at reception. */
export const RECEPTION_WARNING_LIGHTS = ["engine", "abs", "airbag", "oil", "battery", "brakes", "tyre_pressure", "coolant", "other"] as const;

/** Accessories and documents checked at reception. */
export const RECEPTION_ACCESSORIES = [
  "spare_wheel",
  "repair_kit",
  "jack",
  "warning_triangle",
  "safety_vest",
  "first_aid_kit",
  "charging_cable",
  "parcel_shelf",
  "floor_mats",
  "locking_wheel_nut",
  "service_book",
  "registration_papers",
] as const;

export const RECEPTION_STATUSES = ["draft", "signed"] as const;
export type ReceptionStatus = (typeof RECEPTION_STATUSES)[number];

export const RECEPTION_TEXT_MAX = 4000;
export const RECEPTION_DAMAGES_MAX = 40;
/** Photos of the repair order printed in the reception PDF (reception and existing-damage categories). */
export const RECEPTION_PDF_PHOTOS_MAX = 12;

/**
 * Repair-order steps of the garage template (scripts/seed-industry-templates.ts GARAGE_REPAIR_ORDER_STEPS) while the
 * vehicle is at the workshop (received → ready); "scheduled" is before, "delivered" / "closed" after.
 */
export const GARAGE_IN_WORKSHOP_STEPS = ["received", "diagnosis", "quote_sent", "awaiting_insurance", "waiting_parts", "repairing", "quality_control", "ready"] as const;
/** Steps after which an order is no longer late (the vehicle is ready or gone). */
export const GARAGE_DONE_STEPS = ["ready", "delivered", "closed"] as const;
/** Days ahead counted as "due soon" for maintenance reminders on the dashboard. */
export const GARAGE_REMINDER_SOON_DAYS = 30;
