/**
 * M06/B3: project material requirements (what a project physically needs; the quoted work items are NEVER written
 * from here, M06 §9) and the stock actions on them (reserve / release / consume through the inventory provider, i.e.
 * the transactional stock ledger). companyId first, always. The project gate (assertProjectAccess) runs in the routes;
 * every function here takes the already-checked project id and still filters by { companyId, projectId }.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import ProjectMedia from "@/db/models/ProjectMedia";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import WorkItem from "@/db/models/WorkItem";
import { recordAuditLog } from "@/db/repository/audit";
import { projectMaterialCosts, projectMaterialFlows } from "@/db/repository/project-material-flow";
import { findMaterial, isValidId, serializeMovement, userNames, type MovementView } from "@/db/repository/material";
import { emitActivityChanged } from "@/lib/activity-events";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { createI18nKey } from "@/lib/i18n/messages";
import type { MaterialRequirementStatus, PurchaseOrderRiskFlag, PurchaseOrderStatus } from "@/lib/materials/constants";
import { ledgerFailure, type HttpFailure } from "@/lib/materials/http";
import { getInventoryProvider } from "@/lib/materials/inventory-provider";
import { computePurchaseOrderRiskFlags, overviewTotals, requirementShortage, type OverviewTotals } from "@/lib/materials/overview";
import {
  auditMovement,
  deriveRequirementStatus,
  inTransaction,
  isLedgerError,
  LedgerError,
  recordMovementInSession,
  remainingNeed,
  type RecordedMovement,
  type RequirementRow,
} from "@/lib/materials/stock-ledger";
import { spreadOverRequirements, type MaterialFlow } from "@/lib/materials/project-flow";
import { roundQty } from "@/lib/money";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { ConsumeInput, CreateRequirementInput, FromWorkItemsInput, ReleaseInput, RequirementListQuery, ReserveInput, UpdateRequirementInput } from "@/validators/material.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
export type RequirementResult<T> = { success: true; data: T } | HttpFailure;

const fail = (status: number, key: string, field?: string): HttpFailure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

type MaterialLabel = { _id: ObjectIdT; name: string; unit: string; sku?: string | null; purchasePriceExclTax?: number; stockOnHand?: number; stockReserved?: number };
type WorkItemLabel = { _id: ObjectIdT; number?: string | null; description: string; unit?: string | null; contractQuantity?: number; kind?: string };

export type RequirementView = {
  _id: string;
  projectId: string;
  materialId: string;
  material: { _id: string; name: string; unit: string; sku: string | null } | null;
  workItemId: string | null;
  workItem: { _id: string; number: string | null; description: string } | null;
  requiredQty: number;
  reservedQty: number;
  orderedQty: number;
  siteQty?: number;
  receivedQty: number;
  consumedQty: number;
  shortage: number;
  status: MaterialRequirementStatus;
  neededBy: string | null;
  notes: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

type RequirementDoc = RequirementRow & { createdAt?: Date; updatedAt?: Date; createdBy?: ObjectIdT };

const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);

async function labels(companyId: ObjectIdT, rows: RequirementDoc[]) {
  const materialIds = [...new Set(rows.map((row) => String(row.materialId)))].map((id) => oid(id));
  const workItemIds = [...new Set(rows.map((row) => row.workItemId).filter(Boolean).map(String))].map((id) => oid(id));
  const [materials, workItems] = await Promise.all([
    materialIds.length
      ? Material.find({ _id: { $in: materialIds }, companyId }).select("_id name unit sku purchasePriceExclTax stockOnHand stockReserved").lean<MaterialLabel[]>()
      : Promise.resolve([] as MaterialLabel[]),
    workItemIds.length ? WorkItem.find({ _id: { $in: workItemIds }, companyId }).select("_id number description").lean<WorkItemLabel[]>() : Promise.resolve([] as WorkItemLabel[]),
  ]);
  return { materials: new Map(materials.map((row) => [String(row._id), row])), workItems: new Map(workItems.map((row) => [String(row._id), row])) };
}

function serialize(row: RequirementDoc, maps: Awaited<ReturnType<typeof labels>>): RequirementView {
  const material = maps.materials.get(String(row.materialId));
  const workItem = row.workItemId ? maps.workItems.get(String(row.workItemId)) : undefined;
  return {
    _id: String(row._id),
    projectId: String(row.projectId),
    materialId: String(row.materialId),
    material: material ? { _id: String(material._id), name: material.name, unit: material.unit, sku: material.sku ?? null } : null,
    workItemId: row.workItemId ? String(row.workItemId) : null,
    workItem: workItem ? { _id: String(workItem._id), number: workItem.number ?? null, description: workItem.description } : null,
    requiredQty: row.requiredQty,
    reservedQty: row.reservedQty ?? 0,
    orderedQty: row.orderedQty ?? 0,
    receivedQty: row.receivedQty ?? 0,
    consumedQty: row.consumedQty ?? 0,
    shortage: requirementShortage({ requiredQty: row.requiredQty, reservedQty: row.reservedQty ?? 0, orderedQty: row.orderedQty ?? 0, receivedQty: row.receivedQty ?? 0, consumedQty: row.consumedQty ?? 0, siteQty: row.siteQty ?? 0 }),
    status: row.status,
    neededBy: row.neededBy ? dateToDay(row.neededBy) : null,
    notes: row.notes ?? null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function serializeRequirements(companyId: IdLike, rows: RequirementDoc[]): Promise<RequirementView[]> {
  const maps = await labels(oid(companyId), rows);
  return rows.map((row) => serialize(row, maps));
}

export async function findRequirement(companyId: IdLike, projectId: IdLike, id: string): Promise<RequirementDoc | null> {
  if (!isValidId(id)) return null;
  await ConnectDb();
  return MaterialRequirement.findOne({ _id: oid(id), companyId: oid(companyId), projectId: oid(projectId), deletedAt: null }).lean<RequirementDoc | null>();
}

// ── list / create / update / delete ─────────────────────────────────────────

export async function listRequirements(params: { companyId: IdLike; projectId: IdLike; query: RequirementListQuery }): Promise<{ items: RequirementView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const filter: Record<string, unknown> = { companyId, projectId: oid(params.projectId), deletedAt: null };
  if (params.query.status) filter.status = params.query.status;
  const skip = (params.query.page - 1) * params.query.limit;
  const [rows, total] = await Promise.all([
    MaterialRequirement.find(filter).sort({ createdAt: 1, _id: 1 }).skip(skip).limit(params.query.limit).lean<RequirementDoc[]>(),
    MaterialRequirement.countDocuments(filter),
  ]);
  return { items: await serializeRequirements(companyId, rows), pagination: buildPagination(params.query.page, params.query.limit, total) };
}

/** materialId: a live material of the company (400 materialId); workItemId: a live work item of the SAME project (400 workItemId). */
async function checkRequirementRefs(companyId: ObjectIdT, projectId: ObjectIdT, input: { materialId?: string; workItemId?: string | null }): Promise<HttpFailure | null> {
  if (input.materialId && !(await findMaterial(companyId, input.materialId))) return fail(400, "materials.invalidReference", "materialId");
  if (input.workItemId && !(await WorkItem.exists({ _id: oid(input.workItemId), companyId, projectId, deletedAt: null }))) return fail(400, "materials.invalidReference", "workItemId");
  return null;
}

