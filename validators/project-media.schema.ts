/**
 * M06/B5: project media + project timeline validators. Messages are i18n keys (projectMedia.validation.*).
 * companyId, projectId, uploadedBy, processingStatus, original / display / thumbnail and deletedAt are never accepted
 * from a body (unknown keys are stripped).
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import {
  PROJECT_MEDIA_CATEGORIES,
  PROJECT_MEDIA_COMMENT_MAX,
  PROJECT_MEDIA_KINDS,
  PROJECT_MEDIA_PHASES,
  PROJECT_MEDIA_TITLE_MAX,
} from "@/lib/media/constants";
import { isDayString } from "@/lib/planning/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("projectMedia.validation.invalidId"));
const emptyToUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);
const emptyToNull = (value: unknown) => (value === "" ? null : value);

const kind = z.enum(PROJECT_MEDIA_KINDS, { message: i18nKey("projectMedia.validation.invalidKind") });
const fileKind = z.enum(["photo", "video", "document"], { message: i18nKey("projectMedia.validation.invalidKind") });
const phase = z.enum(PROJECT_MEDIA_PHASES, { message: i18nKey("projectMedia.validation.invalidPhase") });
const category = z.enum(PROJECT_MEDIA_CATEGORIES, { message: i18nKey("projectMedia.validation.invalidCategory") });
const title = z.preprocess(
  emptyToNull,
  z.string().trim().max(PROJECT_MEDIA_TITLE_MAX, i18nKey("projectMedia.validation.titleTooLong")).nullable().optional()
);
const comment = z.preprocess(
  emptyToNull,
  z.string().trim().max(PROJECT_MEDIA_COMMENT_MAX, i18nKey("projectMedia.validation.commentTooLong")).nullable().optional()
);

export const mediaPresignSchema = z
  .object({
    fileName: z.string().trim().min(1, i18nKey("projectMedia.validation.fileNameRequired")).max(200, i18nKey("projectMedia.validation.fileNameTooLong")),
    mimeType: z.string().trim().toLowerCase().min(1, i18nKey("projectMedia.validation.fileType")).max(120, i18nKey("projectMedia.validation.fileType")),
    sizeBytes: z.number({ message: i18nKey("projectMedia.validation.fileSize") }).int(i18nKey("projectMedia.validation.fileSize")).positive(i18nKey("projectMedia.validation.fileSize")),
    kind: fileKind,
  })
  .strip();
export type MediaPresignInput = z.infer<typeof mediaPresignSchema>;

const locationHint = z
  .object({
    lat: z.number({ message: i18nKey("projectMedia.validation.invalidLocation") }).min(-90, i18nKey("projectMedia.validation.invalidLocation")).max(90, i18nKey("projectMedia.validation.invalidLocation")),
    lng: z.number({ message: i18nKey("projectMedia.validation.invalidLocation") }).min(-180, i18nKey("projectMedia.validation.invalidLocation")).max(180, i18nKey("projectMedia.validation.invalidLocation")),
    accuracyM: z.number().min(0, i18nKey("projectMedia.validation.invalidLocation")).max(100_000, i18nKey("projectMedia.validation.invalidLocation")).nullable().optional(),
  })
  .strip();

export const createProjectMediaSchema = z
  .object({
    kind,
    storageKey: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(500, i18nKey("projectMedia.validation.invalidStorageKey")).optional()),
    mediaDraftToken: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(2000, i18nKey("projectMedia.validation.invalidDraftToken")).optional()),
    phase: phase.optional(),
    category: category.optional(),
    workItemId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    title,
    comment,
    /** Device hint only: the EXIF date read by the processor wins. */
    capturedAt: z.preprocess(emptyToUndefined, z.iso.datetime({ offset: true, message: i18nKey("projectMedia.validation.invalidDate") }).optional()),
    /** Device hint only: stored only when CompanySettings.media.keepGps is true; the EXIF position wins. */
    location: z.preprocess(emptyToUndefined, locationHint.optional()),
  })
  .strip()
  .superRefine((value, ctx) => {
    if (value.kind === "comment") {
      if (!value.comment) ctx.addIssue({ code: "custom", path: ["comment"], message: i18nKey("projectMedia.validation.commentRequired") });
      if (value.storageKey !== undefined) ctx.addIssue({ code: "custom", path: ["storageKey"], message: i18nKey("projectMedia.validation.commentHasNoFile") });
      return;
    }
    if (!value.storageKey) ctx.addIssue({ code: "custom", path: ["storageKey"], message: i18nKey("projectMedia.validation.storageKeyRequired") });
    if (!value.mediaDraftToken) ctx.addIssue({ code: "custom", path: ["mediaDraftToken"], message: i18nKey("projectMedia.validation.invalidDraftToken") });
  });
export type CreateProjectMediaInput = z.infer<typeof createProjectMediaSchema>;

export const updateProjectMediaSchema = z
  .object({
    title,
    comment,
    phase: phase.optional(),
    category: category.optional(),
    workItemId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    sharedExternally: z.boolean({ message: i18nKey("projectMedia.validation.invalidBoolean") }).optional(),
  })
  .strip()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: i18nKey("projectMedia.validation.nothingToUpdate"),
    path: ["general"],
  });
export type UpdateProjectMediaInput = z.infer<typeof updateProjectMediaSchema>;

const day = z.string().trim().refine(isDayString, { message: i18nKey("projectMedia.validation.invalidDate") });

export const projectMediaListQuerySchema = z
  .object({
    phase: phase.optional(),
    category: category.optional(),
    kind: kind.optional(),
    workItemId: objectId.optional(),
    from: day.optional(),
    to: day.optional(),
    page: z.coerce.number({ message: i18nKey("projectMedia.validation.invalidPage") }).int(i18nKey("projectMedia.validation.invalidPage")).min(1, i18nKey("projectMedia.validation.invalidPage")).max(100_000, i18nKey("projectMedia.validation.invalidPage")).default(1),
    limit: z.coerce.number({ message: i18nKey("projectMedia.validation.invalidLimit") }).int(i18nKey("projectMedia.validation.invalidLimit")).min(1, i18nKey("projectMedia.validation.invalidLimit")).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip()
  .refine((value) => !value.from || !value.to || value.from <= value.to, { message: i18nKey("projectMedia.validation.invalidRange"), path: ["to"] });
export type ProjectMediaListQuery = z.infer<typeof projectMediaListQuerySchema>;

// Client report 18 Dec 2026 I13: "preview" = the best image that exists now (display rendition, else the original of a
// browser-displayable photo), served inline: a photo is visible even before / without the processing worker.
export const MEDIA_FILE_VARIANTS = ["original", "display", "thumb", "preview"] as const;
export type MediaFileVariant = (typeof MEDIA_FILE_VARIANTS)[number];
export const mediaFileQuerySchema = z
  .object({ variant: z.enum(MEDIA_FILE_VARIANTS, { message: i18nKey("projectMedia.validation.invalidVariant") }).default("original") })
  .strip();

export const timelineQuerySchema = z
  .object({
    cursor: z.string().trim().max(200, i18nKey("projectMedia.validation.invalidCursor")).optional(),
    limit: z.coerce.number({ message: i18nKey("projectMedia.validation.invalidLimit") }).int(i18nKey("projectMedia.validation.invalidLimit")).min(1, i18nKey("projectMedia.validation.invalidLimit")).default(30).transform((value) => Math.min(value, 100)),
  })
  .strip();
export type TimelineQuery = z.infer<typeof timelineQuerySchema>;
