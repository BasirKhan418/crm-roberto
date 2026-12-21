/** Client spec 21 Dec 2026 §3.5 — site sheet: manual send and the evening-before schedule. */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { SEND_CC_MAX } from "@/lib/send/recipients";

export const sendSiteSheetSchema = z
  .object({
    to: z.string().trim().min(1, i18nKey("sendDialog.errors.toRequired")).max(254),
    cc: z.array(z.string().trim().max(254)).max(SEND_CC_MAX, i18nKey("sendDialog.errors.tooMany")).default([]),
    subject: z.string().trim().max(300, i18nKey("siteSheet.validation.textTooLong")).nullable().optional(),
    message: z.string().trim().max(10000, i18nKey("siteSheet.validation.textTooLong")).nullable().optional(),
  })
  .strip();
export type SendSiteSheetInput = z.infer<typeof sendSiteSheetSchema>;

export const siteSheetSettingsSchema = z
  .object({
    enabled: z.boolean(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, i18nKey("siteSheet.validation.invalidTime")).default("16:00"),
  })
  .strip();
export type SiteSheetSettingsInput = z.infer<typeof siteSheetSettingsSchema>;