export async function createRequirement(params: { companyId: IdLike; projectId: IdLike; actorId: string; input: CreateRequirementInput; ipAddress?: string | null }): Promise<RequirementResult<RequirementView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const input = params.input;
  const invalid = await checkRequirementRefs(companyId, projectId, input);
  if (invalid) return invalid;
  const created = (
    await MaterialRequirement.create({
      companyId,
      projectId,
      materialId: oid(input.materialId),
      workItemId: input.workItemId ? oid(input.workItemId) : null,
      requiredQty: input.requiredQty,
      neededBy: input.neededBy ? dayToDate(input.neededBy) : null,
      notes: input.notes ?? null,
      status: "open",
      createdBy: oid(params.actorId),
      updatedBy: oid(params.actorId),
    })
  ).toObject() as RequirementDoc;
  await recordAuditLog({
    entityType: "materialRequirement",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.actorId,
    newValue: { projectId: String(projectId), materialId: input.materialId, requiredQty: input.requiredQty, workItemId: input.workItemId ?? null, neededBy: input.neededBy ?? null },
    ipAddress: params.ipAddress,
  });
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  emitActivityChanged({ userId: params.actorId, type: "created" });
  return { success: true, data: (await serializeRequirements(companyId, [created]))[0] };
}

const auditable = (row: RequirementDoc) => ({
  requiredQty: row.requiredQty,
  workItemId: row.workItemId ? String(row.workItemId) : null,
  neededBy: row.neededBy ? dateToDay(row.neededBy) : null,
  notes: row.notes ?? null,
  status: row.status,
});

