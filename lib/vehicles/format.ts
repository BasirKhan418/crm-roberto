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
export const VEHICLE_TRANSMISSIONS = ["manual", "automatic", "semi_automatic", "other"] as const;

/** "wvwzzz1jzxw000001 " → "WVWZZZ1JZXW000001" (VINs are compared upper case, without spaces). */
export function normalizeVin(input: string | null | undefined): string | null {
  const vin = (input ?? "").replace(/\s+/g, "").toUpperCase();
  return vin || null;
}

/**
 * Maintenance reminder types (automotive requirements §13). Append-only: stored on reminders. The intervals are never
 * assumed: each garage sets its own (Settings → Maintenance) and confirms them on every reminder.
 */
export const VEHICLE_REMINDER_KINDS = [
  "service",
  "inspection",
  "tyres",
  "other",
  "oil_change",
  "filters",
  "timing_belt",
  "brakes",
  "air_conditioning",
  "manufacturer",
] as const;

/** The order of the reminder types in the forms (the first four came first; "other" stays last). */
export const VEHICLE_REMINDER_KIND_ORDER = ["service", "oil_change", "filters", "timing_belt", "brakes", "inspection", "tyres", "air_conditioning", "manufacturer", "other"] as const;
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

type MileageReading = { km: number; at: string | Date };

/**
 * When the vehicle should reach `targetKm`, at the pace of its readings (automotive requirements §13: "date, mileage or
 * both, whichever comes first"). Uses the readings of the last two years; null without at least two readings 30 days
 * apart and a positive pace (an estimate is never invented from one reading). The date of the last reading when the
 * target is already reached.
 */
export function estimateDateForMileage(history: ReadonlyArray<MileageReading>, targetKm: number | null | undefined, now: Date = new Date()): Date | null {
  if (targetKm == null || !Number.isFinite(targetKm)) return null;
  const since = now.getTime() - 2 * 365 * DAY_MS;
  const readings = history
    .map((reading) => ({ km: reading.km, at: new Date(reading.at).getTime() }))
    .filter((reading) => Number.isFinite(reading.km) && Number.isFinite(reading.at) && reading.at >= since && reading.at <= now.getTime())
    .sort((a, b) => a.at - b.at);
  if (readings.length === 0) return null;
  const last = readings[readings.length - 1];
  if (last.km >= targetKm) return new Date(last.at);
  const first = readings[0];
  const days = (last.at - first.at) / DAY_MS;
  if (readings.length < 2 || days < 30) return null;
  const perDay = (last.km - first.km) / days;
  if (!(perDay > 0)) return null;
  return new Date(last.at + Math.ceil((targetKm - last.km) / perDay) * DAY_MS);
}

/** The date a reminder is really due: its due date, or earlier when the mileage should be reached first. */
export function effectiveReminderDate(reminder: { dueDate: string | Date; dueMileageKm?: number | null }, history: ReadonlyArray<MileageReading>, now: Date = new Date()): Date {
  const due = new Date(reminder.dueDate);
  const byMileage = estimateDateForMileage(history, reminder.dueMileageKm, now);
  return byMileage && byMileage.getTime() < due.getTime() ? byMileage : due;
}

export type VehicleContactRole = "owner" | "billing" | "leasing" | "insurer";

/** Garage sector (§2, §3): how a contact is linked to a vehicle (a leasing company can also be the billed customer). */
export function vehicleContactRoles(
  vehicle: { clientId: string; billingClient?: { _id: string } | null; leasingCompany?: { _id: string } | null; insurer?: { _id: string } | null },
  contactId: string
): VehicleContactRole[] {
  const roles: VehicleContactRole[] = [];
  if (vehicle.clientId === contactId) roles.push("owner");
  if (vehicle.billingClient?._id === contactId) roles.push("billing");
  if (vehicle.leasingCompany?._id === contactId) roles.push("leasing");
  if (vehicle.insurer?._id === contactId) roles.push("insurer");
  return roles;
}
