/**
 * M05/B3: checklist template and project checklist validators (API + forms). Messages are i18n keys
 * (checklists.validation.*). confirmedBy / confirmedAt / status / completedBy are never accepted from the body.
 */
import { z } from "zod";

import {
  CHECKLIST_CATEGORIES,
  CHECKLIST_LABEL_MAX,
  CHECKLIST_NOTE_MAX,
  CHECKLIST_TEMPLATE_ITEMS_MAX,
  CHECKLIST_TEMPLATE_NAME_MAX,
} from "@/lib/checklists/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { isDayString } from "@/lib/planning/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("checklists.validation.invalidId"));
const day = z.string().trim().refine(isDayString, { message: i18nKey("checklists.validation.invalidDate") });

const templateItemSchema = z
  .object({
    itemId: z.string().trim().min(1).max(80).optional(),
    category: z.enum(CHECKLIST_CATEGORIES, { message: i18nKey("checklists.validation.invalidCategory") }),
    label: z.string().trim().min(1, i18nKey("checklists.validation.labelRequired")).max(CHECKLIST_LABEL_MAX, i18nKey("checklists.validation.labelTooLong")),
    required: z.boolean().optional(),
  })
  .strip();

export const checklistTemplateSchema = z
  .object({
    name: z.string().trim().min(1, i18nKey("checklists.validation.nameRequired")).max(CHECKLIST_TEMPLATE_NAME_MAX, i18nKey("checklists.validation.nameTooLong")),
    items: z.array(templateItemSchema).min(1, i18nKey("checklists.validation.itemsRequired")).max(CHECKLIST_TEMPLATE_ITEMS_MAX, i18nKey("checklists.validation.tooManyItems")),
  })
  .strip();
export type ChecklistTemplateInput = z.infer<typeof checklistTemplateSchema>;

export const updateChecklistTemplateSchema = checklistTemplateSchema.partial().strip();
export type UpdateChecklistTemplateInput = z.infer<typeof updateChecklistTemplateSchema>;

export const createProjectChecklistSchema = z
  .object({
    date: day,
    templateId: z.preprocess((value) => (value === "" ? null : value), objectId.nullable().optional()),
  })
  .strip();
export type CreateProjectChecklistInput = z.infer<typeof createProjectChecklistSchema>;

export const projectChecklistQuerySchema = z.object({ date: day.optional() }).strip();

export const CHECKLIST_PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/heic", "image/webp"] as const;

export const updateChecklistItemSchema = z
  .object({
    confirmed: z.boolean().optional(),
    note: z.preprocess((value) => (value === null ? "" : value), z.string().max(CHECKLIST_NOTE_MAX, i18nKey("checklists.validation.noteTooLong")).optional()),
    /** Accepted for M06 media (kept null until then: the photo goes in `photo`). */
    photoMediaId: z.preprocess((value) => (value === "" ? null : value), objectId.nullable().optional()),
    photo: z
      .object({
        storageKey: z.string().trim().min(1).max(500),
        fileName: z.string().trim().min(1).max(200),
        mimeType: z.enum(CHECKLIST_PHOTO_MIME_TYPES, { message: i18nKey("checklists.validation.photoType") }),
      })
      .strip()
      .nullable()
      .optional(),
  })
  .strip()
  .refine((value) => value.confirmed !== undefined || value.note !== undefined || value.photo !== undefined || value.photoMediaId !== undefined, {
    message: i18nKey("checklists.validation.nothingToUpdate"),
    path: ["confirmed"],
  });
export type UpdateChecklistItemInput = z.infer<typeof updateChecklistItemSchema>;

export const checklistPresignSchema = z
  .object({
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.string().trim().min(1).max(100),
    sizeBytes: z.number().int(),
  })
  .strip();
