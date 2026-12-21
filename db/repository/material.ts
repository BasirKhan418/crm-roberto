/**
 * M06/B3: materials (purchasing / stock catalogue) and their stock ledger. companyId first, always (00-GROUND-RULES §3).
 * Stock caches change ONLY through lib/materials/stock-ledger.ts (adjust / receive below go through it). Money keys
 * (purchasePriceExclTax, unitCostExclTax) are returned here and stripped by the routes when the caller may not see
 * material costs (M06-D5); hidden money inputs are dropped before they reach this repository.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CatalogueItem from "@/db/models/Catelogue";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import Supplier from "@/db/models/Supplier";
import User from "@/db/models/User";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey } from "@/lib/i18n/messages";
import type { StockMovementType } from "@/lib/materials/constants";
import { ledgerFailure, type HttpFailure } from "@/lib/materials/http";
import { isLedgerError, recordMovement, type StockMovementRow } from "@/lib/materials/stock-ledger";
import { roundQty } from "@/lib/money";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { AdjustStockInput, CreateMaterialInput, MaterialListQuery, MovementListQuery, ReceiveStockInput, UpdateMaterialInput } from "@/validators/material.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
export type MaterialResult<T> = { success: true; data: T } | HttpFailure;

const fail = (status: number, key: string, field?: string): HttpFailure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
export const isValidId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

export type MaterialRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  sku?: string | null;
  name: string;
  description?: string | null;
  unit: string;
  category?: string | null;
  catalogueItemId?: ObjectIdT | null;
  defaultSupplierId?: ObjectIdT | null;
  purchasePriceExclTax?: number;
  vatRate?: number;
  reorderLevel?: number;
  stockOnHand?: number;
  stockReserved?: number;
  packaging?: { label?: string | null; contentQty?: number | null } | null;
  wastagePercent?: number;
  location?: string | null;
  externalRef?: { provider?: string | null; id?: string | null } | null;
  isActive?: boolean;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type MaterialView = {
  _id: string;
  sku: string | null;
  name: string;
  description: string | null;
  unit: string;
  category: string | null;
  catalogueItemId: string | null;
  defaultSupplierId: string | null;
  supplier: { _id: string; name: string } | null;
  purchasePriceExclTax: number;
  vatRate: number;
  reorderLevel: number;
  stockOnHand: number;
  stockReserved: number;
  available: number;
  /** Client spec 21 Dec 2026 §5.2. */
  packaging: { label: string; contentQty: number } | null;
  wastagePercent: number;
  location: string | null;
  lowStock: boolean;
  isActive: boolean;
  externalRef: { provider: string | null; id: string | null };
  createdAt: string | null;
  updatedAt: string | null;
};

export type MovementView = {
  _id: string;
  materialId: string;
  type: StockMovementType;
  quantity: number;
  fromReservedQty: number;
  projectId: string | null;
  requirementId: string | null;
  purchaseOrderId: string | null;
  purchaseOrderLineId: string | null;
  mediaId: string | null;
  unitCostExclTax: number | null;
  note: string | null;
  performedBy: { _id: string; name: string } | null;
  occurredAt: string;
};

const MATERIAL_FIELDS = "_id companyId sku name description unit category catalogueItemId defaultSupplierId purchasePriceExclTax vatRate reorderLevel stockOnHand stockReserved packaging wastagePercent location externalRef isActive deletedAt createdAt updatedAt";
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);
const idOrNull = (value: unknown) => (value ? String(value) : null);

async function supplierLabels(scope: TenantScope | null, companyId: ObjectIdT, ids: unknown[]): Promise<Map<string, string>> {
  const valid = [...new Set(ids.filter(Boolean).map(String))].filter(isValidId).map((id) => oid(id));
  if (valid.length === 0) return new Map();
  const filter = scope ? scopedFilter(scope, "user", { _id: { $in: valid } }) : { _id: { $in: valid }, companyId };
  const rows = await Supplier.find(filter).select("_id fullName companyName").lean<Array<{ _id: ObjectIdT; fullName?: string; companyName?: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.companyName || row.fullName || ""]));
}

