/**
 * Garage sector, phase 4 slice 3 (automotive requirements §18): portal access links.
 */
import { z } from "zod";

import { PORTAL_CLAIM_DEFAULT_DAYS, PORTAL_CLAIM_DOCUMENTS_MAX, PORTAL_CLAIM_RECIPIENTS, PORTAL_CUSTOMER_DEFAULT_DAYS, PORTAL_MAX_DAYS } from "@/lib/garage/portal";

const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const email = z.preprocess(emptyToNull, z.string().trim().toLowerCase().email("garage.portal.validation.emailInvalid").max(320).nullable().optional());
const days = (fallback: number) => z.coerce.number({ message: "garage.validation.invalidNumber" }).int("garage.portal.validation.daysInvalid").min(1, "garage.portal.validation.daysInvalid").max(PORTAL_MAX_DAYS, "garage.portal.validation.daysInvalid").default(fallback);
const locale = z.enum(["en", "fr"]).optional();
const message = z.preprocess(emptyToNull, z.string().trim().max(2000, "garage.validation.textTooLong").nullable().optional());
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "garage.validation.invalidId");

/** POST /api/clients/[id]/portal: a customer link, e-mailed when `send` (to `email`, else the contact's e-mail). */
export const customerPortalSchema = z
  .object({ email, expiresInDays: days(PORTAL_CUSTOMER_DEFAULT_DAYS), send: z.boolean().default(false), message, locale })
  .strip();
export type CustomerPortalInput = z.infer<typeof customerPortalSchema>;

/** POST /api/claims/[id]/portal: an insurer / expert link to the chosen documents of the claim. */
export const claimPortalSchema = z
  .object({
    recipient: z.enum(PORTAL_CLAIM_RECIPIENTS, { message: "garage.portal.validation.recipientInvalid" }),
    email,
    documentIds: z.array(objectId).max(PORTAL_CLAIM_DOCUMENTS_MAX, "garage.portal.validation.tooManyDocuments").default([]),
    expiresInDays: days(PORTAL_CLAIM_DEFAULT_DAYS),
    send: z.boolean().default(true),
    message,
    locale,
  })
  .strip()
  .refine((value) => !value.send || Boolean(value.email) || value.recipient !== "other", { path: ["email"], message: "garage.portal.validation.emailRequired" });
export type ClaimPortalInput = z.infer<typeof claimPortalSchema>;
