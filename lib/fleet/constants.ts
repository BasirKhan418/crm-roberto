/**
 * Fleet & equipment management (client request 18 Dec 2026): the company's own vehicles, machinery, equipment and
 * reusable tools. Built on the planner resources (WorkshopResource): one record is listed in Fleet & equipment,
 * booked in the Planning and checked by the same conflict rules. Costs and utilisation statistics come later.
 */
import { WORKSHOP_RESOURCE_KINDS, type WorkshopResourceKind } from "@/lib/garage/constants";

/** Manual status. « In use » is not stored: it is read from the bookings of the moment. */
export const FLEET_STATUSES = ["available", "maintenance", "out_of_service"] as const;
export type FleetStatus = (typeof FLEET_STATUSES)[number];
/** A resource in these states cannot be booked (planning conflict). */
export const FLEET_UNAVAILABLE_STATUSES: readonly FleetStatus[] = ["maintenance", "out_of_service"];

export const FLEET_DEADLINE_KINDS = ["maintenance", "inspection", "insurance", "registration", "other"] as const;
export type FleetDeadlineKind = (typeof FLEET_DEADLINE_KINDS)[number];

export const FLEET_DEADLINES_MAX = 20;
export const FLEET_ASSIGNED_MAX = 20;
export const FLEET_DOCUMENTS_MAX = 50;
export const FLEET_LEAD_DAYS_DEFAULT = 30;
export const FLEET_LEAD_DAYS_MAX = 365;
/** Repeat of a deadline once done (months; 0 = does not repeat). */
export const FLEET_INTERVAL_MONTHS_MAX = 120;

/** Categories shown in Fleet & equipment, each a group of resource kinds. */
export const FLEET_CATEGORIES = ["vehicles", "machinery", "equipment", "tools", "spaces"] as const;
export type FleetCategory = (typeof FLEET_CATEGORIES)[number];

export const FLEET_CATEGORY_KINDS: Record<FleetCategory, readonly WorkshopResourceKind[]> = {
  vehicles: ["company_vehicle"],
  machinery: ["machine"],
  equipment: ["equipment", "lift", "paint_booth", "tyre_station", "diagnostic_station", "workstation"],
  tools: ["tool"],
  spaces: ["bay", "room", "space", "other"],
};

export function fleetCategoryOf(kind: string): FleetCategory {
  for (const category of FLEET_CATEGORIES) if ((FLEET_CATEGORY_KINDS[category] as readonly string[]).includes(kind)) return category;
  return "spaces";
}

export function isFleetCategory(value: unknown): value is FleetCategory {
  return typeof value === "string" && (FLEET_CATEGORIES as readonly string[]).includes(value);
}

export type FleetDeadline = {
  _id: string;
  kind: FleetDeadlineKind;
  label: string | null;
  /** YYYY-MM-DD */
  dueDate: string;
  leadDays: number;
  intervalMonths: number;
  notes: string | null;
  notifiedAt: string | null;
};

/** « due » when the reminder day is reached, « overdue » after the due date. */
export function deadlineState(deadline: Pick<FleetDeadline, "dueDate" | "leadDays">, today: string): "ok" | "due" | "overdue" {
  if (deadline.dueDate < today) return "overdue";
  const due = Date.parse(`${deadline.dueDate}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  return due - deadline.leadDays * 86_400_000 <= now ? "due" : "ok";
}

/** Next due date of a repeating deadline marked done (end of month kept: 31 Jan + 1 month = 28/29 Feb). */
export function nextDueDate(dueDate: string, intervalMonths: number): string {
  const [year, month, day] = dueDate.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + intervalMonths, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

export const ALL_RESOURCE_KINDS = WORKSHOP_RESOURCE_KINDS;

/** Client spec 21 Dec 2026 §3.6: the record kinds shown as a vehicle (plate, MOT and insurance dates). */
export function isVehicleKind(kind: string | null | undefined): boolean {
  return FLEET_CATEGORY_KINDS.vehicles.includes(kind as never) || FLEET_CATEGORY_KINDS.machinery.includes(kind as never);
}
