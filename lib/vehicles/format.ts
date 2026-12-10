/**
 * Garage sector: pure vehicle helpers (client-safe): plate normalisation, labels, reminder dates.
 */

export type VehicleSnapshot = {
  plate?: string | null;
  make?: string | null;
  model?: string | null;
  vin?: string | null;
  firstRegistration?: string | Date | null;
  mileageKm?: number | null;
};

/** "ab-1234 " → { plate: "AB-1234", plateKey: "AB1234" }: plates are compared without spaces or dashes. */
export function normalizePlate(input: string): { plate: string; plateKey: string } {
  const plate = input.trim().replace(/\s+/g, " ").toUpperCase();
  return { plate, plateKey: plate.replace(/[^A-Z0-9]/g, "") };
}

/** "Peugeot 308" (make and model, the known parts; the plate is always shown on its own). */
export function vehicleLabel(vehicle: VehicleSnapshot | null | undefined): string {
  if (!vehicle) return "";
  return [vehicle.make, vehicle.model].filter((part) => part && part.trim()).join(" ");
}

/** True when the snapshot carries anything worth printing. */
export function hasVehicleDetails(vehicle: VehicleSnapshot | null | undefined): vehicle is VehicleSnapshot {
  return Boolean(vehicle && (vehicle.plate || vehicle.make || vehicle.model || vehicle.vin || vehicle.mileageKm != null));
}

/** "125 400 km" (fr) / "125,400 km" (en). */
export function formatMileage(km: number | null | undefined, locale: "en" | "fr"): string {
  if (km == null || !Number.isFinite(km)) return "";
  return `${new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 0 }).format(km)} km`;
}

/** VIN: 17 characters, letters and digits, never I, O or Q (ISO 3779). Older vehicles may carry a shorter number. */
export function isPlausibleVin(vin: string): boolean {
  return /^[A-HJ-NPR-Z0-9]{5,17}$/i.test(vin.trim());
}

/** The next due date of a recurring reminder: `months` after `from`, same day of month (clamped to the month end). */
export function addMonths(from: Date, months: number): Date {
  const result = new Date(from.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export const VEHICLE_FUELS = ["petrol", "diesel", "hybrid", "electric", "lpg", "other"] as const;

export const VEHICLE_REMINDER_KINDS = ["service", "inspection", "tyres", "other"] as const;
export type VehicleReminderKind = (typeof VEHICLE_REMINDER_KINDS)[number];

export const VEHICLE_REMINDER_STATUSES = ["open", "done", "cancelled"] as const;
export type VehicleReminderStatus = (typeof VEHICLE_REMINDER_STATUSES)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Due state of a maintenance reminder (dates are UTC midnights): overdue once the whole due day has passed, "soon"
 * within `soonDays`, else "later".
 */
export function reminderDueState(dueDate: string | Date, now: Date = new Date(), soonDays = 30): "overdue" | "soon" | "later" {
  const due = new Date(dueDate).getTime();
  if (due + DAY_MS <= now.getTime()) return "overdue";
  if (due - now.getTime() <= soonDays * DAY_MS) return "soon";
  return "later";
}
