/**
 * Client spec 21 Dec 2026 §4.3: « Classer dans Documents › TVA » — the VAT summary PDF of the period is filed as a
 * company document in the TVA category, sub-category of its year (« Déclarations 2027 », created when missing). If
 * the company deleted the TVA category, the PDF lands in « Autres ». Server-only.
 */
import mongoose from "mongoose";

import DocumentCategoryModel from "@/db/models/DocumentCategory";
import { fileGeneratedDocument, type DocumentAccess } from "@/db/repository/document";
import { createDocumentCategory, defaultCategoryId } from "@/db/repository/document-category";
import { companyLocale } from "@/db/repository/purchase-order";
import { renderVatSummaryPdf } from "@/lib/accounting/vat-summary-pdf";
import type { FinancialPeriodSelection } from "@/lib/financial-periods";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import type { TenantScope } from "@/lib/tenant";
import type { CreateDocumentInput } from "@/validators/document.schema";

type ObjectIdT = mongoose.Types.ObjectId;

const sameName = (a: string | null | undefined, b: string) => (a ?? "").trim().localeCompare(b.trim(), "fr", { sensitivity: "base" }) === 0;

/** « TVA › Déclarations {year} »: the year's sub-category, created when missing; the TVA id itself when it cannot be. */
async function yearCategory(params: { companyId: ObjectIdT; vatId: ObjectIdT; year: number; actorId: string; locale: TranslationLocale; ipAddress?: string | null }): Promise<{ id: ObjectIdT; name: string | null }> {
  // One folder per year whatever the language of the user filing it: « Déclarations 2026 » and « Returns 2026 » are
  // the same folder. A new one is named in the company's language (the owner's), like the default categories.
  const names = (["fr", "en"] as const).map((locale) => translate(locale, "vatSummary.file.subCategory", { year: params.year }));
  const find = async () => {
    const children = await DocumentCategoryModel.find({ companyId: params.companyId, scope: "company", parentId: params.vatId, deletedAt: null }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string | null }>>();
    const match = children.find((child) => names.some((name) => sameName(child.name, name)) || sameName(child.name, String(params.year)));
    return match ? { id: match._id, name: match.name ?? null } : null;
  };
  const existing = await find();
  if (existing) return existing;
  const name = translate(await companyLocale(params.companyId), "vatSummary.file.subCategory", { year: params.year });
  const created = await createDocumentCategory({ companyId: params.companyId, scope: "company", name, parentId: String(params.vatId), actorId: params.actorId, locale: params.locale, ipAddress: params.ipAddress });
  if (created.success) return { id: new mongoose.Types.ObjectId(created.item._id), name };
  // Created meanwhile (duplicate) → use it; too many categories → file in TVA itself.
  return (await find()) ?? { id: params.vatId, name: null };
}

export async function fileVatSummary(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  access: DocumentAccess;
  locale: TranslationLocale;
  type: "all" | "purchase" | "sale";
  status?: string;
  categoryId?: string;
  period: FinancialPeriodSelection | null;
  ipAddress?: string | null;
}): Promise<{ success: true; data: { documentId: string; name: string; categoryLabel: string } } | { success: false; status: number; message: string; field?: string }> {
  const rendered = await renderVatSummaryPdf({ companyId: String(params.companyId), locale: params.locale, type: params.type, status: params.status, categoryId: params.categoryId, period: params.period });
  if (!rendered.success) return rendered;
  const { pdf, fileName, periodLabel, year } = rendered.data;
  const storageKey = buildCompanyStorageKey({ companyId: String(params.companyId), area: "documents", fileName });
  await getStorageDriver().putObject({ key: storageKey, body: pdf, contentType: "application/pdf" });

  const vatId = await defaultCategoryId(params.companyId, "company", "vat");
  const folder = vatId ? await yearCategory({ companyId: params.companyId, vatId, year, actorId: params.access.userId, locale: params.locale, ipAddress: params.ipAddress }) : null;
  const categoryId = folder?.id ?? null;
  const name = translate(params.locale, "vatSummary.file.documentName", { period: periodLabel });
  // Client report 28 Dec 2026 BUG-10: the same summary filed again is a new version, not a second document.
  const created = await fileGeneratedDocument({
    companyId: params.companyId,
    scope: params.scope,
    access: params.access,
    originKey: `vat-summary:${[params.period ? JSON.stringify(params.period) : periodLabel, params.type, params.status ?? "", params.categoryId ?? ""].join(":")}`.slice(0, 200),
    input: { storageKey, name, fileName, mimeType: "application/pdf", categoryId: categoryId ? String(categoryId) : null, tags: ["TVA"], note: null } satisfies CreateDocumentInput,
    ipAddress: params.ipAddress,
  });
  if (!created.success) {
    await getStorageDriver().deleteObject(storageKey).catch(() => undefined);
    return created;
  }
  const categoryLabel = vatId
    ? translate(params.locale, "vatSummary.file.categoryPath", { year: folder?.name ?? translate(params.locale, "vatSummary.file.subCategory", { year }) })
    : translate(params.locale, "vatSummary.file.categoryOther");
  return { success: true, data: { documentId: String(created.data._id), name: created.data.name, categoryLabel } };
}
