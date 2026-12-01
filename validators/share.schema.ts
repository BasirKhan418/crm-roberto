/**
 * M03/B5: share-link validators. Messages are i18n keys (share.validation.*). The token, companyId, downloadCount…
 * are never accepted on create (stripped).
 */
import { z } from "zod";

import { SHARE_DEFAULT_EXPIRY_HOURS, SHARE_MAX_DOWNLOADS, SHARE_MAX_EMAIL_RECIPIENTS, SHARE_MAX_EXPIRY_HOURS, SHARE_RESOURCE_TYPES, SHARE_TOKEN_PATTERN } from "@/lib/share/token";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "share.validation.invalidId");
const resourceType = z.enum(SHARE_RESOURCE_TYPES, { message: "share.validation.invalidResourceType" });

export const createShareLinkSchema = z
  .object({
    resourceType,
    resourceId: objectId,
    documentVersionId: objectId.optional(),
    expiresInHours: z.coerce
      .number({ message: "share.validation.invalidExpiry" })
      .int("share.validation.invalidExpiry")
      .min(1, "share.validation.invalidExpiry")
      .max(SHARE_MAX_EXPIRY_HOURS, "share.validation.invalidExpiry")
      .default(SHARE_DEFAULT_EXPIRY_HOURS),
    maxDownloads: z.preprocess(
      (value) => (value === "" ? null : value),
      z.coerce.number({ message: "share.validation.invalidMaxDownloads" }).int("share.validation.invalidMaxDownloads").min(1, "share.validation.invalidMaxDownloads").max(SHARE_MAX_DOWNLOADS, "share.validation.invalidMaxDownloads").nullable().optional()
    ),
    recipientNote: z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), z.string().trim().max(500, "share.validation.noteTooLong").nullable().optional()),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.resourceType === "document_version" && !value.documentVersionId) {
      context.addIssue({ code: "custom", path: ["documentVersionId"], message: "share.validation.versionRequired" });
    }
  });

export const shareLinkListQuerySchema = z
  .object({
    resourceType,
    resourceId: objectId,
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();

export const emailShareLinkSchema = z
  .object({
    to: z
      .array(z.string().trim().toLowerCase().email("share.validation.invalidEmail"), { message: "share.validation.recipientsRequired" })
      .min(1, "share.validation.recipientsRequired")
      .max(SHARE_MAX_EMAIL_RECIPIENTS, "share.validation.tooManyRecipients"),
    message: z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), z.string().trim().max(2000, "share.validation.messageTooLong").nullable().optional()),
    /** The raw token returned once at creation; checked against the stored hash (the server never keeps it). */
    token: z.string({ message: "share.validation.tokenRequired" }).regex(SHARE_TOKEN_PATTERN, "share.validation.tokenRequired"),
    locale: z.enum(["en", "fr"]).optional(),
  })
  .strip();

export type CreateShareLinkInput = z.infer<typeof createShareLinkSchema>;
export type ShareLinkListQuery = z.infer<typeof shareLinkListQuerySchema>;
export type EmailShareLinkInput = z.infer<typeof emailShareLinkSchema>;