export function serializeMaterial(row: MaterialRow, suppliers: Map<string, string>): MaterialView {
  const onHand = row.stockOnHand ?? 0;
  const reserved = row.stockReserved ?? 0;
  const available = roundQty(onHand - reserved);
  const supplierId = idOrNull(row.defaultSupplierId);
  return {
    _id: String(row._id),
    sku: row.sku ?? null,
    name: row.name,
    description: row.description ?? null,
    unit: row.unit,
    category: row.category ?? null,
    catalogueItemId: idOrNull(row.catalogueItemId),
    defaultSupplierId: supplierId,
    supplier: supplierId && suppliers.has(supplierId) ? { _id: supplierId, name: suppliers.get(supplierId) as string } : null,
    purchasePriceExclTax: row.purchasePriceExclTax ?? 0,
    vatRate: row.vatRate ?? 17,
    reorderLevel: row.reorderLevel ?? 0,
    stockOnHand: onHand,
    stockReserved: reserved,
    available,
    packaging: row.packaging?.label && (row.packaging.contentQty ?? 0) > 0 ? { label: row.packaging.label, contentQty: row.packaging.contentQty as number } : null,
    wastagePercent: row.wastagePercent ?? 0,
    location: row.location ?? null,
    lowStock: (row.reorderLevel ?? 0) > 0 && available < (row.reorderLevel ?? 0),
    isActive: row.isActive !== false,
    externalRef: { provider: row.externalRef?.provider ?? null, id: row.externalRef?.id ?? null },
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

async function serializeMaterials(scope: TenantScope | null, companyId: ObjectIdT, rows: MaterialRow[]): Promise<MaterialView[]> {
  const suppliers = await supplierLabels(scope, companyId, rows.map((row) => row.defaultSupplierId));
  return rows.map((row) => serializeMaterial(row, suppliers));
}

export async function findMaterial(companyId: IdLike, id: string): Promise<MaterialRow | null> {
  if (!isValidId(id)) return null;
  await ConnectDb();
  return Material.findOne({ _id: oid(id), companyId: oid(companyId), deletedAt: null }).select(MATERIAL_FIELDS).lean<MaterialRow | null>();
}

// ── references ───────────────────────────────────────────────────────────────

async function checkReferences(scope: TenantScope, input: { catalogueItemId?: string | null; defaultSupplierId?: string | null }): Promise<HttpFailure | null> {
  if (input.catalogueItemId && !(await CatalogueItem.exists(scopedFilter(scope, "user", { _id: oid(input.catalogueItemId) })))) {
    return fail(400, "materials.invalidReference", "catalogueItemId");
  }
  if (input.defaultSupplierId && !(await Supplier.exists(scopedFilter(scope, "user", { _id: oid(input.defaultSupplierId) })))) {
    return fail(400, "materials.invalidReference", "defaultSupplierId");
  }
  return null;
}

const isDuplicateSku = (error: unknown) => (error as { code?: number }).code === 11000 && /sku/.test(String((error as { message?: string }).message ?? ""));

// ── list / read ──────────────────────────────────────────────────────────────

export async function listMaterials(params: { companyId: IdLike; scope: TenantScope; query: MaterialListQuery }): Promise<{ items: MaterialView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = params.query;
  const filter: Record<string, unknown> = { companyId, deletedAt: null };
  if (query.isActive !== undefined) filter.isActive = query.isActive ? { $ne: false } : false;
  if (query.category) filter.category = query.category;
  if (query.supplierId) filter.defaultSupplierId = oid(query.supplierId);
  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ name: pattern }, { sku: pattern }];
  }
  if (query.lowStock) filter.$expr = { $and: [{ $gt: ["$reorderLevel", 0] }, { $lt: [{ $subtract: ["$stockOnHand", "$stockReserved"] }, "$reorderLevel"] }] };
  const skip = (query.page - 1) * query.limit;
  const [rows, total] = await Promise.all([
    Material.find(filter).select(MATERIAL_FIELDS).sort({ name: 1, _id: 1 }).skip(skip).limit(query.limit).lean<MaterialRow[]>(),
    Material.countDocuments(filter),
  ]);
  return { items: await serializeMaterials(params.scope, companyId, rows), pagination: buildPagination(query.page, query.limit, total) };
}

export async function getMaterial(params: { companyId: IdLike; scope: TenantScope; id: string }): Promise<MaterialView | null> {
  const row = await findMaterial(params.companyId, params.id);
  if (!row) return null;
  return (await serializeMaterials(params.scope, oid(params.companyId), [row]))[0];
}

// ── create / update / delete ─────────────────────────────────────────────────

export async function createMaterial(params: { companyId: IdLike; scope: TenantScope; actorId: string; input: CreateMaterialInput; ipAddress?: string | null }): Promise<MaterialResult<MaterialView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  const invalid = await checkReferences(params.scope, input);
  if (invalid) return invalid;
  let created: MaterialRow;
  try {
    created = (
      await Material.create({
        companyId,
        sku: input.sku ?? null,
        name: input.name,
        description: input.description ?? null,
        unit: input.unit,
        category: input.category ?? null,
        catalogueItemId: input.catalogueItemId ? oid(input.catalogueItemId) : null,
        defaultSupplierId: input.defaultSupplierId ? oid(input.defaultSupplierId) : null,
        ...(input.purchasePriceExclTax !== undefined ? { purchasePriceExclTax: input.purchasePriceExclTax } : {}),
        ...(input.vatRate !== undefined ? { vatRate: input.vatRate } : {}),
        reorderLevel: input.reorderLevel ?? 0,
        isActive: input.isActive ?? true,
        createdBy: oid(params.actorId),
        updatedBy: oid(params.actorId),
      })
    ).toObject() as MaterialRow;
  } catch (error) {
    if (isDuplicateSku(error)) return fail(409, "materials.skuInUse", "sku");
    throw error;
  }
  await recordAuditLog({
    entityType: "material",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.actorId,
    newValue: { name: created.name, sku: created.sku ?? null, unit: created.unit, purchasePriceExclTax: created.purchasePriceExclTax ?? 0 },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actorId, type: "created" });
  return { success: true, data: (await serializeMaterials(params.scope, companyId, [created]))[0] };
}