/**
 * requiredQty never below what is already reserved + consumed (400 requiredQty); the status is re-derived. Read and
 * write in one transaction so a concurrent stock movement on the requirement is never overwritten.
 */
export async function updateRequirement(params: {
  companyId: IdLike;
  projectId: IdLike;
  actorId: string;
  id: string;
  input: UpdateRequirementInput;
  ipAddress?: string | null;
}): Promise<RequirementResult<RequirementView>> {
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const existing = await findRequirement(companyId, projectId, params.id);
  if (!existing) return fail(404, "materials.requirementNotFound");
  const input = params.input;
  const invalid = await checkRequirementRefs(companyId, projectId, { workItemId: input.workItemId });
  if (invalid) return invalid;

  const outcome = await inTransaction(async (session) => {
    const current = await MaterialRequirement.findOne({ _id: existing._id, companyId, projectId, deletedAt: null }).session(session).lean<RequirementDoc | null>();
    if (!current) return { failure: fail(404, "materials.requirementNotFound") };
    if (current.status === "cancelled") return { failure: fail(409, "materials.ledger.requirementClosed") };
    const requiredQty = input.requiredQty ?? current.requiredQty;
    if (requiredQty < roundQty((current.reservedQty ?? 0) + (current.consumedQty ?? 0))) return { failure: fail(400, "materials.validation.requiredBelowCovered", "requiredQty") };
    const set: Record<string, unknown> = { updatedBy: oid(params.actorId), requiredQty };
    if (input.workItemId !== undefined) set.workItemId = input.workItemId ? oid(input.workItemId) : null;
    if (input.neededBy !== undefined) set.neededBy = input.neededBy ? dayToDate(input.neededBy) : null;
    if (input.notes !== undefined) set.notes = input.notes ?? null;
    set.status = deriveRequirementStatus({ ...current, requiredQty });
    const updated = await MaterialRequirement.findOneAndUpdate({ _id: current._id, companyId }, { $set: set }, { returnDocument: "after", session }).lean<RequirementDoc>();
    return { before: current, updated: updated as RequirementDoc };
  });
  if ("failure" in outcome) return outcome.failure as HttpFailure;

  const before = auditable(outcome.before);
  const after = auditable(outcome.updated);
  const changed = (Object.keys(after) as Array<keyof typeof after>).filter((key) => before[key] !== after[key]);
  if (changed.length) {
    await recordAuditLog({
      entityType: "materialRequirement",
      entityId: String(existing._id),
      companyId: String(companyId),
      action: "updated",
      performedBy: params.actorId,
      oldValue: Object.fromEntries(changed.map((key) => [key, before[key]])),
      newValue: Object.fromEntries(changed.map((key) => [key, after[key]])),
      ipAddress: params.ipAddress,
    });
  }
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: (await serializeRequirements(companyId, [outcome.updated]))[0] };
}

/**
 * Soft delete (status cancelled + deletedAt). Refused (409) while quantities are still expected on a purchase order
 * (cancel or close the order first). Any remaining reservation is released through the ledger in the SAME
 * transaction, so the stock caches stay equal to the replay.
 */
