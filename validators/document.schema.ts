/**
 * M03/B4: document + decision-log validators (API + forms). Messages are i18n keys (documents.validation.*,
 * projects.decisions.validation.*). companyId, createdBy, versions, currentVersion… are never accepted (stripped).
 */
import { z } from "zod";

import { ADMIN_DOCUMENT_TYPES, DOCUMENT_CATEGORIES, USER_DOCUMENT_CATEGORIES } from "@/lib/documents/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "documents.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const optionalRef = z.preprocess(emptyToNull, objectId.nullable().optional());

const fileName = z.string({ message: "documents.validation.fileNameRequired" }).trim().min(1, "documents.validation.fileNameRequired").max(255, "documents.validation.fileNameTooLong");
const mimeType = z.string({ message: "documents.validation.mimeTypeRequired" }).trim().toLowerCase().min(1, "documents.validation.mimeTypeRequired").max(255);
const storageKey = z.string({ message: "documents.validation.storageKeyRequired" }).trim().min(1, "documents.validation.storageKeyRequired").max(1024);
const note = z.preprocess(emptyToNull, z.string().trim().max(500, "documents.validation.noteTooLong").nullable().optional());
const name = z.string({ message: "documents.validation.nameRequired" }).trim().min(1, "documents.validation.nameRequired").max(200, "documents.validation.nameTooLong");
const category = z.enum(DOCUMENT_CATEGORIES, { message: "documents.validation.invalidCategory" });
/** M04-D22: uploads and edits cannot claim a server-only category ("tender_original"); the list may filter by it. */
const userCategory = z.enum(USER_DOCUMENT_CATEGORIES, { message: "documents.validation.invalidCategory" });
// Client spec 21 Dec 2026 §2.6: company administrative documents.
const adminType = z.enum(ADMIN_DOCUMENT_TYPES, { message: "documents.validation.invalidAdminType" }).nullable().optional();
const expiresAt = z.preprocess(
  (value) => (value === "" ? null : value),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "documents.validation.invalidExpiry").nullable().optional()
);
const tags = z.array(z.string().trim().min(1).max(40, "documents.validation.tagTooLong")).max(20, "documents.validation.tooManyTags");

/** POST /api/documents/upload-url: declared file + the records it will be linked to (checked before signing). */
export const documentUploadUrlSchema = z
  .object({
    fileName,
    mimeType,
    size: z.coerce.number({ message: "documents.validation.sizeRequired" }).int().positive("documents.validation.sizeRequired"),
    projectId: optionalRef,
    clientId: optionalRef,
    supplierId: optionalRef,
  })
  .strip();

/** POST /api/documents: creates the document with version 1 from an uploaded object. */
export const createDocumentSchema = z
  .object({
    storageKey,
    name,
    category: userCategory.optional(),
    projectId: optionalRef,
    clientId: optionalRef,
    supplierId: optionalRef,
    note,
    fileName: fileName.optional(),
    mimeType: mimeType.optional(),
    tags: tags.optional(),
    adminType,
    expiresAt,
    // Client spec 21 Dec 2026 §3.7: the company's category (null = « Autres »).
    categoryId: optionalRef,
  })
  .strip();

/** POST /api/documents/[id]/versions: appends version N+1 (never overwrites). */
export const addDocumentVersionSchema = z
  .object({ storageKey, note, fileName: fileName.optional(), mimeType: mimeType.optional() })
  .strip();

/** PATCH /api/documents/[id]: rename, category, links, tags. */
export const updateDocumentSchema = z
  .object({ name: name.optional(), category: userCategory.optional(), categoryId: optionalRef, projectId: optionalRef, clientId: optionalRef, supplierId: optionalRef, tags: tags.optional(), adminType, expiresAt })
  .strip();

export const documentListQuerySchema = z
  .object({
    projectId: objectId.optional(),
    clientId: objectId.optional(),
    supplierId: objectId.optional(),
    category: category.optional(),
    search: z.string().trim().max(100, "documents.validation.searchTooLong").optional(),
    // §2.6: only the company administrative documents.
    adminOnly: z.preprocess((value) => value === "1" || value === "true" || value === true, z.boolean()).optional(),
    // Client spec 21 Dec 2026 §3.7: area (company documents = no project; site documents), category tab, sort.
    area: z.enum(["company", "project"]).optional(),
    categoryId: z.union([objectId, z.literal("none")]).optional(),
    sort: z.enum(["recent", "oldest", "name"]).default("recent"),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();

// ── decision log ─────────────────────────────────────────────────────────────

const decisionFields = {
  title: z.string({ message: "projects.decisions.validation.titleRequired" }).trim().min(1, "projects.decisions.validation.titleRequired").max(200, "projects.decisions.validation.titleTooLong"),
  decision: z.string({ message: "projects.decisions.validation.decisionRequired" }).trim().min(1, "projects.decisions.validation.decisionRequired").max(5000, "projects.decisions.validation.decisionTooLong"),
  decidedAt: z.coerce.date({ message: "projects.decisions.validation.invalidDate" }).optional(),
  decidedBy: z.preprocess(emptyToNull, z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "projects.decisions.validation.invalidId").nullable().optional()),
  participants: z.array(z.string().trim().min(1).max(120, "projects.decisions.validation.participantTooLong")).max(30, "projects.decisions.validation.tooManyParticipants").optional(),
  relatedDocumentIds: z.array(z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "projects.decisions.validation.invalidId")).max(20, "projects.decisions.validation.tooManyDocuments").optional(),
};

export const createDecisionSchema = z.object(decisionFields).strip();
export const updateDecisionSchema = z
  .object({ ...decisionFields, title: decisionFields.title.optional(), decision: decisionFields.decision.optional() })
  .strip();
export const decisionListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();

export type DocumentUploadUrlInput = z.infer<typeof documentUploadUrlSchema>;
export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type AddDocumentVersionInput = z.infer<typeof addDocumentVersionSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;
export type CreateDecisionInput = z.infer<typeof createDecisionSchema>;
export type UpdateDecisionInput = z.infer<typeof updateDecisionSchema>;
export type DecisionListQuery = z.infer<typeof decisionListQuerySchema>;
