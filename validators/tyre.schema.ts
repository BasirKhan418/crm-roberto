/**
 * Garage sector, phase 4 slice 1 (automotive requirements §12): tyre set validators. Messages are i18n keys
 * (garage.tyres.validation.*). companyId, number, status, history… are never accepted (stripped).
 */
import { z } from "zod";

import { normalizeTyreSize, TYRE_ACTIONS, TYRE_CONDITIONS, TYRE_QUANTITY_MAX, TYRE_SEASONS, TYRE_SET_STATUSES } from "@/lib/garage/tyres";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "garage.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, "garage.validation.textTooLong").nullable().optional());
const nullableId = z.preprocess(emptyToNull, objectId.nullable().optional());
const km = z.preprocess(emptyToNull, z.coerce.number({ message: "garage.validation.invalidNumber" }).int("garage.validation.invalidNumber").min(0, "garage.validation.invalidNumber").max(2_000_000, "garage.validation.invalidNumber").nullable().optional());
const treadDepths = z
  .array(z.coerce.number({ message: "garage.tyres.validation.treadInvalid" }).min(0, "garage.tyres.validation.treadInvalid").max(25, "garage.tyres.validation.treadInvalid"))
  .max(TYRE_QUANTITY_MAX, "garage.tyres.validation.treadInvalid")
  .transform((values) => values.map((value) => Math.round(value * 10) / 10));
/** Loose size input → "205/55 R16"; anything that does not read as a size is refused. */
const size = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .max(30, "garage.validation.textTooLong")
    .transform((value, context) => {
      const normalized = normalizeTyreSize(value);
      if (!normalized) context.addIssue({ code: "custom", message: "garage.tyres.validation.sizeInvalid" });
      return normalized ?? value;
    })
    .nullable()
    .optional()
);
const location = z.preprocess(emptyToNull, z.string().trim().toUpperCase().max(40, "garage.validation.textTooLong").nullable().optional());
const cents = z.preprocess(emptyToNull, z.coerce.number({ message: "garage.validation.invalidNumber" }).int("garage.validation.invalidNumber").min(0, "garage.validation.invalidNumber").max(10_000_000, "garage.validation.invalidNumber").nullable().optional());

const fields = {
  season: z.enum(TYRE_SEASONS, { message: "garage.tyres.validation.seasonRequired" }),
  brand: text(60),
  model: text(80),
  size,
  loadSpeedIndex: z.preprocess(emptyToNull, z.string().trim().toUpperCase().max(12, "garage.validation.textTooLong").nullable().optional()),
  quantity: z.coerce.number({ message: "garage.tyres.validation.quantityInvalid" }).int("garage.tyres.validation.quantityInvalid").min(1, "garage.tyres.validation.quantityInvalid").max(TYRE_QUANTITY_MAX, "garage.tyres.validation.quantityInvalid").optional(),
  withRims: z.boolean().optional(),
  condition: z.enum(TYRE_CONDITIONS, { message: "garage.tyres.validation.conditionInvalid" }).optional(),
  treadDepthsMm: treadDepths.optional(),
  dot: text(20),
  storageFeeCents: cents,
  notes: text(2000),
};

/** POST /api/tyres: a set of a customer (and vehicle), stored at once (location) or mounted on the vehicle. */
export const createTyreSetSchema = z
  .object({
    ...fields,
    clientId: objectId,
    vehicleId: nullableId,
    status: z.enum(["stored", "mounted"], { message: "garage.tyres.validation.statusInvalid" }).default("stored"),
    location,
  })
  .strip();
export type CreateTyreSetInput = z.infer<typeof createTyreSetSchema>;

/** PATCH /api/tyres/[id]: details; the vehicle may change (same customer); status only through actions. */
export const updateTyreSetSchema = z
  .object({ ...fields, season: fields.season.optional(), vehicleId: nullableId, location })
  .strip()
  .refine((value) => Object.keys(value).length > 0, { message: "garage.validation.nothingToUpdate" });
export type UpdateTyreSetInput = z.infer<typeof updateTyreSetSchema>;

/** POST /api/tyres/[id]/actions: store / mount / return / dispose / inspect. */
export const tyreActionSchema = z
  .object({
    action: z.enum(TYRE_ACTIONS, { message: "garage.tyres.validation.actionInvalid" }),
    location,
    mileageKm: km,
    projectId: nullableId,
    treadDepthsMm: treadDepths.optional(),
    condition: z.enum(TYRE_CONDITIONS).optional(),
    note: text(1000),
    /** On store: the next seasonal swap, as a "tyres" reminder on the vehicle. */
    reminderDate: z.preprocess(emptyToNull, z.coerce.date({ message: "garage.validation.invalidDate" }).nullable().optional()),
    notifyCustomer: z.boolean().optional(),
  })
  .strip()
  .refine((value) => value.action !== "store" || Boolean(value.location), { path: ["location"], message: "garage.tyres.validation.locationRequired" });
export type TyreActionInput = z.infer<typeof tyreActionSchema>;

/** POST /api/tyres/swap: seasonal swap on a vehicle: mount one stored set and store the mounted one. */
export const tyreSwapSchema = z
  .object({
    vehicleId: objectId,
    mountId: objectId,
    /** Where the removed set goes (required when a set is mounted). */
    location,
    mileageKm: km,
    projectId: nullableId,
    treadDepthsMm: treadDepths.optional(),
    reminderDate: z.preprocess(emptyToNull, z.coerce.date({ message: "garage.validation.invalidDate" }).nullable().optional()),
    notifyCustomer: z.boolean().optional(),
  })
  .strip();
export type TyreSwapInput = z.infer<typeof tyreSwapSchema>;

export const tyreListQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    status: z.enum([...TYRE_SET_STATUSES, "active"] as [string, ...string[]]).optional(),
    season: z.enum(TYRE_SEASONS).optional(),
    vehicleId: objectId.optional(),
    clientId: objectId.optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strip();
export type TyreListQuery = z.infer<typeof tyreListQuerySchema>;