export async function deleteRequirement(params: { companyId: IdLike; projectId: IdLike; actorId: string; id: string; ipAddress?: string | null }): Promise<RequirementResult<{ _id: string }>> {
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const existing = await findRequirement(companyId, projectId, params.id);
  if (!existing) return fail(404, "materials.requirementNotFound");
  let released: RecordedMovement | null = null;
  try {
    const failure = await inTransaction(async (session) => {
      released = null;
      const current = await MaterialRequirement.findOne({ _id: existing._id, companyId, projectId, deletedAt: null }).session(session).lean<RequirementDoc | null>();
      if (!current) return fail(404, "materials.requirementNotFound");
      if (roundQty((current.orderedQty ?? 0) - (current.receivedQty ?? 0)) > 0) return fail(409, "materials.requirementOnOrder");
      if ((current.reservedQty ?? 0) > 0 && current.status !== "cancelled") {
        released = await recordMovementInSession(session, {
          companyId,
          materialId: current.materialId,
          requirementId: current._id,
          type: "release",
          quantity: current.reservedQty,
          note: "requirement deleted",
          userId: params.actorId,
        });
      }
      await MaterialRequirement.updateOne({ _id: current._id, companyId }, { $set: { deletedAt: new Date(), status: "cancelled", updatedBy: oid(params.actorId) } }, { session });
      return null;
    });
    if (failure) return failure;
  } catch (error) {
    if (isLedgerError(error)) return ledgerFailure(error);
    throw error;
  }
  if (released) await auditMovement(released, { companyId, userId: params.actorId, ipAddress: params.ipAddress });
  await recordAuditLog({
    entityType: "materialRequirement",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.actorId,
    oldValue: auditable(existing),
    ipAddress: params.ipAddress,
  });
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  emitActivityChanged({ userId: params.actorId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id) } };
}

// ── stock actions ────────────────────────────────────────────────────────────

export type StockActionView = {
  requirement: RequirementView;
  material: { _id: string; stockOnHand: number; stockReserved: number; available: number };
  movement: MovementView;
};

async function actionView(companyId: ObjectIdT, recorded: RecordedMovement, actorId: string): Promise<StockActionView> {
  const requirement = await MaterialRequirement.findOne({ _id: recorded.movement.requirementId, companyId }).lean<RequirementDoc>();
  const users = await userNames(companyId, [actorId]);
  return {
    requirement: (await serializeRequirements(companyId, [requirement as RequirementDoc]))[0],
    material: {
      _id: String(recorded.movement.materialId),
      stockOnHand: recorded.stock.onHand,
      stockReserved: recorded.stock.reserved,
      available: roundQty(recorded.stock.onHand - recorded.stock.reserved),
    },
    movement: serializeMovement(recorded.movement, users),
  };
}

async function runStockAction(companyId: ObjectIdT, actorId: string, action: () => Promise<RecordedMovement>): Promise<RequirementResult<StockActionView>> {
  try {
    const recorded = await action();
    await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
    return { success: true, data: await actionView(companyId, recorded, actorId) };
  } catch (error) {
    if (isLedgerError(error)) return ledgerFailure(error);
    throw error;
  }
}

/** Reserve stock for a requirement; no quantity → min(available, required − reserved − consumed). */
export async function reserveRequirement(params: { companyId: IdLike; projectId: IdLike; actorId: string; id: string; input: ReserveInput; ipAddress?: string | null }): Promise<RequirementResult<StockActionView>> {
  const companyId = oid(params.companyId);
  const requirement = await findRequirement(companyId, params.projectId, params.id);
  if (!requirement) return fail(404, "materials.requirementNotFound");
  let quantity = params.input.quantity;
  if (quantity === undefined) {
    const need = remainingNeed(requirement);
    if (need <= 0) return ledgerFailure(new LedgerError("EXCEEDS_REQUIREMENT"));
    const availability = await getInventoryProvider().getAvailability(String(companyId), [String(requirement.materialId)]);
    quantity = Math.min(need, availability[String(requirement.materialId)]?.available ?? 0);
    if (quantity <= 0) return ledgerFailure(new LedgerError("INSUFFICIENT_AVAILABLE"));
  }
  const reserved = quantity;
  return runStockAction(companyId, params.actorId, () =>
    getInventoryProvider().reserve({ companyId: String(companyId), userId: params.actorId, materialId: String(requirement.materialId), requirementId: String(requirement._id), quantity: reserved })
  );
}