const AUDITED_FIELDS = ["sku", "name", "description", "unit", "category", "catalogueItemId", "defaultSupplierId", "purchasePriceExclTax", "vatRate", "reorderLevel", "isActive"] as const;

function auditable(row: Partial<MaterialRow>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of AUDITED_FIELDS) {
    const value = row[key as keyof MaterialRow];
    out[key] = value instanceof mongoose.Types.ObjectId ? String(value) : (value ?? null);
  }
  return out;
}

export async function updateMaterial(params: { companyId: IdLike; scope: TenantScope; actorId: string; id: string; input: UpdateMaterialInput; ipAddress?: string | null }): Promise<MaterialResult<MaterialView>> {
  const companyId = oid(params.companyId);
  const existing = await findMaterial(companyId, params.id);
  if (!existing) return fail(404, "materials.notFound");
  const input = params.input;
  const invalid = await checkReferences(params.scope, input);
  if (invalid) return invalid;
  const set: Record<string, unknown> = { updatedBy: oid(params.actorId) };
  for (const key of AUDITED_FIELDS) {
    const value = input[key as keyof UpdateMaterialInput];
    if (value === undefined) continue;
    set[key] = (key === "catalogueItemId" || key === "defaultSupplierId") && value ? oid(value as string) : value;
  }
  let updated: MaterialRow | null;
  try {
    updated = await Material.findOneAndUpdate({ _id: existing._id, companyId, deletedAt: null }, { $set: set }, { returnDocument: "after", runValidators: true })
      .select(MATERIAL_FIELDS)
      .lean<MaterialRow | null>();
  } catch (error) {
    if (isDuplicateSku(error)) return fail(409, "materials.skuInUse", "sku");
    throw error;
  }
  if (!updated) return fail(404, "materials.notFound");
  await recordEntityFieldDiff({
    entityType: "material",
    entityId: String(existing._id),
    companyId: String(companyId),
    performedBy: params.actorId,
    previous: auditable(existing),
    next: auditable(updated),
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: (await serializeMaterials(params.scope, companyId, [updated]))[0] };
}

/**
 * Soft delete. Refused (409 materials.inUse) while the material still has stock on hand or reserved, an active
 * requirement, or a line on an open purchase order: the ledger and the orders must stay consistent.
 */
export async function deleteMaterial(params: { companyId: IdLike; actorId: string; id: string; ipAddress?: string | null }): Promise<MaterialResult<{ _id: string }>> {
  const companyId = oid(params.companyId);
  const existing = await findMaterial(companyId, params.id);
  if (!existing) return fail(404, "materials.notFound");
  const [requirement, order] = await Promise.all([
    MaterialRequirement.exists({ companyId, materialId: existing._id, deletedAt: null, status: { $nin: ["cancelled", "consumed"] } }),
    PurchaseOrder.exists({ companyId, deletedAt: null, status: { $nin: ["received", "cancelled"] }, "lines.materialId": existing._id }),
  ]);
  if ((existing.stockOnHand ?? 0) !== 0 || (existing.stockReserved ?? 0) !== 0 || requirement || order) return fail(409, "materials.inUse");
  const result = await Material.updateOne({ _id: existing._id, companyId, deletedAt: null }, { $set: { deletedAt: new Date(), isActive: false, updatedBy: oid(params.actorId) } });
  if (result.modifiedCount !== 1) return fail(404, "materials.notFound");
  await recordAuditLog({ entityType: "material", entityId: String(existing._id), companyId: String(companyId), action: "deleted", performedBy: params.actorId, oldValue: { name: existing.name }, ipAddress: params.ipAddress });
  emitActivityChanged({ userId: params.actorId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id) } };
}

// ── ledger ───────────────────────────────────────────────────────────────────

