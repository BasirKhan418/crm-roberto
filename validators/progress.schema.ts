/**
 * M07/B3: progress entries (API + forms). Messages are i18n keys (progress.validation.*).
 * Never accepted from a body: companyId, projectId (path), cumulative / previous quantities, isCorrection, overrun,
 * recordedBy (computed server-side by normaliseProgress, lib/construction/project-finance.ts). Unknown keys are
 * stripped. Values accept a number or a decimal string with a comma ("12,5"), as typed on a phone.
 */
import { z } from "zod";

import { PROGRESS_BATCH_MAX, PROGRESS_MODES, PROGRESS_NOTE_MAX } from "@/lib/construction/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { isDayString } from "@/lib/planning/constants";

export const PROGRESS_MEDIA_MAX = 20;

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("progress.validation.invalidId"));
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);

/** "12,5" → 12.5; numbers pass through; anything else is left for the number check to refuse. */
function decimal(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return value;
  return Number(text);
}

export const progressModeSchema = z.enum(PROGRESS_MODES, { message: i18nKey("progress.validation.invalidMode") });
export const progressValueSchema = z.preprocess(
  decimal,
  z.number({ message: i18nKey("progress.validation.invalidValue") }).finite(i18nKey("progress.validation.invalidValue")).max(1_000_000_000, i18nKey("progress.validation.invalidValue"))
);

/** A Luxembourg day "YYYY-MM-DD" or an ISO instant with an offset. Resolved to a Date by the repository. */
export const recordedAtSchema = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .refine((value) => isDayString(value) || (/^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value))), { message: i18nKey("progress.validation.invalidDate") })
    .nullable()
    .optional()
);

const note = z.preprocess(emptyToNull, z.string().trim().max(PROGRESS_NOTE_MAX, i18nKey("progress.validation.noteTooLong")).nullable().optional());

export const recordProgressSchema = z
  .object({
    mode: progressModeSchema,
    value: progressValueSchema,
    recordedAt: recordedAtSchema,
    note,
    mediaIds: z.array(objectId).max(PROGRESS_MEDIA_MAX, i18nKey("progress.validation.tooManyMedia")).optional(),
  })
  .strip();
export type RecordProgressInput = z.infer<typeof recordProgressSchema>;

export const batchProgressSchema = z
  .object({
    entries: z
      .array(z.object({ workItemId: objectId, mode: progressModeSchema, value: progressValueSchema }).strip())
      .min(1, i18nKey("progress.validation.entriesRequired"))
      .max(PROGRESS_BATCH_MAX, i18nKey("progress.validation.tooManyEntries"))
      .superRefine((entries, context) => {
        const seen = new Set<string>();
        entries.forEach((entry, index) => {
          const key = entry.workItemId.toLowerCase();
          if (seen.has(key)) context.addIssue({ code: "custom", path: [index, "workItemId"], message: i18nKey("progress.validation.duplicateWorkItem") });
          seen.add(key);
        });
      }),
    recordedAt: recordedAtSchema,
    note,
  })
  .strip();
export type BatchProgressInput = z.infer<typeof batchProgressSchema>;

export const progressHistoryQuerySchema = z
  .object({
    page: z.coerce.number({ message: i18nKey("progress.validation.invalidPage") }).int(i18nKey("progress.validation.invalidPage")).min(1, i18nKey("progress.validation.invalidPage")).max(100_000, i18nKey("progress.validation.invalidPage")).default(1),
    limit: z.coerce.number({ message: i18nKey("progress.validation.invalidLimit") }).int(i18nKey("progress.validation.invalidLimit")).min(1, i18nKey("progress.validation.invalidLimit")).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();
export type ProgressHistoryQuery = z.infer<typeof progressHistoryQuerySchema>;
