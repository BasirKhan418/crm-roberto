/**
 * Client spec 21 Dec 2026 §5.1: supplier catalogues. Each supplier has its own articles (imported from its price list
 * or typed in), searched by the quote, the extra-work report and the price requests with a supplier badge and the
 * reference; the user always types their own sale price (the list price is only shown as a purchase hint). The price
 * negotiated through a price request (§5.3) is kept per supplier next to the list price, with the history of offers.
 * companyId first, always; the supplier must be visible to the caller (scopedFilter).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Material from "@/db/models/Material";
import Supplier from "@/db/models/Supplier";
import SupplierCatalogueItem from "@/db/models/SupplierCatalogueItem";
import { recordAuditLog } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { registerSupplierCatalogueSearch, type CatalogueHit } from "@/lib/catalogue/search";
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey } from "@/lib/i18n/messages";
import type { HttpFailure } from "@/lib/materials/http";
import { dateToDay } from "@/lib/planning/constants";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import {
  supplierCatalogueItemSchema,
  type SupplierCatalogueImportInput,
  type SupplierCatalogueItemInput,
  type UpdateSupplierCatalogueItemInput,
} from "@/validators/supplier-catalogue.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
export type CatalogueResult<T> = { success: true; data: T } | HttpFailure;

const fail = (status: number, messageKey: string, field?: string): HttpFailure => ({ success: false, status, message: createI18nKey(messageKey), ...(field ? { field } : {}) });
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

type ItemRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  supplierId: ObjectIdT;
  reference?: string | null;
  name: string;
  unit?: string | null;
  packaging?: { label: string; contentQty?: number | null } | null;
  listPriceExclTax?: number | null;
  category?: string | null;
  negotiatedPriceExclTax?: number | null;
  negotiatedAt?: Date | null;
  priceHistory?: Array<{ unitPriceExclTax: number; deliveryDate?: Date | null; leadDays?: number | null; source?: string; priceRequestId?: ObjectIdT | null; at?: Date }>;
  materialId?: ObjectIdT | null;
  updatedAt?: Date;
};

export type SupplierCatalogueItemView = {
  _id: string;
  supplierId: string;
  reference: string | null;
  name: string;
  unit: string | null;
  packaging: { label: string; contentQty: number | null } | null;
  listPriceExclTax?: number | null;
  category: string | null;
  negotiatedPriceExclTax?: number | null;
  negotiatedAt: string | null;
  priceHistory: Array<{ unitPriceExclTax?: number; deliveryDate: string | null; leadDays: number | null; source: string; at: string | null }>;
  materialId: string | null;
  updatedAt: string | null;
};

function serialize(row: ItemRow, withPrices: boolean): SupplierCatalogueItemView {
  return {
    _id: String(row._id),
    supplierId: String(row.supplierId),
    reference: row.reference ?? null,
    name: row.name,
    unit: row.unit ?? null,
    packaging: row.packaging?.label ? { label: row.packaging.label, contentQty: row.packaging.contentQty ?? null } : null,
    ...(withPrices ? { listPriceExclTax: row.listPriceExclTax ?? null, negotiatedPriceExclTax: row.negotiatedPriceExclTax ?? null } : {}),
    category: row.category ?? null,
    negotiatedAt: row.negotiatedAt ? new Date(row.negotiatedAt).toISOString() : null,
    priceHistory: [...(row.priceHistory ?? [])]
      .reverse()
      .slice(0, 20)
      .map((entry) => ({
        ...(withPrices ? { unitPriceExclTax: entry.unitPriceExclTax } : {}),
        deliveryDate: entry.deliveryDate ? dateToDay(entry.deliveryDate) : null,
        leadDays: entry.leadDays ?? null,
        source: entry.source ?? "manual",
        at: entry.at ? new Date(entry.at).toISOString() : null,
      })),
    materialId: row.materialId ? String(row.materialId) : null,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
}

async function findSupplier(scope: TenantScope, supplierId: string): Promise<{ _id: ObjectIdT; name: string } | null> {
  if (!isId(supplierId)) return null;
  await ConnectDb();
  const row = await Supplier.findOne(scopedFilter(scope, "user", { _id: oid(supplierId) })).select("_id fullName companyName").lean<{ _id: ObjectIdT; fullName?: string; companyName?: string } | null>();
  return row ? { _id: row._id, name: row.companyName || row.fullName || "" } : null;
}

async function checkMaterial(companyId: ObjectIdT, materialId: string | null | undefined): Promise<boolean> {
  if (!materialId) return true;
  return Boolean(await Material.exists({ _id: oid(materialId), companyId, deletedAt: null }));
}

export async function listSupplierCatalogue(params: {
  companyId: IdLike;
  scope: TenantScope;
  supplierId: string;
  search?: string;
  page: number;
  limit: number;
  withPrices: boolean;
}): Promise<CatalogueResult<{ items: SupplierCatalogueItemView[]; pagination: PaginationMeta; categories: string[] }>> {
  const supplier = await findSupplier(params.scope, params.supplierId);
  if (!supplier) return fail(404, "purchasing.supplierNotFound");
  const companyId = oid(params.companyId);
  const filter: Record<string, unknown> = { companyId, supplierId: supplier._id };
  if (params.search) {
    const pattern = new RegExp(escapeRegex(params.search), "i");
    filter.$or = [{ name: pattern }, { reference: pattern }, { category: pattern }];
  }
  const [rows, total, categories] = await Promise.all([
    SupplierCatalogueItem.find(filter).sort({ name: 1, _id: 1 }).skip((params.page - 1) * params.limit).limit(params.limit).lean<ItemRow[]>(),
    SupplierCatalogueItem.countDocuments(filter),
    SupplierCatalogueItem.distinct("category", { companyId, supplierId: supplier._id, category: { $type: "string", $ne: "" } }) as Promise<string[]>,
  ]);
  return {
    success: true,
    data: { items: rows.map((row) => serialize(row, params.withPrices)), pagination: buildPagination(params.page, params.limit, total), categories: categories.sort((a, b) => a.localeCompare(b, "fr")) },
  };
}

const isDuplicate = (error: unknown) => (error as { code?: number }).code === 11000;

export async function createSupplierCatalogueItem(params: {
  companyId: IdLike;
  scope: TenantScope;
  supplierId: string;
  actorId: string;
  input: SupplierCatalogueItemInput;
  withPrices: boolean;
}): Promise<CatalogueResult<SupplierCatalogueItemView>> {
  const supplier = await findSupplier(params.scope, params.supplierId);
  if (!supplier) return fail(404, "purchasing.supplierNotFound");
  const companyId = oid(params.companyId);
  const input = params.input;
  if (!(await checkMaterial(companyId, input.materialId))) return fail(400, "purchasing.validation.invalidId", "materialId");
  try {
    const created = await SupplierCatalogueItem.create({
      companyId,
      supplierId: supplier._id,
      reference: input.reference ?? null,
      name: input.name,
      unit: input.unit ?? null,
      packaging: input.packaging ? { label: input.packaging.label, contentQty: input.packaging.contentQty ?? null } : null,
      category: input.category ?? null,
      // Prices only from callers allowed to see them (the route drops them otherwise).
      listPriceExclTax: params.withPrices ? (input.listPriceExclTax ?? null) : null,
      negotiatedPriceExclTax: params.withPrices ? (input.negotiatedPriceExclTax ?? null) : null,
      negotiatedAt: params.withPrices && typeof input.negotiatedPriceExclTax === "number" ? new Date() : null,
      materialId: input.materialId ? oid(input.materialId) : null,
      createdBy: oid(params.actorId),
      updatedBy: oid(params.actorId),
    });
    await recordAuditLog({ entityType: "supplier", entityId: String(supplier._id), companyId: String(companyId), action: "updated", fieldName: "catalogue.created", performedBy: params.actorId, newValue: { itemId: String(created._id), name: input.name, reference: input.reference ?? null } });
    emitActivityChanged({ userId: params.actorId, type: "created" });
    return { success: true, data: serialize(created.toObject() as ItemRow, params.withPrices) };
  } catch (error) {
    if (isDuplicate(error)) return fail(409, "purchasing.referenceInUse", "reference");
    throw error;
  }
}

export async function updateSupplierCatalogueItem(params: {
  companyId: IdLike;
  scope: TenantScope;
  supplierId: string;
  itemId: string;
  actorId: string;
  input: UpdateSupplierCatalogueItemInput;
  withPrices: boolean;
}): Promise<CatalogueResult<SupplierCatalogueItemView>> {
  const supplier = await findSupplier(params.scope, params.supplierId);
  if (!supplier || !isId(params.itemId)) return fail(404, "purchasing.itemNotFound");
  const companyId = oid(params.companyId);
  const input = params.input;
  if (!(await checkMaterial(companyId, input.materialId))) return fail(400, "purchasing.validation.invalidId", "materialId");
  const set: Record<string, unknown> = { updatedBy: oid(params.actorId) };
  for (const field of ["reference", "name", "unit", "category"] as const) if (input[field] !== undefined) set[field] = input[field];
  if (input.packaging !== undefined) set.packaging = input.packaging ? { label: input.packaging.label, contentQty: input.packaging.contentQty ?? null } : null;
  if (input.materialId !== undefined) set.materialId = input.materialId ? oid(input.materialId) : null;
  if (params.withPrices && input.listPriceExclTax !== undefined) set.listPriceExclTax = input.listPriceExclTax;
  if (params.withPrices && input.negotiatedPriceExclTax !== undefined) {
    set.negotiatedPriceExclTax = input.negotiatedPriceExclTax;
    set.negotiatedAt = input.negotiatedPriceExclTax === null ? null : new Date();
  }
  try {
    const updated = await SupplierCatalogueItem.findOneAndUpdate({ _id: oid(params.itemId), companyId, supplierId: supplier._id }, { $set: set }, { returnDocument: "after", runValidators: true }).lean<ItemRow | null>();
    if (!updated) return fail(404, "purchasing.itemNotFound");
    emitActivityChanged({ userId: params.actorId, type: "updated" });
    return { success: true, data: serialize(updated, params.withPrices) };
  } catch (error) {
    if (isDuplicate(error)) return fail(409, "purchasing.referenceInUse", "reference");
    throw error;
  }
}

export async function deleteSupplierCatalogueItem(params: { companyId: IdLike; scope: TenantScope; supplierId: string; itemId: string; actorId: string }): Promise<CatalogueResult<{ _id: string }>> {
  const supplier = await findSupplier(params.scope, params.supplierId);
  if (!supplier || !isId(params.itemId)) return fail(404, "purchasing.itemNotFound");
  const companyId = oid(params.companyId);
  const removed = await SupplierCatalogueItem.findOneAndDelete({ _id: oid(params.itemId), companyId, supplierId: supplier._id }).lean<ItemRow | null>();
  if (!removed) return fail(404, "purchasing.itemNotFound");
  await recordAuditLog({ entityType: "supplier", entityId: String(supplier._id), companyId: String(companyId), action: "updated", fieldName: "catalogue.deleted", performedBy: params.actorId, oldValue: { itemId: params.itemId, name: removed.name, reference: removed.reference ?? null } });
  emitActivityChanged({ userId: params.actorId, type: "deleted" });
  return { success: true, data: { _id: params.itemId } };
}

export type SupplierImportReport = {
  dryRun: boolean;
  created: number;
  updated: number;
  skipped: Array<{ row: number; field: string; message: string }>;
};

/**
 * Import (or preview with dryRun) of a supplier price list: each row is validated like the form; a row whose reference
 * already exists for this supplier updates that article (name, unit, pack, list price, category), the others are
 * created. Rows without a reference match an article of the same name. Invalid rows are skipped and reported.
 */
