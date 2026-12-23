/**
 * Client spec 21 Dec 2026 §3.7 — document categories of a company: seeded defaults, create / rename / delete, and
 * the document filter of a category tab (its own documents + those of its sub-categories + the legacy documents
 * that belong to a default category, see lib/documents/categories.ts). Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import DocumentModel from "@/db/models/Document";
import DocumentCategoryModel from "@/db/models/DocumentCategory";
import { recordAuditLog } from "@/db/repository/audit";
import {
  DEFAULT_DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORIES_MAX,
  legacyCondition,
  legacySystemKey,
  type DocumentCategoryScope,
} from "@/lib/documents/categories";
import { createI18nKey, translate, type TranslationLocale } from "@/lib/i18n/messages";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

export type CategoryRow = { _id: ObjectIdT; scope: DocumentCategoryScope; name?: string | null; systemKey?: string | null; parentId?: ObjectIdT | null; order: number; deletedAt?: Date | null };

export type DocumentCategoryView = {
  _id: string;
  scope: DocumentCategoryScope;
  label: string;
  name: string | null;
  systemKey: string | null;
  parentId: string | null;
  order: number;
  documentCount: number;
};

export type CategoryFailure = { success: false; status: number; message: string; field?: string };
const fail = (status: number, key: string, field?: string): CategoryFailure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

export function categoryLabel(row: Pick<CategoryRow, "name" | "systemKey">, locale: TranslationLocale): string {
  if (row.name) return row.name;
  return row.systemKey ? translate(locale, `documentCategories.defaults.${row.systemKey}`) : "";
}

/** Seeds the defaults of a scope once (a deleted default stays deleted: upsert on systemKey, $setOnInsert). */
export async function ensureDefaultCategories(companyIdLike: IdLike, scope: DocumentCategoryScope): Promise<void> {
  await ConnectDb();
  const companyId = oid(companyIdLike);
  const keys = DEFAULT_DOCUMENT_CATEGORIES[scope];
  const seeded = await DocumentCategoryModel.countDocuments({ companyId, scope, systemKey: { $in: [...keys] } });
  if (seeded >= keys.length) return;
  await DocumentCategoryModel.bulkWrite(
    keys.map((systemKey, order) => ({
      updateOne: {
        filter: { companyId, scope, systemKey },
        update: { $setOnInsert: { companyId, scope, systemKey, name: null, parentId: null, order, deletedAt: null } },
        upsert: true,
      },
    })),
    { ordered: false }
  ).catch((error: { code?: number }) => {
    if (error?.code !== 11000) throw error;
  });
}

async function liveCategories(companyId: ObjectIdT, scope: DocumentCategoryScope): Promise<CategoryRow[]> {
  return DocumentCategoryModel.find({ companyId, scope, deletedAt: null }).sort({ order: 1, _id: 1 }).lean<CategoryRow[]>();
}

/** Base match of the documents of an area (company: no project; project: one project, or all projects). */
export function areaMatch(scope: DocumentCategoryScope, projectId?: ObjectIdT | null): Record<string, unknown> {
  if (scope === "company") return { projectId: null };
  return projectId ? { projectId } : { projectId: { $ne: null } };
}

/** The filter of one category tab: own + sub-categories + legacy documents of the defaults among them. "none" = « Autres ». */
export function categoryCondition(categories: CategoryRow[], scope: DocumentCategoryScope, selected: string): Record<string, unknown> {
  if (selected === "none") {
    const legacy = categories.filter((row) => row.systemKey).map((row) => legacyCondition(scope, row.systemKey as string)).filter((row): row is Record<string, unknown> => row !== null);
    return legacy.length ? { categoryId: null, $nor: legacy } : { categoryId: null };
  }
  const ids = categories.filter((row) => String(row._id) === selected || String(row.parentId) === selected);
  if (ids.length === 0) return { _id: null }; // unknown / deleted category: nothing
  const legacy = ids.filter((row) => row.systemKey).map((row) => legacyCondition(scope, row.systemKey as string)).filter((row): row is Record<string, unknown> => row !== null);
  return { $or: [{ categoryId: { $in: ids.map((row) => row._id) } }, ...legacy.map((condition) => ({ categoryId: null, ...condition }))] };
}

/** Category id shown for a document row (its own, or the default it belongs to through legacy fields). */
export function effectiveCategoryId(
  categories: CategoryRow[],
  row: { projectId?: unknown; categoryId?: ObjectIdT | null; category?: string | null; adminType?: string | null; immutable?: boolean | null }
): string | null {
  if (row.categoryId) return String(row.categoryId);
  const scope: DocumentCategoryScope = row.projectId ? "project" : "company";
  const key = legacySystemKey(scope, row);
  if (!key) return null;
  const match = categories.find((category) => category.scope === scope && category.systemKey === key);
  return match ? String(match._id) : null;
}