export async function releaseRequirement(params: { companyId: IdLike; projectId: IdLike; actorId: string; id: string; input: ReleaseInput; ipAddress?: string | null }): Promise<RequirementResult<StockActionView>> {
  const companyId = oid(params.companyId);
  const requirement = await findRequirement(companyId, params.projectId, params.id);
  if (!requirement) return fail(404, "materials.requirementNotFound");
  return runStockAction(companyId, params.actorId, () =>
    getInventoryProvider().release({ companyId: String(companyId), userId: params.actorId, materialId: String(requirement.materialId), requirementId: String(requirement._id), quantity: params.input.quantity })
  );
}

/** Site consumption (drawn from the requirement's reservation first). mediaId: a photo of the same company AND project. */
export async function consumeRequirement(params: { companyId: IdLike; projectId: IdLike; actorId: string; id: string; input: ConsumeInput; ipAddress?: string | null }): Promise<RequirementResult<StockActionView>> {
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const requirement = await findRequirement(companyId, projectId, params.id);
  if (!requirement) return fail(404, "materials.requirementNotFound");
  if (params.input.mediaId && !(await ProjectMedia.exists({ _id: oid(params.input.mediaId), companyId, projectId, deletedAt: null }))) {
    return fail(400, "materials.invalidReference", "mediaId");
  }
  return runStockAction(companyId, params.actorId, async () => {
    // Client report 24 Dec 2026 P1-09: what is used comes first from what is already on site (delivered there, or loaded
    // before: its cost is counted once), then from the depot.
    const moves = await inTransaction(async (session) => {
      const flow = (await projectMaterialFlows({ companyId, projectId, materialIds: [requirement.materialId], session })).get(String(requirement.materialId));
      const fromSite = roundQty(Math.min(params.input.quantity, flow?.onSite ?? 0));
      const fromDepot = roundQty(params.input.quantity - fromSite);
      const base = { companyId, materialId: requirement.materialId, requirementId: requirement._id, note: params.input.note ?? null, mediaId: params.input.mediaId ?? null, userId: params.actorId };
      const out: RecordedMovement[] = [];
      if (fromSite > 0) out.push(await recordMovementInSession(session, { ...base, type: "site_consumption", quantity: fromSite }));
      if (fromDepot > 0 || out.length === 0) out.push(await recordMovementInSession(session, { ...base, type: "consumption", quantity: fromDepot > 0 ? fromDepot : params.input.quantity }));
      return out;
    });
    const recorded = moves[moves.length - 1];
    for (const move of moves) await auditMovement(move, { companyId, userId: params.actorId, ipAddress: params.ipAddress });
    await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
    emitActivityChanged({ userId: params.actorId, type: "updated" });
    return recorded;
  });
}

// ── overview ─────────────────────────────────────────────────────────────────

export type OverviewItem = RequirementView & { available: number; riskFlags: PurchaseOrderRiskFlag[] };
export type MaterialsOverview = { projectId: string; items: OverviewItem[]; totals: OverviewTotals };

type OverviewOrder = { _id: ObjectIdT; status: PurchaseOrderStatus; expectedDeliveryDate?: Date | null; riskFlags?: PurchaseOrderRiskFlag[]; lines: Array<{ requirementId?: ObjectIdT | null }> };

/**
 * Client report 24 Dec 2026 P1-09: « commandé », « livré » and « manque » of the needs of a project from its real orders,
 * deliveries and loads (projectMaterialFlows), so « Matériaux » says the same as the two other blocks — also for an
 * order that was not made from the need. Several needs of one material share its quantities in order.
 */
