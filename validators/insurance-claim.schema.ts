/**
 * Garage sector, phase 3 (automotive requirements §9): insurance claims. Money in integer cents excl. VAT. Messages
 * are i18n keys. Decision statuses (approved / partially approved / refused) are only set through the decision.
 */
import { z } from "zod";

import { CLAIM_DECISION_STATUSES, CLAIM_DOCUMENT_KINDS, CLAIM_PAYERS, CLAIM_STAGE_KEYS, CLAIM_STATUSES, CLAIM_TEXT_MAX, CLAIM_TYPES, CLAIM_VAT_TREATMENTS } from "@/lib/garage/claims";
import { SHARE_MAX_EMAIL_RECIPIENTS, SHARE_MAX_EXPIRY_HOURS } from "@/lib/share/token";
import { PORTAL_CLAIM_DEFAULT_DAYS } from "@/lib/garage/portal";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "garage.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const nullableText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, "garage.validation.textTooLong").nullable().optional());
const nullableDate = z.preprocess(emptyToNull, z.coerce.date({ message: "garage.validation.invalidDate" }).nullable().optional());
const nullableId = z.preprocess(emptyToNull, objectId.nullable().optional());
const cents = z.coerce.number({ message: "garage.validation.invalidNumber" }).int("garage.validation.invalidNumber").min(0, "garage.validation.invalidNumber").max(100_000_000_00, "garage.validation.invalidNumber");
const nullableCents = z.preprocess(emptyToNull, cents.nullable().optional());

const thirdPartySchema = z
  .object({ name: nullableText(120), plate: nullableText(20), insurer: nullableText(120), policyNumber: nullableText(80) })
  .strip()
  .nullable()
  .optional();

const claimFields = {
  type: z.enum(CLAIM_TYPES, { message: "garage.claims.validation.typeRequired" }),
  projectId: nullableId,
  insurerId: nullableId,
  policyNumber: nullableText(80),
  claimReference: nullableText(80),
  accidentDate: nullableDate,
  accidentPlace: nullableText(200),
  circumstances: nullableText(CLAIM_TEXT_MAX),
  thirdParty: thirdPartySchema,
  expertId: nullableId,
  expertReference: nullableText(80),
  expertiseAt: nullableDate,
  repairAmount: nullableCents,
  vatTreatment: z.enum(CLAIM_VAT_TREATMENTS).optional(),
};

export const createClaimSchema = z
  .object({ ...claimFields, clientId: objectId, vehicleId: objectId })
  .strip()
  .refine((value) => !value.accidentDate || value.accidentDate.getTime() <= Date.now() + 24 * 60 * 60 * 1000, { path: ["accidentDate"], message: "garage.claims.validation.accidentInFuture" });
export type CreateClaimInput = z.infer<typeof createClaimSchema>;

/** Customer and vehicle are fixed once the claim exists (a new claim is opened instead). */
export const updateClaimSchema = z
  .object(claimFields)
  .partial()
  .strip()
  .refine((value) => !value.accidentDate || value.accidentDate.getTime() <= Date.now() + 24 * 60 * 60 * 1000, { path: ["accidentDate"], message: "garage.claims.validation.accidentInFuture" });
export type UpdateClaimInput = z.infer<typeof updateClaimSchema>;

const MOVABLE_STATUSES = CLAIM_STATUSES.filter((status) => !(CLAIM_DECISION_STATUSES as readonly string[]).includes(status)) as [string, ...string[]];

export const claimStatusSchema = z.object({ status: z.enum(MOVABLE_STATUSES, { message: "garage.claims.validation.statusInvalid" }), note: nullableText(CLAIM_TEXT_MAX) }).strip();

export const claimDecisionSchema = z
  .object({
    kind: z.enum(CLAIM_DECISION_STATUSES, { message: "garage.claims.validation.decisionRequired" }),
    repairAmount: nullableCents,
    approvedAmount: nullableCents,
    deductibleAmount: nullableCents,
    reason: nullableText(CLAIM_TEXT_MAX),
  })
  .strip()
  .refine((value) => value.kind === "refused" || value.approvedAmount != null, { path: ["approvedAmount"], message: "garage.claims.validation.approvedAmountRequired" })
  .refine((value) => value.kind !== "refused" || Boolean(value.reason), { path: ["reason"], message: "garage.claims.validation.reasonRequired" });
export type ClaimDecisionInput = z.infer<typeof claimDecisionSchema>;

export const claimNoteSchema = z.object({ note: z.string({ message: "garage.claims.validation.noteRequired" }).trim().min(1, "garage.claims.validation.noteRequired").max(CLAIM_TEXT_MAX, "garage.validation.textTooLong") }).strip();

