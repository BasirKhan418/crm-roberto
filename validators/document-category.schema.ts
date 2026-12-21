/** Client spec 21 Dec 2026 §3.7 — document categories (create / rename) and the category list query. */
import { z } from "zod";

import { DOCUMENT_CATEGORY_NAME_MAX, DOCUMENT_CATEGORY_SCOPES } from "@/lib/documents/categories";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";

const name = z
  .string({ message: i18nKey("documentCategories.validation.nameRequired") })
  .trim()
  .min(1, i18nKey("documentCategories.validation.nameRequired"))
  .max(DOCUMENT_CATEGORY_NAME_MAX, i18nKey("documentCategories.validation.nameTooLong"));
const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("documentCategories.notFound"));

export const createDocumentCategorySchema = z
  .object({ scope: z.enum(DOCUMENT_CATEGORY_SCOPES), name, parentId: z.preprocess((value) => (value === "" ? null : value), objectId.nullable().optional()) })
  .strip();
export const renameDocumentCategorySchema = z.object({ name }).strip();
export const documentCategoryListQuerySchema = z.object({ scope: z.enum(DOCUMENT_CATEGORY_SCOPES), projectId: objectId.optional() }).strip();
