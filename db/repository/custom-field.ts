/**
 * M02/B2: custom field definitions repository. Every function takes companyId first and every query
 * is filtered by it (00-GROUND-RULES §3). Definitions are never hard-deleted (archive / restore).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import {
  MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY,
  type CustomFieldDefinitionLike,
  type CustomFieldEntity,
} from "@/lib/custom-fields/constants";
import { recordModelFor } from "@/lib/custom-fields/entity-models";
import { createI18nKey } from "@/lib/i18n/messages";
import { checkDefinitionRules, type CreateCustomFieldInput, type UpdateCustomFieldInput } from "@/validators/custom-field.schema";

export type CustomFieldDefinitionRecord = CustomFieldDefinitionLike & {
  _id: mongoose.Types.ObjectId;
  companyId: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type Failure = { success: false; status: number; message: string; field?: string };
type Result<T> = { success: true; data: T } | Failure;

const fail = (status: number, key: string): Failure => ({ success: false, status, message: createI18nKey(key) });

function oid(value: string | mongoose.Types.ObjectId): mongoose.Types.ObjectId {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: string): boolean {
  return /^[a-f0-9]{24}$/i.test(value);
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: number }).code === 11000);
}

/** Fields compared for the audit diff (flattened, JSON for nested values). */
function auditSnapshot(def: Partial<CustomFieldDefinitionRecord>): Record<string, unknown> {
  return {
    label: def.label,
    options: def.options,
    unit: def.unit ?? null,
    allowedUnits: def.allowedUnits ?? [],
    decimals: def.decimals,
    required: def.required,
    helpText: def.helpText ?? null,
    showInForm: def.showInForm,
    showInList: def.showInList,
    filterable: def.filterable,
    showOnPdf: def.showOnPdf,
    includeInExport: def.includeInExport,
  };
}

export async function listDefinitions(params: {
  companyId: string | mongoose.Types.ObjectId;
  entity?: CustomFieldEntity;
  includeArchived?: boolean;
}): Promise<CustomFieldDefinitionRecord[]> {
  await ConnectDb();
  const filter: Record<string, unknown> = { companyId: oid(params.companyId) };
  if (params.entity) filter.entity = params.entity;
  if (!params.includeArchived) filter.archivedAt = null;
  return CustomFieldDefinition.find(filter)
    .sort({ entity: 1, order: 1, createdAt: 1 })
    .lean<CustomFieldDefinitionRecord[]>();
}

export async function getDefinition(params: { companyId: string | mongoose.Types.ObjectId; id: string }) {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  return CustomFieldDefinition.findOne({ _id: oid(params.id), companyId: oid(params.companyId) }).lean<CustomFieldDefinitionRecord | null>();
}

async function countActive(companyId: mongoose.Types.ObjectId, entity: CustomFieldEntity) {
  return CustomFieldDefinition.countDocuments({ companyId, entity, archivedAt: null });
}

