/**
 * Garage sector (automotive requirements §5, §7): workshop resources, the availability query and the repair-order
 * block of a project. Messages are i18n keys.
 */
import { z } from "zod";

import { REPAIR_PRIORITIES, WORKSHOP_RESOURCE_KINDS } from "@/lib/garage/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "garage.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const nullableText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());
const nullableDate = z.preprocess(emptyToNull, z.coerce.date({ message: "garage.validation.invalidDate" }).nullable().optional());

export const workshopResourceSchema = z
  .object({
    name: z.string({ message: "garage.validation.nameRequired" }).trim().min(1, "garage.validation.nameRequired").max(80),
    kind: z.enum(WORKSHOP_RESOURCE_KINDS).default("bay"),
    notes: nullableText(500),
    order: z.coerce.number().int().min(0).max(10_000).optional(),
  })
  .strip();

export const updateWorkshopResourceSchema = workshopResourceSchema.partial().strip();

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