export function quantitiesByRequirement(
  rows: ReadonlyArray<Pick<RequirementDoc, "_id" | "materialId" | "requiredQty" | "reservedQty" | "orderedQty" | "receivedQty" | "consumedQty" | "siteQty" | "status">>,
  flows: ReadonlyMap<string, MaterialFlow>
): Map<string, { orderedQty: number; receivedQty: number; onSiteQty: number; shortage: number }> {
  const result = new Map<string, { orderedQty: number; receivedQty: number; onSiteQty: number; shortage: number }>();
  const groups = new Map<string, typeof rows[number][]>();
  for (const row of rows) if (row.status !== "cancelled") groups.set(String(row.materialId), [...(groups.get(String(row.materialId)) ?? []), row]);
  for (const [materialId, group] of groups) {
    const flow = flows.get(materialId);
    if (!flow) continue;
    const needs = group.map((row) => row.requiredQty);
    const ordered = spreadOverRequirements(flow.ordered, needs);
    const delivered = spreadOverRequirements(flow.delivered, needs);
    const onSite = spreadOverRequirements(flow.onSite, needs);
    const covered = spreadOverRequirements(roundQty(flow.delivered + flow.pending), needs);
    group.forEach((row, index) => {
      const counted = requirementShortage({ requiredQty: row.requiredQty, reservedQty: row.reservedQty ?? 0, orderedQty: row.orderedQty ?? 0, receivedQty: row.receivedQty ?? 0, consumedQty: row.consumedQty ?? 0, siteQty: row.siteQty ?? 0 });
      const real = Math.max(0, roundQty(row.requiredQty - (row.reservedQty ?? 0) - covered[index]));
      result.set(String(row._id), { orderedQty: ordered[index], receivedQty: delivered[index], onSiteQty: onSite[index], shortage: Math.min(counted, real) });
    });
  }
  return result;
}

/** Per requirement: quantities, shortage, status, neededBy, the material's free stock and the risk flags of the open POs serving it. */
export async function getMaterialsOverview(params: { companyId: IdLike; projectId: IdLike; now?: Date }): Promise<MaterialsOverview> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const now = params.now ?? new Date();
  const rows = await MaterialRequirement.find({ companyId, projectId, deletedAt: null }).sort({ createdAt: 1, _id: 1 }).limit(1000).lean<RequirementDoc[]>();
  const ids = rows.map((row) => row._id);
  const [maps, orders, costs, flows] = await Promise.all([
    labels(companyId, rows),
    ids.length
      ? PurchaseOrder.find({ companyId, deletedAt: null, status: { $ne: "cancelled" }, "lines.requirementId": { $in: ids } })
          .select("_id status expectedDeliveryDate riskFlags lines.requirementId")
          .lean<OverviewOrder[]>()
      : Promise.resolve([] as OverviewOrder[]),
    projectMaterialCosts({ companyId, projectIds: [projectId] }),
    projectMaterialFlows({ companyId, projectId }),
  ]);
  const neededBy = new Map(rows.map((row) => [String(row._id), row.neededBy ?? null]));
  const flagsByRequirement = new Map<string, Set<PurchaseOrderRiskFlag>>();
  for (const order of orders) {
    const linked = [...new Set(order.lines.map((line) => (line.requirementId ? String(line.requirementId) : "")).filter((id) => neededBy.has(id)))];
    const flags = computePurchaseOrderRiskFlags({ status: order.status, expectedDeliveryDate: order.expectedDeliveryDate, neededBy: linked.map((id) => neededBy.get(id)), current: order.riskFlags, now });
    for (const id of linked) {
      const set = flagsByRequirement.get(id) ?? new Set<PurchaseOrderRiskFlag>();
      for (const flag of flags) set.add(flag);
      flagsByRequirement.set(id, set);
    }
  }
  const shown = quantitiesByRequirement(rows, flows);
  const items: OverviewItem[] = rows.map((row) => {
    const view = { ...serialize(row, maps), ...shown.get(String(row._id)) };
    const material = maps.materials.get(String(row.materialId));
    return {
      ...view,
      available: roundQty((material?.stockOnHand ?? 0) - (material?.stockReserved ?? 0)),
      riskFlags: [...(flagsByRequirement.get(String(row._id)) ?? [])].sort(),
    };
  });
  const totals = overviewTotals(
    items.map((item) => ({ ...item, unitPrice: maps.materials.get(item.materialId)?.purchasePriceExclTax ?? 0 })),
    costs.costs.reduce((sum, entry) => sum + entry.amount, 0)
  );
  return { projectId: String(projectId), items, totals };
}


// ── from work items ──────────────────────────────────────────────────────────

/**
 * Helper: one requirement per (work item × ratio) = roundQty(contractQuantity × qtyPerUnit). Work items must be live
 * items of the SAME project (400 workItemIds.<i>), materials live materials of the company (400 ratios.<i>.materialId).
 * Pairs whose quantity rounds to 0 (e.g. a section row) are skipped and returned in `skipped`. Work items are only read.
 */
