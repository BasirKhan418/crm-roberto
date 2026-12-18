/**
 * M07/B6: completion reports (procès-verbal de réception). Messages are i18n keys (completion.validation.*).
 * Never accepted from a body (unknown keys are stripped): companyId, projectId, clientId, version, supersedesId,
 * status, workSnapshot, amendmentSnapshot, signature.*, sentAt / sentTo, pdfStorageKey / pdfSha256,
 * archivedDocumentIds, createdBy / updatedBy, reservation resolvedAt / resolvedBy / addedBy.
 */
import { z } from "zod";

import { COMPLETION_MEDIA_MAX, COMPLETION_TEXT_MAX, INVOICE_RECIPIENTS_MAX } from "@/lib/construction/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { isDayString } from "@/lib/planning/constants";

export const COMPLETION_RESERVATIONS_MAX = 50;
export const COMPLETION_CUSTOMER_RESERVATIONS_MAX = 20;
export const COMPLETION_RESERVATION_TEXT_MAX = 2000;
export const COMPLETION_RESERVATION_MEDIA_MAX = 10;
export const COMPLETION_SIGNER_NAME_MAX = 200;
export const COMPLETION_REFUSAL_REASON_MAX = 2000;
export const COMPLETION_MESSAGE_MAX = 2000;

const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("completion.validation.invalidId"));
const day = z.string().trim().refine(isDayString, { message: i18nKey("completion.validation.invalidDate") });
const longText = z.preprocess(emptyToNull, z.string().trim().max(COMPLETION_TEXT_MAX, i18nKey("completion.validation.textTooLong")).nullable().optional());
const mediaIds = (max: number) => z.array(objectId).max(max, i18nKey("completion.validation.tooManyPhotos"));
const email = z.string().trim().toLowerCase().email(i18nKey("completion.validation.invalidEmail")).max(320);

const reservationSchema = z
  .object({
    _id: objectId.optional(),
    description: z.string().trim().min(1, i18nKey("completion.validation.reservationRequired")).max(COMPLETION_RESERVATION_TEXT_MAX, i18nKey("completion.validation.textTooLong")),
    mediaIds: mediaIds(COMPLETION_RESERVATION_MEDIA_MAX).optional(),
    dueDate: z.preprocess(emptyToNull, day.nullable().optional()),
  })
  .strip();
export type CompletionReservationInput = z.infer<typeof reservationSchema>;

const reservations = z.array(reservationSchema).max(COMPLETION_RESERVATIONS_MAX, i18nKey("completion.validation.tooManyReservations"));

export const createCompletionReportSchema = z
  .object({
    completionDate: day.optional(),
    summary: longText,
  })
  .strip();
export type CreateCompletionReportInput = z.infer<typeof createCompletionReportSchema>;

/** Draft only. `mediaIds` / `reservations` replace the whole list. */
export const updateCompletionReportSchema = z
  .object({
    completionDate: day.optional(),
    summary: longText,
    mediaIds: mediaIds(COMPLETION_MEDIA_MAX).optional(),
    reservations: reservations.optional(),
    customerComments: longText,
    /** true = re-read the work items and accepted amendments into the snapshots (draft only). */
    refreshSnapshot: z.boolean().optional(),
    /** Garage sector (§14): final mileage, test drive and recommendations; merged into the stored block. */
    garage: z
      .object({
        finalMileageKm: z.preprocess((value) => (value === "" ? null : value), z.number().int(i18nKey("garage.validation.invalidNumber")).min(0, i18nKey("garage.validation.invalidNumber")).max(5_000_000, i18nKey("garage.validation.invalidNumber")).nullable().optional()),
        testDrive: z.boolean().nullable().optional(),
        keysHandedOver: z.boolean().nullable().optional(),
        testDriveNotes: z.preprocess(emptyToNull, z.string().trim().max(2000, i18nKey("completion.validation.textTooLong")).nullable().optional()),
        recommendations: longText,
      })
      .strip()
      .optional(),
  })
  .strip();
export type UpdateCompletionReportInput = z.infer<typeof updateCompletionReportSchema>;

const signerName = z.string().trim().min(1, i18nKey("completion.validation.signerNameRequired")).max(COMPLETION_SIGNER_NAME_MAX, i18nKey("completion.validation.textTooLong"));
// The data URL is checked by parseSignatureDataUrl (400 invalid signature); here only its type and an upper bound.
const signatureDataUrl = z.string({ message: i18nKey("completion.public.invalidSignature") }).max(450_000, i18nKey("completion.public.invalidSignature"));

export const signOnsiteSchema = z
  .object({
    signerName,
    signerEmail: z.preprocess(emptyToNull, email.nullable().optional()),
    signatureDataUrl,
    customerComments: longText,
    reservations: reservations.optional(),
    geo: z
      .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
      .strip()
      .nullable()
      .optional(),
  })
  .strip();
export type SignOnsiteInput = z.infer<typeof signOnsiteSchema>;

export const sendRemoteSchema = z
  .object({
    recipients: z.array(email).min(1, i18nKey("completion.validation.recipientsRequired")).max(INVOICE_RECIPIENTS_MAX, i18nKey("completion.validation.tooManyRecipients")).optional(),
    message: z.preprocess(emptyToNull, z.string().trim().max(COMPLETION_MESSAGE_MAX, i18nKey("completion.validation.textTooLong")).nullable().optional()),
  })
  .strip();
export type SendRemoteInput = z.infer<typeof sendRemoteSchema>;

export const publicSignSchema = z
  .object({
    signerName,
    signatureDataUrl,
    customerComments: longText,
    reservations: z
      .array(z.object({ description: z.string().trim().min(1, i18nKey("completion.validation.reservationRequired")).max(COMPLETION_RESERVATION_TEXT_MAX, i18nKey("completion.validation.textTooLong")) }).strip())
      .max(COMPLETION_CUSTOMER_RESERVATIONS_MAX, i18nKey("completion.validation.tooManyReservations"))
      .optional(),
  })
  .strip();
export type PublicSignInput = z.infer<typeof publicSignSchema>;

export const publicRefuseSchema = z
  .object({
    reason: z.string().trim().min(1, i18nKey("completion.validation.reasonRequired")).max(COMPLETION_REFUSAL_REASON_MAX, i18nKey("completion.validation.textTooLong")),
  })
  .strip();
export type PublicRefuseInput = z.infer<typeof publicRefuseSchema>;
