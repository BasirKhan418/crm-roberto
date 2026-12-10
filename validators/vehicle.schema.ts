/**
 * Garage sector: vehicle and maintenance reminder payloads. Messages are i18n keys (vehicles.validation.*).
 */
import { z } from "zod";

import { VEHICLE_FUELS, VEHICLE_REMINDER_KINDS, isPlausibleVin } from "@/lib/vehicles/format";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "vehicles.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const optionalText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, "vehicles.validation.tooLong").nullable().optional());
const optionalDate = z.preprocess(emptyToNull, z.coerce.date({ message: "vehicles.validation.invalidDate" }).nullable().optional());
const optionalKm = z.preprocess(
  (value) => (value === "" || value === undefined ? undefined : value === null ? null : typeof value === "string" ? Number(value.replace(/[\s  .]/g, "")) : value),
  z.number({ message: "vehicles.validation.invalidMileage" }).int("vehicles.validation.invalidMileage").min(0, "vehicles.validation.invalidMileage").max(3_000_000, "vehicles.validation.invalidMileage").nullable().optional()
);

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
  firstRegistration: optionalDate,
  fuel: z.preprocess(emptyToNull, z.enum(VEHICLE_FUELS).nullable().optional()),
  mileageKm: optionalKm,
  notes: optionalText(2000),
};

export const createVehicleSchema = z.object({ clientId: objectId, ...vehicleFields }).strip();

export const updateVehicleSchema = z
  .object({ ...vehicleFields, plate: vehicleFields.plate.optional() })
  .partial()
  .strip()
  .refine((value) => Object.keys(value).length > 0, "validation.updateAtLeastOneField");

export const vehicleListQuerySchema = z
  .object({
    clientId: objectId.optional(),
    q: z.string().trim().max(60).optional(),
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
