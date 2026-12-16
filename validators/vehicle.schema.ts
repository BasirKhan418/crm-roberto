/**
 * Garage sector: vehicle and maintenance reminder payloads. Messages are i18n keys (vehicles.validation.*).
 */
import { z } from "zod";

import { VEHICLE_FUELS, VEHICLE_REMINDER_KINDS, VEHICLE_TRANSMISSIONS, isPlausibleVin } from "@/lib/vehicles/format";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "vehicles.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const optionalText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, "vehicles.validation.tooLong").nullable().optional());
const optionalDate = z.preprocess(emptyToNull, z.coerce.date({ message: "vehicles.validation.invalidDate" }).nullable().optional());
const optionalKm = z.preprocess(
  (value) => (value === "" || value === undefined ? undefined : value === null ? null : typeof value === "string" ? Number(value.replace(/[\s  .]/g, "")) : value),
  z.number({ message: "vehicles.validation.invalidMileage" }).int("vehicles.validation.invalidMileage").min(0, "vehicles.validation.invalidMileage").max(3_000_000, "vehicles.validation.invalidMileage").nullable().optional()
);

const optionalInt = (min: number, max: number, message: string) =>
  z.preprocess(
    (value) => (value === "" || value === undefined ? undefined : value === null ? null : typeof value === "string" ? Number(value.replace(/[\s  ]/g, "")) : value),
    z.number({ message }).int(message).min(min, message).max(max, message).nullable().optional()
  );
const optionalContact = z.preprocess(emptyToNull, objectId.nullable().optional());

const vehicleFields = {
  plate: z.string({ message: "vehicles.validation.plateRequired" }).trim().min(1, "vehicles.validation.plateRequired").max(20, "vehicles.validation.tooLong"),
  make: optionalText(60),
  model: optionalText(60),
  vin: z.preprocess(
    emptyToNull,
    z
      .string()
      .trim()
      .max(17, "vehicles.validation.invalidVin")
      .refine(isPlausibleVin, "vehicles.validation.invalidVin")
      .transform((value) => value.toUpperCase())
      .nullable()
      .optional()
  ),
  registrationCountry: z.preprocess(
    emptyToNull,
    z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, "vehicles.validation.invalidCountry")
      .transform((value) => value.toUpperCase())
      .nullable()
      .optional()
  ),
  version: optionalText(80),
  manufactureYear: optionalInt(1900, 2100, "vehicles.validation.invalidYear"),
  firstRegistration: optionalDate,
  fuel: z.preprocess(emptyToNull, z.enum(VEHICLE_FUELS).nullable().optional()),
  engine: optionalText(60),
  powerKw: optionalInt(0, 2000, "vehicles.validation.invalidPower"),
  transmission: z.preprocess(emptyToNull, z.enum(VEHICLE_TRANSMISSIONS).nullable().optional()),
  colour: optionalText(40),
  mileageKm: optionalKm,
  driverName: optionalText(120),
  driverPhone: optionalText(40),
  billingClientId: optionalContact,
  leasingCompanyId: optionalContact,
  insurerId: optionalContact,
  insurancePolicyNumber: optionalText(60),
  notes: optionalText(2000),
  customFields: z.record(z.string(), z.unknown()).optional(),
};

export const createVehicleSchema = z
  .object({
    clientId: objectId,
    ...vehicleFields,
    /** Optional first reminders (requirements §3: next technical inspection / maintenance), created with the vehicle. */
    nextInspectionDate: optionalDate,
    nextServiceDate: optionalDate,
  })
  .strip();

export const updateVehicleSchema = z
  .object({ ...vehicleFields, plate: vehicleFields.plate.optional() })
  .partial()
  .strip()
  .refine((value) => Object.keys(value).length > 0, "validation.updateAtLeastOneField");

/** GET /api/vehicles/lookup: an active vehicle with this plate or VIN (duplicate check before saving). */
export const vehicleLookupQuerySchema = z
  .object({
    plate: z.string().trim().max(20).optional(),
    vin: z.string().trim().max(17).optional(),
    exceptId: objectId.optional(),
  })
  .strip();

export const vehicleListQuerySchema = z
  .object({
    clientId: objectId.optional(),
    /** Vehicles where this contact is the insurer, the leasing company or the billing customer (contact 360°). */
    contactId: objectId.optional(),
    q: z.string().trim().max(80).optional(),
    archived: z.enum(["true", "false"]).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strip();

const reminderFields = {
  kind: z.enum(VEHICLE_REMINDER_KINDS, { message: "vehicles.validation.invalidReminderKind" }),
  label: optionalText(120),
  dueDate: z.coerce.date({ message: "vehicles.validation.dueDateRequired" }),
  dueMileageKm: optionalKm,
  intervalMonths: z.preprocess(emptyToNull, z.coerce.number().int().min(1, "vehicles.validation.invalidInterval").max(120, "vehicles.validation.invalidInterval").nullable().optional()),
  intervalKm: z.preprocess(emptyToNull, z.coerce.number().int().min(100, "vehicles.validation.invalidInterval").max(500000, "vehicles.validation.invalidInterval").nullable().optional()),
  leadDays: z.preprocess(emptyToNull, z.coerce.number().int().min(0).max(90).nullable().optional()),
  notifyCustomer: z.boolean().optional(),
  notes: optionalText(1000),
};

export const createVehicleReminderSchema = z.object(reminderFields).strip();

export const updateVehicleReminderSchema = z
  .object({
    ...reminderFields,
    kind: reminderFields.kind.optional(),
    dueDate: reminderFields.dueDate.optional(),
    /** "complete": done (creates the next one when recurring); "cancel": no longer relevant; "reopen". */
    action: z.enum(["complete", "cancel", "reopen"]).optional(),
    completedMileageKm: optionalKm,
  })
  .strip()
  .refine((value) => Object.keys(value).length > 0, "validation.updateAtLeastOneField");

/** The vehicle picked on a quote, an invoice or a repair order, with the mileage read at that time. */
export const vehicleLinkInputSchema = {
  vehicleId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  vehicleMileageKm: optionalKm,
};

export type CreateVehicleInput = z.infer<typeof createVehicleSchema>;
export type UpdateVehicleInput = z.infer<typeof updateVehicleSchema>;
export type CreateVehicleReminderInput = z.infer<typeof createVehicleReminderSchema>;
export type UpdateVehicleReminderInput = z.infer<typeof updateVehicleReminderSchema>;

/** PUT /api/vehicles/maintenance-presets: the garage's own intervals, at most one per reminder type. */
export const maintenancePresetsSchema = z
  .object({
    presets: z
      .array(
        z
          .object({
            kind: reminderFields.kind,
            intervalMonths: reminderFields.intervalMonths,
            intervalKm: reminderFields.intervalKm,
            leadDays: reminderFields.leadDays,
            notifyCustomer: z.boolean().optional(),
          })
          .strip()
      )
      .max(VEHICLE_REMINDER_KINDS.length)
      .refine((presets) => new Set(presets.map((preset) => preset.kind)).size === presets.length, "vehicles.validation.duplicatePreset"),
  })
  .strip();

export type MaintenancePresetsInput = z.infer<typeof maintenancePresetsSchema>;
