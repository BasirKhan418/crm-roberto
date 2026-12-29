/**
 * M05/B2: absence request validators (API + forms). Messages are i18n keys (absences.validation.*).
 * companyId, createdBy, reviewedBy/At and the status are never taken from the body, except status "approved" for a
 * sickness recorded on behalf of someone by a manager (honoured by the repository only in that case).
 */
import { z } from "zod";

import { ABSENCE_MAX_DAYS, ABSENCE_NOTE_MAX, ABSENCE_REASON_MAX, ABSENCE_STATUSES, ABSENCE_TYPES } from "@/lib/absences/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { daySpan, isDayString } from "@/lib/planning/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("absences.validation.invalidId"));
const day = z.string().trim().refine(isDayString, { message: i18nKey("absences.validation.invalidDate") });
const emptyToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

export const ABSENCE_ATTACHMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic"] as const;

export const absenceAttachmentSchema = z
  .object({
    storageKey: z.string().trim().min(1).max(500),
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.enum(ABSENCE_ATTACHMENT_MIME_TYPES, { message: i18nKey("absences.validation.fileType") }),
    sizeBytes: z.number().int().positive().max(10 * 1024 * 1024, i18nKey("absences.validation.fileTooLarge")).optional(),
  })
  .strip();

export const createAbsenceSchema = z
  .object({
    type: z.enum(ABSENCE_TYPES, { message: i18nKey("absences.validation.invalidType") }),
    startDate: day,
    endDate: day,
    halfDayStart: z.boolean().optional(),
    halfDayEnd: z.boolean().optional(),
    reason: z.preprocess((value) => (value === null ? "" : value), z.string().max(ABSENCE_REASON_MAX, i18nKey("absences.validation.reasonTooLong")).optional()),
    attachment: absenceAttachmentSchema.nullable().optional(),
    /** On behalf of another member (absences:manage). */
    userId: z.preprocess(emptyToUndefined, objectId.optional()),
    /** Only "approved" has an effect, for a sickness recorded on behalf by a manager. */
    status: z.preprocess(emptyToUndefined, z.enum(ABSENCE_STATUSES, { message: i18nKey("absences.validation.invalidStatus") }).optional()),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.endDate < value.startDate) {
      context.addIssue({ code: "custom", path: ["endDate"], message: i18nKey("absences.validation.endBeforeStart") });
    } else if (daySpan(value.startDate, value.endDate) > ABSENCE_MAX_DAYS) {
      context.addIssue({ code: "custom", path: ["endDate"], message: i18nKey("absences.validation.rangeTooLong") });
    }
    if (value.startDate === value.endDate && value.halfDayStart && value.halfDayEnd) {
      context.addIssue({ code: "custom", path: ["halfDayEnd"], message: i18nKey("absences.validation.halfDayConflict") });
    }
  });
export type CreateAbsenceInput = z.infer<typeof createAbsenceSchema>;

export const reviewAbsenceSchema = z
  .object({ note: z.preprocess((value) => (value === null ? "" : value), z.string().trim().max(ABSENCE_NOTE_MAX, i18nKey("absences.validation.noteTooLong")).optional()) })
  .strip();

export const ABSENCE_LIST_SCOPES = ["mine", "team"] as const;

export const absenceListQuerySchema = z
  .object({
    scope: z.enum(ABSENCE_LIST_SCOPES, { message: i18nKey("absences.validation.invalidScope") }).default("mine"),
    status: z.preprocess(emptyToUndefined, z.enum(ABSENCE_STATUSES, { message: i18nKey("absences.validation.invalidStatus") }).optional()),
    type: z.preprocess(emptyToUndefined, z.enum(ABSENCE_TYPES, { message: i18nKey("absences.validation.invalidType") }).optional()),
    from: z.preprocess(emptyToUndefined, day.optional()),
    to: z.preprocess(emptyToUndefined, day.optional()),
    userId: z.preprocess(emptyToUndefined, objectId.optional()),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.from && value.to && value.to < value.from) context.addIssue({ code: "custom", path: ["to"], message: i18nKey("absences.validation.endBeforeStart") });
  });
export type AbsenceListQuery = z.infer<typeof absenceListQuerySchema>;

const flag = z.preprocess((value) => value === "true", z.boolean());
/** GET /api/absences/days: the period being typed in the form. */
export const absenceDaysQuerySchema = z
  .object({ startDate: day, endDate: day, halfDayStart: flag, halfDayEnd: flag, userId: z.preprocess(emptyToUndefined, objectId.optional()) })
  .strip()
  .refine((value) => value.endDate >= value.startDate && daySpan(value.startDate, value.endDate) <= ABSENCE_MAX_DAYS, { message: i18nKey("absences.validation.endBeforeStart"), path: ["endDate"] });

export const absencePresignSchema = z
  .object({
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.string().trim().min(1).max(100),
    sizeBytes: z.number().int(),
  })
  .strip();