export const claimListQuerySchema = z
  .object({
    /** A status, "pending" (in progress) or a stage of the menu (CLAIM_STAGES: expertise, coverage, decisions). */
    status: z.enum([...CLAIM_STATUSES, "pending", ...CLAIM_STAGE_KEYS] as [string, ...string[]]).optional(),
    q: z.string().trim().max(80).optional(),
    vehicleId: objectId.optional(),
    clientId: objectId.optional(),
    projectId: objectId.optional(),
    insurerId: objectId.optional(),
    /** A contact in any part: customer, insurer or expert (360° profile). */
    contactId: objectId.optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strip();
export type ClaimListQuery = z.infer<typeof claimListQuerySchema>;

export const claimDocumentKindSchema = z.enum(CLAIM_DOCUMENT_KINDS);

const fileName = z.string({ message: "documents.validation.fileNameRequired" }).trim().min(1, "documents.validation.fileNameRequired").max(255, "documents.validation.fileNameTooLong");
const mimeType = z.string({ message: "documents.validation.mimeTypeRequired" }).trim().toLowerCase().min(1, "documents.validation.mimeTypeRequired").max(255);
const storageKey = z.string({ message: "documents.validation.storageKeyRequired" }).trim().min(1, "documents.validation.storageKeyRequired").max(1024);

/** POST /api/claims/[id]/documents/upload-url: the declared file (checked before signing). */
export const claimUploadUrlSchema = z
  .object({ fileName, mimeType, size: z.coerce.number({ message: "documents.validation.sizeRequired" }).int().positive("documents.validation.sizeRequired") })
  .strip();

/** POST /api/claims/[id]/documents: a document of the claim from an uploaded object. */
export const claimDocumentSchema = z
  .object({
    storageKey,
    fileName: fileName.optional(),
    mimeType: mimeType.optional(),
    name: nullableText(200),
    // "auto": the kind is suggested from the file (phase 5, §19).
    kind: z.enum([...CLAIM_DOCUMENT_KINDS, "auto"], { message: "garage.claims.validation.documentKindRequired" }),
  })
  .strip();
export type ClaimDocumentInput = z.infer<typeof claimDocumentSchema>;

/** PATCH /api/claims/[id]/documents/[documentId]: confirms or changes the kind of a claim document. */
export const claimDocumentKindUpdateSchema = z.object({ kind: z.enum(CLAIM_DOCUMENT_KINDS, { message: "garage.claims.validation.documentKindRequired" }) }).strip();

/** POST /api/claims/[id]/emails: an uploaded e-mail file (.eml parsed, .msg kept as is). */
export const claimEmailSchema = z.object({ storageKey, fileName, mimeType: mimeType.optional() }).strip();

/** PUT /api/claims/[id]/media: photos of the repair order attached to the claim (the full list). */
export const claimMediaSchema = z.object({ mediaIds: z.array(objectId).max(200, "garage.claims.validation.tooManyPhotos") }).strip();

/** PUT /api/claims/settings: the default VAT treatment of the insurer share on new claims. */
export const claimSettingsSchema = z.object({ vatTreatment: z.enum(CLAIM_VAT_TREATMENTS, { message: "garage.claims.validation.vatTreatmentInvalid" }) }).strip();

export const CLAIM_SEND_RECIPIENTS = ["insurer", "expert", "other"] as const;
export type ClaimSendRecipient = (typeof CLAIM_SEND_RECIPIENTS)[number];

/** POST /api/claims/[id]/send: documents of the claim by e-mail (secure expiring links, optional attachments). */
export const claimSendSchema = z
  .object({
    recipient: z.enum(CLAIM_SEND_RECIPIENTS, { message: "garage.claims.validation.recipientRequired" }),
    to: z
      .array(z.string().trim().toLowerCase().email("garage.claims.validation.emailInvalid"), { message: "garage.claims.validation.emailRequired" })
      .min(1, "garage.claims.validation.emailRequired")
      .max(SHARE_MAX_EMAIL_RECIPIENTS, "garage.claims.validation.tooManyRecipients"),
    documentIds: z.array(objectId, { message: "garage.claims.validation.documentsRequired" }).min(1, "garage.claims.validation.documentsRequired").max(30, "garage.claims.validation.tooManyDocuments"),
    message: nullableText(2000),
    expiresInHours: z.coerce.number({ message: "share.validation.invalidExpiry" }).int("share.validation.invalidExpiry").min(1, "share.validation.invalidExpiry").max(SHARE_MAX_EXPIRY_HOURS, "share.validation.invalidExpiry").default(PORTAL_CLAIM_DEFAULT_DAYS * 24), // RG10: same default as a portal link
    attach: z.boolean().default(false),
    locale: z.enum(["en", "fr"]).optional(),
  })
  .strip();
export type ClaimSendInput = z.infer<typeof claimSendSchema>;

/** POST /api/claims/[id]/invoices: the invoice of one payer. */
export const claimInvoiceSchema = z.object({ payer: z.enum(CLAIM_PAYERS, { message: "garage.claims.validation.payerRequired" }), locale: z.enum(["en", "fr"]).optional() }).strip();