export async function createDefinition(params: {
  companyId: string | mongoose.Types.ObjectId;
  userId: string;
  payload: CreateCustomFieldInput;
  ipAddress?: string | null;
}): Promise<Result<CustomFieldDefinitionRecord>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { payload } = params;

  if ((await countActive(companyId, payload.entity)) >= MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY) {
    return fail(409, "customFields.limitReached");
  }

  const last = await CustomFieldDefinition.findOne({ companyId, entity: payload.entity })
    .sort({ order: -1 })
    .select("order")
    .lean<{ order?: number } | null>();

  try {
    const created = await CustomFieldDefinition.create({
      companyId,
      entity: payload.entity,
      key: payload.key,
      label: payload.label,
      type: payload.type,
      options: payload.type === "list" ? (payload.options ?? []) : [],
      multiple: payload.type === "list" ? Boolean(payload.multiple) : false,
      unit: payload.type === "amount_unit" ? (payload.unit ?? null) : null,
      allowedUnits: payload.type === "amount_unit" ? (payload.allowedUnits ?? []) : [],
      decimals: payload.decimals ?? 2,
      required: payload.required ?? false,
      helpText: payload.helpText ?? { en: null, fr: null },
      showInForm: payload.showInForm ?? true,
      showInList: payload.showInList ?? false,
      filterable: payload.filterable ?? false,
      showOnPdf: payload.showOnPdf ?? false,
      includeInExport: payload.includeInExport ?? true,
      order: (last?.order ?? -1) + 1,
      createdBy: oid(params.userId),
    });
    const data = created.toObject() as unknown as CustomFieldDefinitionRecord;
    await recordAuditLog({
      entityType: "customField",
      entityId: String(data._id),
      companyId: String(companyId),
      action: "created",
      performedBy: params.userId,
      fieldName: `${data.entity}.${data.key}`,
      newValue: auditSnapshot(data),
      ipAddress: params.ipAddress,
    });
    return { success: true, data };
  } catch (error) {
    if (isDuplicateKeyError(error)) return fail(409, "customFields.duplicateKey");
    throw error;
  }
}

/** Option values removed by an update that some record of the company still uses. */
async function usedRemovedOptions(
  companyId: mongoose.Types.ObjectId,
  existing: CustomFieldDefinitionRecord,
  nextValues: Set<string>
): Promise<string[]> {
  const removed = (existing.options ?? []).map((option) => option.value).filter((value) => !nextValues.has(value));
  if (removed.length === 0) return [];
  const model = recordModelFor(existing.entity);
  if (!model) return [];
  const used: string[] = [];
  for (const value of removed) {
    // Native collection: matches both single values and arrays (multiple) without schema casting.
    const count = await model.collection.countDocuments({ companyId, [`customFields.${existing.key}`]: value }, { limit: 1 });
    if (count > 0) used.push(value);
  }
  return used;
}

export async function updateDefinition(params: {
  companyId: string | mongoose.Types.ObjectId;
  id: string;
  userId: string;
  payload: UpdateCustomFieldInput;
  ipAddress?: string | null;
}): Promise<Result<CustomFieldDefinitionRecord>> {
  const companyId = oid(params.companyId);
  const existing = await getDefinition({ companyId, id: params.id });
  if (!existing) return fail(404, "customFields.notFound");

  const { payload } = params;
  const merged = {
    entity: existing.entity,
    type: existing.type,
    options: payload.options ?? existing.options ?? [],
    unit: payload.unit !== undefined ? payload.unit : existing.unit,
    allowedUnits: payload.allowedUnits ?? existing.allowedUnits ?? [],
    required: payload.required ?? existing.required,
    showInForm: payload.showInForm ?? existing.showInForm,
    showOnPdf: payload.showOnPdf ?? existing.showOnPdf,
  };

  // Re-check the cross-field rules on the merged definition (e.g. clearing the unit of an amount field).
  const issues = checkDefinitionRules(merged);
  if (issues.length > 0) return { success: false, status: 400, message: createI18nKey(issues[0].message), field: issues[0].path };

  if (payload.options && existing.type === "list") {
    const used = await usedRemovedOptions(companyId, existing, new Set(payload.options.map((option) => option.value)));
    if (used.length > 0) return fail(409, "customFields.optionInUse");
  }

  const set: Record<string, unknown> = { updatedBy: oid(params.userId) };
  if (payload.label) set.label = payload.label;
  if (payload.options && existing.type === "list") set.options = payload.options;
  if (payload.unit !== undefined && existing.type === "amount_unit") set.unit = payload.unit;
  if (payload.allowedUnits && existing.type === "amount_unit") set.allowedUnits = payload.allowedUnits;
  if (payload.decimals !== undefined) set.decimals = payload.decimals;
  if (payload.helpText) set.helpText = payload.helpText;
  for (const flag of ["required", "showInForm", "showInList", "filterable", "showOnPdf", "includeInExport"] as const) {
    if (payload[flag] !== undefined) set[flag] = payload[flag];
  }

  const updated = await CustomFieldDefinition.findOneAndUpdate(
    { _id: existing._id, companyId },
    { $set: set },
    { returnDocument: "after", runValidators: true }
  ).lean<CustomFieldDefinitionRecord | null>();
  if (!updated) return fail(404, "customFields.notFound");

  await recordEntityFieldDiff({
    entityType: "customField",
    entityId: String(updated._id),
    companyId: String(companyId),
    performedBy: params.userId,
    previous: auditSnapshot(existing),
    next: auditSnapshot(updated),
    ipAddress: params.ipAddress,
  });

  return { success: true, data: updated };
}