export function serializeMovement(row: StockMovementRow & { mediaId?: ObjectIdT | null }, users: Map<string, string>): MovementView {
  const by = String(row.performedBy);
  return {
    _id: String(row._id),
    materialId: String(row.materialId),
    type: row.type,
    quantity: row.quantity,
    fromReservedQty: row.fromReservedQty ?? 0,
    projectId: idOrNull(row.projectId),
    requirementId: idOrNull(row.requirementId),
    purchaseOrderId: idOrNull(row.purchaseOrderId),
    purchaseOrderLineId: idOrNull(row.purchaseOrderLineId),
    mediaId: idOrNull(row.mediaId),
    unitCostExclTax: row.unitCostExclTax ?? null,
    note: row.note ?? null,
    performedBy: users.has(by) ? { _id: by, name: users.get(by) as string } : null,
    occurredAt: new Date(row.occurredAt).toISOString(),
  };
}

export async function userNames(companyId: ObjectIdT, ids: unknown[]): Promise<Map<string, string>> {
  const valid = [...new Set(ids.filter(Boolean).map(String))].filter(isValidId).map((id) => oid(id));
  if (valid.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: valid }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name ?? ""]));
}

/**
 * Ledger of one material, newest first ({occurredAt:-1, _id:-1}, index stock_movement_material_history).
 * `projectIds` (field staff): only movements without a project or on one of these projects.
 */
export async function listMovements(params: {
  companyId: IdLike;
  id: string;
  query: MovementListQuery;
  projectIds: ObjectIdT[] | null;
}): Promise<{ items: MovementView[]; pagination: PaginationMeta } | null> {
  const companyId = oid(params.companyId);
  const material = await findMaterial(companyId, params.id);
  if (!material) return null;
  const filter: Record<string, unknown> = { companyId, materialId: material._id };
  if (params.query.type) filter.type = params.query.type;
  if (params.projectIds) filter.projectId = { $in: [null, ...params.projectIds] };
  const skip = (params.query.page - 1) * params.query.limit;
  const [rows, total] = await Promise.all([
    StockMovement.find(filter).sort({ occurredAt: -1, _id: -1 }).skip(skip).limit(params.query.limit).lean<Array<StockMovementRow & { mediaId?: ObjectIdT | null }>>(),
    StockMovement.countDocuments(filter),
  ]);
  const users = await userNames(companyId, rows.map((row) => row.performedBy));
  return { items: rows.map((row) => serializeMovement(row, users)), pagination: buildPagination(params.query.page, params.query.limit, total) };
}

export type StockChange = { material: MaterialView; movement: MovementView };

async function stockChange(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  actorId: string;
  materialId: ObjectIdT;
  type: StockMovementType;
  quantity: number;
  unitCostExclTax?: number | null;
  note?: string | null;
  ipAddress?: string | null;
}): Promise<MaterialResult<StockChange>> {
  try {
    const recorded = await recordMovement(
      { companyId: params.companyId, materialId: params.materialId, type: params.type, quantity: params.quantity, unitCostExclTax: params.unitCostExclTax ?? null, note: params.note ?? null, userId: params.actorId },
      { ipAddress: params.ipAddress }
    );
    const material = await findMaterial(params.companyId, String(params.materialId));
    const users = await userNames(params.companyId, [params.actorId]);
    return {
      success: true,
      data: { material: (await serializeMaterials(params.scope, params.companyId, [material as MaterialRow]))[0], movement: serializeMovement(recorded.movement, users) },
    };
  } catch (error) {
    if (isLedgerError(error)) return ledgerFailure(error);
    throw error;
  }
}

/** POST /api/materials/[id]/adjust (materials:manage): signed correction of the stock on hand, the reason is required. */
export async function adjustStock(params: { companyId: IdLike; scope: TenantScope; actorId: string; id: string; input: AdjustStockInput; ipAddress?: string | null }): Promise<MaterialResult<StockChange>> {
  const companyId = oid(params.companyId);
  const material = await findMaterial(companyId, params.id);
  if (!material) return fail(404, "materials.notFound");
  return stockChange({ companyId, scope: params.scope, actorId: params.actorId, materialId: material._id, type: "adjustment", quantity: params.input.quantity, note: params.input.reason, ipAddress: params.ipAddress });
}

/** POST /api/materials/[id]/receive (materials:edit): receipt without a purchase order (e.g. counter purchase). */
export async function receiveStock(params: { companyId: IdLike; scope: TenantScope; actorId: string; id: string; input: ReceiveStockInput; ipAddress?: string | null }): Promise<MaterialResult<StockChange>> {
  const companyId = oid(params.companyId);
  const material = await findMaterial(companyId, params.id);
  if (!material) return fail(404, "materials.notFound");
  return stockChange({
    companyId,
    scope: params.scope,
    actorId: params.actorId,
    materialId: material._id,
    type: "receipt",
    quantity: params.input.quantity,
    unitCostExclTax: params.input.unitCostExclTax ?? null,
    note: params.input.note ?? null,
    ipAddress: params.ipAddress,
  });
}