export async function importSupplierCatalogue(params: {
  companyId: IdLike;
  scope: TenantScope;
  supplierId: string;
  actorId: string;
  input: SupplierCatalogueImportInput;
  withPrices: boolean;
}): Promise<CatalogueResult<SupplierImportReport>> {
  const supplier = await findSupplier(params.scope, params.supplierId);
  if (!supplier) return fail(404, "purchasing.supplierNotFound");
  const companyId = oid(params.companyId);
  const dryRun = params.input.dryRun === true;
  const report: SupplierImportReport = { dryRun, created: 0, updated: 0, skipped: [] };
  const existing = await SupplierCatalogueItem.find({ companyId, supplierId: supplier._id }).select("_id reference name").lean<Array<{ _id: ObjectIdT; reference?: string | null; name: string }>>();
  const byReference = new Map(existing.filter((row) => row.reference).map((row) => [String(row.reference).toLowerCase(), row._id]));
  const byName = new Map(existing.map((row) => [row.name.trim().toLowerCase(), row._id]));
  const seen = new Set<string>();
  const operations: Array<Record<string, unknown>> = [];
  for (const [index, entry] of params.input.rows.entries()) {
    const rowNumber = entry.row ?? index + 2;
    const parsed = supplierCatalogueItemSchema.safeParse(entry.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      report.skipped.push({ row: rowNumber, field: String(issue?.path?.[0] ?? "name"), message: issue?.message ?? createI18nKey("purchasing.validation.invalidRow") });
      continue;
    }
    const body = parsed.data;
    const dedupe = (body.reference ? `ref:${body.reference.toLowerCase()}` : `name:${body.name.toLowerCase()}`);
    if (seen.has(dedupe)) {
      report.skipped.push({ row: rowNumber, field: body.reference ? "reference" : "name", message: createI18nKey("purchasing.validation.duplicateInFile") });
      continue;
    }
    seen.add(dedupe);
    const match = body.reference ? byReference.get(body.reference.toLowerCase()) : byName.get(body.name.trim().toLowerCase());
    const fields: Record<string, unknown> = {
      reference: body.reference ?? null,
      name: body.name,
      unit: body.unit ?? null,
      packaging: body.packaging ? { label: body.packaging.label, contentQty: body.packaging.contentQty ?? null } : null,
      category: body.category ?? null,
      updatedBy: oid(params.actorId),
      ...(params.withPrices && body.listPriceExclTax !== undefined ? { listPriceExclTax: body.listPriceExclTax } : {}),
    };
    if (match) {
      report.updated += 1;
      operations.push({ updateOne: { filter: { _id: match, companyId, supplierId: supplier._id }, update: { $set: fields } } });
    } else {
      report.created += 1;
      operations.push({ insertOne: { document: { ...fields, companyId, supplierId: supplier._id, createdBy: oid(params.actorId), priceHistory: [] } } });
    }
  }
  if (!dryRun && operations.length) {
    for (let start = 0; start < operations.length; start += 500) {
      await SupplierCatalogueItem.bulkWrite(operations.slice(start, start + 500) as never, { ordered: false });
    }
    await recordAuditLog({
      entityType: "supplier",
      entityId: String(supplier._id),
      companyId: String(companyId),
      action: "updated",
      fieldName: "catalogue.imported",
      performedBy: params.actorId,
      newValue: { created: report.created, updated: report.updated, skipped: report.skipped.length },
    });
    emitActivityChanged({ userId: params.actorId, type: "updated" });
  }
  return { success: true, data: report };
}

