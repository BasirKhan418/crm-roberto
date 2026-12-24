/**
 * Client spec 21 Dec 2026 §3.3 — client progress reports: draft edits, the per-project frequency and the send.
 */
import { z } from "zod";

import { CLIENT_REPORT_EVERY_DAYS_MAX, CLIENT_REPORT_FREQUENCIES, CLIENT_REPORT_PHOTOS_MAX } from "@/lib/client-reports/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { SEND_CC_MAX } from "@/lib/send/recipients";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("clientReports.validation.invalidId"));
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, i18nKey("clientReports.validation.textTooLong")).nullable());
const percent = z.number({ message: i18nKey("clientReports.validation.invalidPercent") }).min(0, i18nKey("clientReports.validation.invalidPercent")).max(1000, i18nKey("clientReports.validation.invalidPercent"));
const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, i18nKey("clientReports.validation.invalidDate"));

export const updateClientReportSchema = z
  .object({
    message: text(10000).optional(),
    reservations: text(4000).optional(),
    weatherStopDays: z.number({ message: i18nKey("clientReports.validation.invalidDays") }).int(i18nKey("clientReports.validation.invalidDays")).min(0, i18nKey("clientReports.validation.invalidDays")).max(3650, i18nKey("clientReports.validation.invalidDays")).optional(),
    globalPercent: percent.optional(),
    sections: z.array(z.object({ label: z.string().trim().min(1).max(300), percent }).strip()).max(2000).optional(),
    photoIds: z.array(objectId).max(CLIENT_REPORT_PHOTOS_MAX, i18nKey("clientReports.validation.tooManyPhotos")).optional(),
    extraWorks: z.array(z.object({ amendmentId: objectId.nullable().optional(), title: z.string().trim().min(1).max(300), status: z.string().trim().max(40).nullable().optional() }).strip()).max(50).optional(),
    forecast: z
      .object({
        plannedEnd: z.preprocess(emptyToNull, dayString.nullable()),
        lateDays: z.number({ message: i18nKey("clientReports.validation.invalidDays") }).int(i18nKey("clientReports.validation.invalidDays")).min(0, i18nKey("clientReports.validation.invalidDays")).max(3650, i18nKey("clientReports.validation.invalidDays")),
      })
      .strip()
      .optional(),
  })
  .strip();
export type UpdateClientReportInput = z.infer<typeof updateClientReportSchema>;

export const clientReportSettingsSchema = z
  .object({
    frequency: z.enum(CLIENT_REPORT_FREQUENCIES, { message: i18nKey("clientReports.validation.invalidFrequency") }),
    everyDays: z.number({ message: i18nKey("clientReports.validation.invalidEveryDays") }).int(i18nKey("clientReports.validation.invalidEveryDays")).min(1, i18nKey("clientReports.validation.invalidEveryDays")).max(CLIENT_REPORT_EVERY_DAYS_MAX, i18nKey("clientReports.validation.invalidEveryDays")).nullable().optional(),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.frequency === "custom" && !value.everyDays) context.addIssue({ code: "custom", path: ["everyDays"], message: i18nKey("clientReports.validation.invalidEveryDays") });
  });
export type ClientReportSettingsInput = z.infer<typeof clientReportSettingsSchema>;

export const sendClientReportSchema = z
  .object({
    to: z.string().trim().min(1, i18nKey("sendDialog.errors.toRequired")).max(254),
    cc: z.array(z.string().trim().max(254)).max(SEND_CC_MAX, i18nKey("sendDialog.errors.tooMany")).default([]),
    subject: z.string().trim().min(1, i18nKey("clientReports.validation.subjectRequired")).max(300, i18nKey("clientReports.validation.textTooLong")),
    message: z.string().trim().min(1, i18nKey("clientReports.validation.messageRequired")).max(10000, i18nKey("clientReports.validation.textTooLong")),
  })
  .strip();
export type SendClientReportInput = z.infer<typeof sendClientReportSchema>;