async function setArchived(params: {
  companyId: string | mongoose.Types.ObjectId;
  id: string;
  userId: string;
  archived: boolean;
  ipAddress?: string | null;
}): Promise<Result<CustomFieldDefinitionRecord>> {
  const companyId = oid(params.companyId);
  const existing = await getDefinition({ companyId, id: params.id });
  if (!existing) return fail(404, "customFields.notFound");

  if (!params.archived && existing.archivedAt) {
    if ((await countActive(companyId, existing.entity)) >= MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY) {
      return fail(409, "customFields.limitReached");
    }
  }

  const updated = await CustomFieldDefinition.findOneAndUpdate(
    { _id: existing._id, companyId },
    { $set: { archivedAt: params.archived ? (existing.archivedAt ?? new Date()) : null, updatedBy: oid(params.userId) } },
    { returnDocument: "after" }
  ).lean<CustomFieldDefinitionRecord | null>();
  if (!updated) return fail(404, "customFields.notFound");

  if (Boolean(existing.archivedAt) !== params.archived) {
    await recordAuditLog({
      entityType: "customField",
      entityId: String(updated._id),
      companyId: String(companyId),
      action: params.archived ? "archived" : "restored",
      performedBy: params.userId,
      fieldName: "archivedAt",
      oldValue: existing.archivedAt ?? null,
      newValue: updated.archivedAt ?? null,
      ipAddress: params.ipAddress,
    });
  }
  return { success: true, data: updated };
}

export function archiveDefinition(params: { companyId: string | mongoose.Types.ObjectId; id: string; userId: string; ipAddress?: string | null }) {
  return setArchived({ ...params, archived: true });
}

export function restoreDefinition(params: { companyId: string | mongoose.Types.ObjectId; id: string; userId: string; ipAddress?: string | null }) {
  return setArchived({ ...params, archived: false });
}

/** Sets `order` = index in `orderedIds`. Every id must belong to the company AND the entity, else 400. */
export async function reorderDefinitions(params: {
  companyId: string | mongoose.Types.ObjectId;
  entity: CustomFieldEntity;
  orderedIds: string[];
  userId: string;
  ipAddress?: string | null;
}): Promise<Result<CustomFieldDefinitionRecord[]>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const unique = [...new Set(params.orderedIds)];
  if (unique.length !== params.orderedIds.length) return fail(400, "customFields.invalidOrder");

  const ids = unique.map((id) => oid(id));
  const count = await CustomFieldDefinition.countDocuments({ _id: { $in: ids }, companyId, entity: params.entity });
  if (count !== ids.length) return fail(400, "customFields.invalidOrder");

  await CustomFieldDefinition.bulkWrite(
    ids.map((id, index) => ({
      updateOne: { filter: { _id: id, companyId, entity: params.entity }, update: { $set: { order: index, updatedBy: oid(params.userId) } } },
    }))
  );

  await recordAuditLog({
    entityType: "customField",
    entityId: params.entity,
    companyId: String(companyId),
    action: "reordered",
    performedBy: params.userId,
    fieldName: "order",
    newValue: unique,
    ipAddress: params.ipAddress,
  });

  return { success: true, data: await listDefinitions({ companyId, entity: params.entity, includeArchived: true }) };
}