/**
 * Live categories of both scopes (list rows show their category whatever the area). Client list 23 Dec 2026 §8: the
 * defaults are created here too. The documents and the categories load at the same time, and the first visit showed
 * the original BOQ under « Autres » because its category did not exist yet.
 */
export async function categoriesOfCompany(companyIdLike: IdLike): Promise<CategoryRow[]> {
  await Promise.all([ensureDefaultCategories(companyIdLike, "company"), ensureDefaultCategories(companyIdLike, "project")]);
  return DocumentCategoryModel.find({ companyId: oid(companyIdLike), deletedAt: null }).lean<CategoryRow[]>();
}

export async function listDocumentCategories(params: {
  companyId: IdLike;
  scope: DocumentCategoryScope;
  projectId?: IdLike | null;
  /** Project visibility of the caller (restricted users count only their projects' documents). */
  visibility: Record<string, unknown> | null;
  locale: TranslationLocale;
}): Promise<{ items: DocumentCategoryView[]; uncategorised: number; total: number }> {
  const companyId = oid(params.companyId);
  await ensureDefaultCategories(companyId, params.scope);
  const categories = await liveCategories(companyId, params.scope);
  const base: Record<string, unknown> = { companyId, deletedAt: null, ...areaMatch(params.scope, params.projectId ? oid(params.projectId) : null) };
  const scoped = (extra: Record<string, unknown>) => ({ ...base, $and: [...(params.visibility ? [params.visibility] : []), extra] });
  // Own documents per category (not the children: the client adds them up for a parent tab).
  const counts = await Promise.all(
    categories.map((row) => {
      const legacy = row.systemKey ? legacyCondition(params.scope, row.systemKey) : null;
      return DocumentModel.countDocuments(scoped({ $or: [{ categoryId: row._id }, ...(legacy ? [{ categoryId: null, ...legacy }] : [])] }));
    })
  );
  const [uncategorised, total] = await Promise.all([DocumentModel.countDocuments(scoped(categoryCondition(categories, params.scope, "none"))), DocumentModel.countDocuments(scoped({}))]);
  return {
    items: categories.map((row, index) => ({
      _id: String(row._id),
      scope: row.scope,
      label: categoryLabel(row, params.locale),
      name: row.name ?? null,
      systemKey: row.systemKey ?? null,
      parentId: row.parentId ? String(row.parentId) : null,
      order: row.order,
      documentCount: counts[index],
    })),
    uncategorised,
    total,
  };
}

async function siblingNameTaken(companyId: ObjectIdT, scope: DocumentCategoryScope, parentId: ObjectIdT | null, name: string, locale: TranslationLocale, exceptId?: ObjectIdT): Promise<boolean> {
  const siblings = await DocumentCategoryModel.find({ companyId, scope, parentId, deletedAt: null, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).lean<CategoryRow[]>();
  const wanted = name.trim().toLocaleLowerCase("fr");
  return siblings.some((row) => categoryLabel(row, locale).trim().toLocaleLowerCase("fr") === wanted || (row.systemKey && categoryLabel(row, "fr").toLocaleLowerCase("fr") === wanted));
}

export async function createDocumentCategory(params: {
  companyId: IdLike;
  scope: DocumentCategoryScope;
  name: string;
  parentId?: string | null;
  actorId: string;
  locale: TranslationLocale;
  ipAddress?: string | null;
}): Promise<{ success: true; item: DocumentCategoryView } | CategoryFailure> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  await ensureDefaultCategories(companyId, params.scope);
  let parent: CategoryRow | null = null;
  if (params.parentId) {
    if (!isId(params.parentId)) return fail(404, "documentCategories.notFound", "parentId");
    parent = await DocumentCategoryModel.findOne({ _id: oid(params.parentId), companyId, deletedAt: null }).lean<CategoryRow | null>();
    if (!parent || parent.scope !== params.scope) return fail(404, "documentCategories.notFound", "parentId");
    if (parent.parentId) return fail(400, "documentCategories.validation.tooDeep", "parentId");
  }
  if ((await DocumentCategoryModel.countDocuments({ companyId, scope: params.scope, deletedAt: null })) >= DOCUMENT_CATEGORIES_MAX) return fail(409, "documentCategories.validation.tooMany");
  if (await siblingNameTaken(companyId, params.scope, parent?._id ?? null, params.name, params.locale)) return fail(409, "documentCategories.validation.duplicate", "name");
  const last = await DocumentCategoryModel.findOne({ companyId, scope: params.scope, parentId: parent?._id ?? null }).sort({ order: -1 }).select("order").lean<{ order: number } | null>();
  const created = (
    await DocumentCategoryModel.create({ companyId, scope: params.scope, name: params.name.trim(), parentId: parent?._id ?? null, order: (last?.order ?? -1) + 1, createdBy: oid(params.actorId) })
  ).toObject() as unknown as CategoryRow;
  await recordAuditLog({ entityType: "document", entityId: String(created._id), companyId: String(companyId), action: "created", fieldName: "documentCategory", newValue: { name: created.name, scope: created.scope, parentId: parent ? String(parent._id) : null }, performedBy: params.actorId, ipAddress: params.ipAddress ?? null });
  return { success: true, item: { _id: String(created._id), scope: created.scope, label: categoryLabel(created, params.locale), name: created.name ?? null, systemKey: null, parentId: parent ? String(parent._id) : null, order: created.order, documentCount: 0 } };
}