/**
 * §5.3: an offer of a supplier for a stock article / supplier article is remembered (history) and, once accepted,
 * becomes the negotiated price of that supplier's article (created if the supplier had no article for it yet).
 */
export async function rememberSupplierOffer(params: {
  companyId: ObjectIdT;
  supplierId: ObjectIdT;
  supplierItemId?: ObjectIdT | null;
  material?: { _id: ObjectIdT; name: string; unit: string; sku?: string | null } | null;
  description: string;
  unit: string;
  unitPriceExclTax: number;
  deliveryDate: Date | null;
  leadDays: number | null;
  priceRequestId: ObjectIdT;
  accepted: boolean;
  actorId: string;
}): Promise<void> {
  const entry = { unitPriceExclTax: params.unitPriceExclTax, deliveryDate: params.deliveryDate, leadDays: params.leadDays, source: "price_request", priceRequestId: params.priceRequestId, at: new Date() };
  let filter: Record<string, unknown> | null = null;
  if (params.supplierItemId) filter = { _id: params.supplierItemId, companyId: params.companyId, supplierId: params.supplierId };
  else if (params.material) filter = { companyId: params.companyId, supplierId: params.supplierId, materialId: params.material._id };
  const set: Record<string, unknown> = params.accepted ? { negotiatedPriceExclTax: params.unitPriceExclTax, negotiatedAt: new Date(), updatedBy: oid(params.actorId) } : {};
  const update = { $push: { priceHistory: { $each: [entry], $slice: -50 } }, ...(Object.keys(set).length ? { $set: set } : {}) };
  const done = filter ? await SupplierCatalogueItem.updateOne(filter, update) : null;
  if (done && done.matchedCount > 0) return;
  // No article of this supplier for it yet: created on acceptance only (a declined offer stays in the request's history).
  if (!params.accepted) return;
  await SupplierCatalogueItem.create({
    companyId: params.companyId,
    supplierId: params.supplierId,
    reference: null,
    name: params.material?.name ?? params.description,
    unit: params.material?.unit ?? params.unit ?? null,
    materialId: params.material?._id ?? null,
    negotiatedPriceExclTax: params.unitPriceExclTax,
    negotiatedAt: new Date(),
    priceHistory: [entry],
    createdBy: oid(params.actorId),
    updatedBy: oid(params.actorId),
  });
}

