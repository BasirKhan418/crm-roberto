/**
 * Garage sector (automotive requirements §5, §7): workshop resources, the availability query and the repair-order
 * block of a project. Messages are i18n keys.
 */
import { z } from "zod";

import { FLEET_ASSIGNED_MAX, FLEET_DEADLINE_KINDS, FLEET_DEADLINES_MAX, FLEET_INTERVAL_MONTHS_MAX, FLEET_LEAD_DAYS_DEFAULT, FLEET_LEAD_DAYS_MAX, FLEET_STATUSES } from "@/lib/fleet/constants";
import { REPAIR_PRIORITIES, WORKSHOP_RESOURCE_KINDS } from "@/lib/garage/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "garage.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const nullableText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());
const nullableDate = z.preprocess(emptyToNull, z.coerce.date({ message: "garage.validation.invalidDate" }).nullable().optional());

const fleetDeadlineSchema = z
  .object({
    _id: z.preprocess(emptyToNull, objectId.nullable().optional()),
    kind: z.enum(FLEET_DEADLINE_KINDS, { message: "fleet.validation.invalidKind" }),
    label: nullableText(80),
    dueDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "fleet.validation.invalidDate").refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "fleet.validation.invalidDate"),
    leadDays: z.coerce.number().int().min(0).max(FLEET_LEAD_DAYS_MAX).default(FLEET_LEAD_DAYS_DEFAULT),
    intervalMonths: z.coerce.number().int().min(0).max(FLEET_INTERVAL_MONTHS_MAX).default(0),
    notes: nullableText(500),
  })
  .strip();
export type FleetDeadlineInput = z.infer<typeof fleetDeadlineSchema>;

export const workshopResourceSchema = z
  .object({
    name: z.string({ message: "garage.validation.nameRequired" }).trim().min(1, "garage.validation.nameRequired").max(80),
    kind: z.enum(WORKSHOP_RESOURCE_KINDS).default("bay"),
    notes: nullableText(500),
    order: z.coerce.number().int().min(0).max(10_000).optional(),
    // Universal Planning spec (18 Dec 2026): inventory number / plate and department.
    reference: nullableText(60),
    departmentKey: z.preprocess(emptyToNull, z.string().trim().max(40).regex(/^[a-z0-9_:-]+$/).nullable().optional()),
    // Fleet & equipment (client request 18 Dec 2026).
    status: z.enum(FLEET_STATUSES).optional(),
    location: nullableText(120),
    brand: nullableText(60),
    model: nullableText(60),
    assignedUserIds: z.array(objectId).max(FLEET_ASSIGNED_MAX, "fleet.validation.tooMany").optional(),
    deadlines: z.array(fleetDeadlineSchema).max(FLEET_DEADLINES_MAX, "fleet.validation.tooMany").optional(),
  })
  .strip();

export const updateWorkshopResourceSchema = workshopResourceSchema.partial().extend({ kind: z.enum(WORKSHOP_RESOURCE_KINDS).optional() }).strip();

export const workshopAvailabilityQuerySchema = z
  .object({
    from: z.coerce.date({ message: "garage.validation.invalidDate" }),
    to: z.coerce.date({ message: "garage.validation.invalidDate" }),
    exceptProjectId: objectId.optional(),
    exceptEventId: objectId.optional(),
  })
  .strip()
  .refine((value) => value.to.getTime() >= value.from.getTime(), { path: ["to"], message: "garage.validation.endBeforeStart" })
  .refine((value) => value.to.getTime() - value.from.getTime() <= 62 * 24 * 60 * 60 * 1000, { path: ["to"], message: "garage.validation.rangeTooLong" });

/** GET /api/workshop/board?from=&to= (at most 31 days). */
export const workshopBoardQuerySchema = z
  .object({ from: z.coerce.date({ message: "garage.validation.invalidDate" }), to: z.coerce.date({ message: "garage.validation.invalidDate" }) })
  .strip()
  .refine((value) => value.to.getTime() > value.from.getTime(), { path: ["to"], message: "garage.validation.endBeforeStart" })
  .refine((value) => value.to.getTime() - value.from.getTime() <= 31 * 24 * 60 * 60 * 1000, { path: ["to"], message: "garage.validation.rangeTooLong" });

/** The repair-order block of a project (create / update; every field optional, update merges). */
export const repairOrderInputSchema = z
  .object({
    priority: z.enum(REPAIR_PRIORITIES).optional(),
    diagnosis: nullableText(5000),
    arrivalAt: nullableDate,
    expectedCompletionAt: nullableDate,
    pickupAt: nullableDate,
    resourceId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.arrivalAt && value.expectedCompletionAt && value.arrivalAt.getTime() > value.expectedCompletionAt.getTime()) {
      context.addIssue({ code: "custom", path: ["expectedCompletionAt"], message: "garage.validation.endBeforeStart" });
    }
  });

export type WorkshopResourceInput = z.infer<typeof workshopResourceSchema>;
export type RepairOrderInput = z.infer<typeof repairOrderInputSchema>;

// ── Fleet & equipment: documents and photos of a resource ───────────────────

const fileName = z.string({ message: "documents.validation.fileNameRequired" }).trim().min(1, "documents.validation.fileNameRequired").max(255, "documents.validation.fileNameTooLong");
const mimeType = z.string({ message: "documents.validation.mimeTypeRequired" }).trim().toLowerCase().min(1, "documents.validation.mimeTypeRequired").max(255);

export const fleetUploadUrlSchema = z
  .object({ fileName, mimeType, size: z.coerce.number({ message: "documents.validation.sizeRequired" }).int().positive("documents.validation.sizeRequired") })
  .strip();

export const fleetDocumentSchema = z
  .object({
    storageKey: z.string({ message: "documents.validation.storageKeyRequired" }).trim().min(1, "documents.validation.storageKeyRequired").max(1024),
    fileName: fileName.optional(),
    mimeType: mimeType.optional(),
    name: nullableText(200),
  })
  .strip();