export async function renameDocumentCategory(params: { companyId: IdLike; id: string; name: string; actorId: string; locale: TranslationLocale; ipAddress?: string | null }): Promise<{ success: true } | CategoryFailure> {
  if (!isId(params.id)) return fail(404, "documentCategories.notFound");
  await ConnectDb();
  const companyId = oid(params.companyId);
  const row = await DocumentCategoryModel.findOne({ _id: oid(params.id), companyId, deletedAt: null }).lean<CategoryRow | null>();
  if (!row) return fail(404, "documentCategories.notFound");
  if (await siblingNameTaken(companyId, row.scope, row.parentId ?? null, params.name, params.locale, row._id)) return fail(409, "documentCategories.validation.duplicate", "name");
  await DocumentCategoryModel.updateOne({ _id: row._id, companyId }, { $set: { name: params.name.trim() } });
  await recordAuditLog({ entityType: "document", entityId: String(row._id), companyId: String(companyId), action: "updated", fieldName: "documentCategory", oldValue: { name: categoryLabel(row, params.locale) }, newValue: { name: params.name.trim() }, performedBy: params.actorId, ipAddress: params.ipAddress ?? null });
  return { success: true };
}

/** Soft-deletes; its documents go to « Autres ». A category with sub-categories must be emptied of them first. */
export async function deleteDocumentCategory(params: { companyId: IdLike; id: string; actorId: string; locale: TranslationLocale; ipAddress?: string | null }): Promise<{ success: true; moved: number } | CategoryFailure> {
  if (!isId(params.id)) return fail(404, "documentCategories.notFound");
  await ConnectDb();
  const companyId = oid(params.companyId);
  const row = await DocumentCategoryModel.findOne({ _id: oid(params.id), companyId, deletedAt: null }).lean<CategoryRow | null>();
  if (!row) return fail(404, "documentCategories.notFound");
  if (await DocumentCategoryModel.exists({ companyId, parentId: row._id, deletedAt: null })) return fail(409, "documentCategories.validation.hasChildren");
  const moved = await DocumentModel.updateMany({ companyId, categoryId: row._id }, { $set: { categoryId: null } }, { timestamps: false });
  await DocumentCategoryModel.updateOne({ _id: row._id, companyId }, { $set: { deletedAt: new Date() } });
  await recordAuditLog({ entityType: "document", entityId: String(row._id), companyId: String(companyId), action: "deleted", fieldName: "documentCategory", oldValue: { name: categoryLabel(row, params.locale), moved: moved.modifiedCount }, performedBy: params.actorId, ipAddress: params.ipAddress ?? null });
  return { success: true, moved: moved.modifiedCount };
}

/** A category a document may take: live, of the company, of the document's area. null = « Autres ». */
export async function resolveDocumentCategory(companyIdLike: IdLike, categoryId: string | null | undefined, scope: DocumentCategoryScope): Promise<{ ok: true; id: ObjectIdT | null } | { ok: false; failure: CategoryFailure }> {
  if (!categoryId) return { ok: true, id: null };
  if (!isId(categoryId)) return { ok: false, failure: fail(400, "documentCategories.notFound", "categoryId") };
  const row = await DocumentCategoryModel.findOne({ _id: oid(categoryId), companyId: oid(companyIdLike), deletedAt: null }).select("scope").lean<{ scope: DocumentCategoryScope } | null>();
  if (!row) return { ok: false, failure: fail(400, "documentCategories.notFound", "categoryId") };
  if (row.scope !== scope) return { ok: false, failure: fail(400, "documentCategories.validation.wrongArea", "categoryId") };
  return { ok: true, id: oid(categoryId) };
}

/** Category id of a default (e.g. « TVA » for the VAT summary PDF), seeded if needed; null when the company deleted it. */
export async function defaultCategoryId(companyIdLike: IdLike, scope: DocumentCategoryScope, systemKey: string): Promise<ObjectIdT | null> {
  await ensureDefaultCategories(companyIdLike, scope);
  const row = await DocumentCategoryModel.findOne({ companyId: oid(companyIdLike), scope, systemKey, deletedAt: null }).select("_id").lean<{ _id: ObjectIdT } | null>();
  return row?._id ?? null;
}
