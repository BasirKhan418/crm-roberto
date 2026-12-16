/**
 * Garage sector (automotive requirements §6): vehicle reception report validators. Messages are i18n keys.
 * The draft is saved as a whole (PUT): every field optional, null clears it.
 */
import { z } from "zod";

import {
  RECEPTION_ACCESSORIES,
  RECEPTION_DAMAGE_KINDS,
  RECEPTION_DAMAGES_MAX,
  RECEPTION_TEXT_MAX,
  RECEPTION_WARNING_LIGHTS,
  RECEPTION_ZONES,
} from "@/lib/garage/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "garage.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, "garage.validation.textTooLong").nullable().optional());
const date = z.preprocess(emptyToNull, z.coerce.date({ message: "garage.validation.invalidDate" }).nullable().optional());
const int = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === "" ? null : value),
    z.number({ message: "garage.validation.invalidNumber" }).int("garage.validation.invalidNumber").min(min, "garage.validation.invalidNumber").max(max, "garage.validation.invalidNumber").nullable().optional()
  );

const damageSchema = z
  .object({
    zone: z.enum(RECEPTION_ZONES),
    kind: z.enum(RECEPTION_DAMAGE_KINDS).default("scratch"),
    description: text(500),
    mediaIds: z.array(objectId).max(20).optional(),
  })
  .strip();

export const receptionDraftSchema = z
  .object({
    arrivalAt: date,
    mileageKm: int(0, 5_000_000),
    fuelEighths: int(0, 8),
    batteryPercent: int(0, 100),
    warningLights: z.array(z.enum(RECEPTION_WARNING_LIGHTS)).max(RECEPTION_WARNING_LIGHTS.length).optional(),
    reportedIssues: text(RECEPTION_TEXT_MAX),
    requestedServices: text(RECEPTION_TEXT_MAX),
    damages: z.array(damageSchema).max(RECEPTION_DAMAGES_MAX, "garage.validation.tooManyDamages").optional(),
    accessories: z.array(z.enum(RECEPTION_ACCESSORIES)).max(RECEPTION_ACCESSORIES.length).optional(),
    belongings: text(1000),
    keysCount: int(0, 20),
    keysLocation: text(200),
    expectedPickupAt: date,
    notes: text(RECEPTION_TEXT_MAX),
  })
  .strip();

export const receptionSignSchema = z
  .object({
    signerName: z.string({ message: "garage.validation.signerRequired" }).trim().min(1, "garage.validation.signerRequired").max(200),
    signerEmail: z.preprocess(emptyToNull, z.string().trim().toLowerCase().email("garage.validation.invalidEmail").max(320).nullable().optional()),
    signatureDataUrl: z.string({ message: "garage.validation.signatureRequired" }).min(1, "garage.validation.signatureRequired").max(500_000),
  })
  .strip();

export type ReceptionDraftInput = z.infer<typeof receptionDraftSchema>;
export type ReceptionSignInput = z.infer<typeof receptionSignSchema>;