/** Search of every supplier catalogue of the company (quote / extra-work report / price request lines). */
export async function searchSupplierCatalogues(params: { scope: TenantScope; q: string; limit: number; withPrices: boolean }): Promise<CatalogueHit[]> {
  await ConnectDb();
  const pattern = new RegExp(escapeRegex(params.q.trim().slice(0, 100)), "i");
  const companyId = params.scope.companyId;
  const rows = await SupplierCatalogueItem.find({ companyId, $or: [{ name: pattern }, { reference: pattern }] })
    .sort({ name: 1, _id: 1 })
    .limit(params.limit)
    .lean<ItemRow[]>();
  if (rows.length === 0) return [];
  const suppliers = await Supplier.find(scopedFilter(params.scope, "user", { _id: { $in: [...new Set(rows.map((row) => String(row.supplierId)))].map(oid) } }))
    .select("_id fullName companyName")
    .lean<Array<{ _id: ObjectIdT; fullName?: string; companyName?: string }>>();
  const names = new Map(suppliers.map((row) => [String(row._id), row.companyName || row.fullName || ""]));
  return rows
    .filter((row) => names.has(String(row.supplierId)))
    .map((row) => ({
      id: String(row._id),
      source: "supplier" as const,
      name: row.name,
      description: row.packaging?.label ? `${row.packaging.label}${row.packaging.contentQty ? ` ${row.packaging.contentQty}` : ""}` : null,
      unit: row.unit ?? null,
      // The user types their own sale price; the purchase price (negotiated, else list) is only a hint, in cents.
      unitPriceExclTax: null,
      purchasePriceExclTax: params.withPrices && typeof (row.negotiatedPriceExclTax ?? row.listPriceExclTax) === "number" ? Math.round(((row.negotiatedPriceExclTax ?? row.listPriceExclTax) as number) * 100) : null,
      vatRate: null,
      reference: row.reference ?? null,
      supplierId: String(row.supplierId),
      supplierName: names.get(String(row.supplierId)) ?? "",
    }));
}

registerSupplierCatalogueSearch(searchSupplierCatalogues);