export async function createRequirementsFromWorkItems(params: {
  companyId: IdLike;
  projectId: IdLike;
  actorId: string;
  input: FromWorkItemsInput;
  ipAddress?: string | null;
}): Promise<RequirementResult<{ items: RequirementView[]; skipped: Array<{ workItemId: string; materialId: string }> }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const input = params.input;
  const workItemIds = [...new Set(input.workItemIds)];
  const workItems = await WorkItem.find({ _id: { $in: workItemIds.map((id) => oid(id)) }, companyId, projectId, deletedAt: null })
    .select("_id number description unit contractQuantity kind")
    .lean<WorkItemLabel[]>();
  const found = new Map(workItems.map((row) => [String(row._id), row]));
  const missing = input.workItemIds.findIndex((id) => !found.has(id.toLowerCase()));
  if (missing >= 0) return fail(400, "materials.invalidReference", `workItemIds.${missing}`);
  for (const [index, ratio] of input.ratios.entries()) {
    if (!(await findMaterial(companyId, ratio.materialId))) return fail(400, "materials.invalidReference", `ratios.${index}.materialId`);
  }

  const docs: Array<Record<string, unknown>> = [];
  const skipped: Array<{ workItemId: string; materialId: string }> = [];
  for (const id of workItemIds) {
    const workItem = found.get(id.toLowerCase()) as WorkItemLabel;
    for (const ratio of input.ratios) {
      const requiredQty = roundQty((workItem.contractQuantity ?? 0) * ratio.qtyPerUnit);
      if (requiredQty <= 0) {
        skipped.push({ workItemId: String(workItem._id), materialId: ratio.materialId });
        continue;
      }
      docs.push({
        companyId,
        projectId,
        workItemId: workItem._id,
        materialId: oid(ratio.materialId),
        requiredQty,
        neededBy: input.neededBy ? dayToDate(input.neededBy) : null,
        status: "open",
        createdBy: oid(params.actorId),
        updatedBy: oid(params.actorId),
      });
    }
  }
  const created = docs.length ? ((await MaterialRequirement.insertMany(docs)).map((doc) => doc.toObject()) as RequirementDoc[]) : [];
  for (const row of created) {
    await recordAuditLog({
      entityType: "materialRequirement",
      entityId: String(row._id),
      companyId: String(companyId),
      action: "created",
      performedBy: params.actorId,
      newValue: { projectId: String(projectId), materialId: String(row.materialId), requiredQty: row.requiredQty, workItemId: String(row.workItemId), source: "work_items" },
      ipAddress: params.ipAddress,
    });
  }
  await invalidateConstructionDashboard(companyId); // M08/B3: dashboard version bump (never throws).
  if (created.length) emitActivityChanged({ userId: params.actorId, type: "created" });
  return { success: true, data: { items: await serializeRequirements(companyId, created), skipped } };
}

// ── checklist hook (M05 addMaterialItems) ────────────────────────────────────

/**
 * Material lines of a project/day checklist: live requirements still to bring on site (not consumed, not cancelled)
 * whose needed-by day is empty or on/before `date`. Label "<material> – <quantity> <unit>" with the quantity still
 * needed on site (required − consumed). Ordered by creation.
 */
export async function requirementsForChecklist(params: { companyId: ObjectIdT; projectId: ObjectIdT; date: string }): Promise<Array<{ requirementId: ObjectIdT; label: string }>> {
  await ConnectDb();
  const rows = await MaterialRequirement.find({
    companyId: params.companyId,
    projectId: params.projectId,
    deletedAt: null,
    status: { $nin: ["consumed", "cancelled"] },
    $or: [{ neededBy: null }, { neededBy: { $lte: dayToDate(params.date) } }],
  })
    .sort({ createdAt: 1, _id: 1 })
    .limit(100)
    .lean<RequirementDoc[]>();
  if (rows.length === 0) return [];
  const maps = await labels(params.companyId, rows);
  return rows.map((row) => {
    const material = maps.materials.get(String(row.materialId));
    const quantity = roundQty(row.requiredQty - (row.consumedQty ?? 0));
    const label = `${material?.name ?? "?"} – ${quantity} ${material?.unit ?? ""}`.trim().slice(0, 300);
    return { requirementId: row._id, label };
  });
}

