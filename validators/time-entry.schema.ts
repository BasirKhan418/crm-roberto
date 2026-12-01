/**
 * M03/B6: time-entry validators (API + forms). Messages are i18n keys (time.validation.*).
 * companyId, createdBy, costRateSnapshot and deletedAt are never accepted (stripped).
 * The "not in the future" rule needs "today" in Europe/Luxembourg and is checked in the repository.
 */
import { z } from "zod";

import { isQuarterHours, isValidDayString, MAX_DAY_HOURS, MIN_ENTRY_HOURS } from "@/lib/time-entries/rules";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "time.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);

/** Calendar day "YYYY-MM-DD" (stored as 00:00 UTC). */
export const dayString = z
  .string({ message: "time.validation.invalidDate" })
  .trim()
  .refine(isValidDayString, "time.validation.invalidDate");

const hours = z.coerce
  .number({ message: "time.validation.invalidHours" })
  .min(MIN_ENTRY_HOURS, "time.validation.invalidHours")
  .max(MAX_DAY_HOURS, "time.validation.invalidHours")
  .refine(isQuarterHours, "time.validation.quarterHours");

const note = z.preprocess(emptyToNull, z.string().trim().max(500, "time.validation.noteTooLong").nullable().optional());

/** POST /api/time-entries. `userId` other than the caller needs projects:manage. */
export const createTimeEntrySchema = z
  .object({
    projectId: objectId,
    taskId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    userId: objectId.optional(),
    date: dayString,
    hours,
    note,
    billable: z.boolean().optional(),
  })
  .strip();

/** PATCH /api/time-entries/[id]: the project and the person are fixed once created. */
export const updateTimeEntrySchema = z
  .object({
    taskId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    date: dayString.optional(),
    hours: hours.optional(),
    note,
    billable: z.boolean().optional(),
  })
  .strip()
  .refine((data) => Object.values(data).some((value) => value !== undefined), { message: "time.validation.nothingToUpdate" });

/** GET /api/time-entries. `userId=me` (default for callers without projects:manage) or a user id. */
export const timeEntryListQuerySchema = z
  .object({
    projectId: objectId.optional(),
    userId: z.union([z.literal("me"), objectId]).optional(),
    from: dayString.optional(),
    to: dayString.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip()
  .refine((data) => !data.from || !data.to || data.from <= data.to, { message: "time.validation.invalidRange", path: ["to"] });

export type CreateTimeEntryInput = z.infer<typeof createTimeEntrySchema>;
export type UpdateTimeEntryInput = z.infer<typeof updateTimeEntrySchema>;
export type TimeEntryListQuery = z.infer<typeof timeEntryListQuerySchema>;
