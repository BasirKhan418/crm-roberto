/**
 * M06/B2: the stock ledger (M06 §4.1). Pure rules live in lib/materials/ledger-rules.ts (re-exported here:
 * applyMovement, deriveRequirementStatus, applyRequirementMovement). This file is the transactional service:
 * recordMovement() is the ONLY writer of Material.stockOnHand / stockReserved and of the requirement quantities moved
 * by stock (reserved / received / consumed). Every write = one StockMovement insert + the Material caches + the
 * requirement quantities and status, in ONE MongoDB transaction (session.withTransaction).
 *
 * Caches always equal the ledger replay (recomputeStock):
 *   onHand   = Σ receipt + Σ return + Σ adjustment (signed) − Σ consumption
 *   reserved = Σ reservation − Σ release − Σ consumption.fromReservedQty
 * Quantities carry at most 3 decimals (roundQty); `available = onHand − reserved` never becomes negative.
 */
import mongoose, { type ClientSession } from "mongoose";

import ConnectDb from "@/db/connectDb";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import StockMovement from "@/db/models/StockMovement";
import { recordAuditLog } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import type { StockMovementType } from "@/lib/materials/constants";
import { applyMovement, applyRequirementMovement, LedgerError, type RequirementQuantities, type StockState } from "@/lib/materials/ledger-rules";
import { roundQty } from "@/lib/money";

export * from "@/lib/materials/ledger-rules";
import { notifyThresholdCrossings } from "@/lib/materials/threshold-alert";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;

// ── transactional service ────────────────────────────────────────────────────

export type RecordMovementInput = {
  companyId: IdLike;
  materialId: IdLike;
  type: StockMovementType;
  quantity: number;
  projectId?: IdLike | null;
  requirementId?: IdLike | null;
  purchaseOrderId?: IdLike | null;
  purchaseOrderLineId?: IdLike | null;
  /** Returns only: where the goods came from (P1-10: at the price the project paid). */
  origin?: "depot" | "site" | null;
  /** Receipts / returns only. A consumption always stores the material's purchase price of that moment (M06-D11). */
  unitCostExclTax?: number | null;
  note?: string | null;
  /** Consumption proof photo (the caller checks it belongs to the same company and project). */
  mediaId?: IdLike | null;
  userId: IdLike;
  idempotencyKey?: string | null;
};

export type StockMovementRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  materialId: ObjectIdT;
  type: StockMovementType;
  quantity: number;
  fromReservedQty?: number;
  projectId: ObjectIdT | null;
  requirementId: ObjectIdT | null;
  purchaseOrderId: ObjectIdT | null;
  purchaseOrderLineId: ObjectIdT | null;
  unitCostExclTax: number | null;
  origin?: "depot" | "site" | null;
  note: string | null;
  mediaId?: ObjectIdT | null;
  performedBy: ObjectIdT;
  occurredAt: Date;
  idempotencyKey: string | null;
  createdAt?: Date;
};

export type RequirementRow = RequirementQuantities & {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  materialId: ObjectIdT;
  workItemId?: ObjectIdT | null;
  neededBy?: Date | null;
  notes?: string | null;
  deletedAt?: Date | null;
};

export type RecordedMovement = {
  movement: StockMovementRow;
  /** Caches before / after this movement (equal for a duplicate). */
  before: StockState;
  stock: StockState;
  requirementBefore: RequirementRow | null;
  requirement: RequirementRow | null;
  /** True when the idempotency key already existed: nothing was written, `movement` is the first one. */
  duplicate: boolean;
};

const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const validId = (value: unknown): value is IdLike =>
  value instanceof mongoose.Types.ObjectId || (typeof value === "string" && /^[a-f0-9]{24}$/i.test(value));

/** Idempotency lookup; the `$type` predicate lets the planner use the partial unique index stock_movement_idempotency. */
export function idempotencyFilter(companyId: ObjectIdT, key: string) {
  return { companyId, idempotencyKey: { $eq: key, $type: "string" } };
}

type MaterialCacheRow = { _id: ObjectIdT; stockOnHand?: number; stockReserved?: number; purchasePriceExclTax?: number };

/** One movement inside an open transaction (the caller owns `session`). Exported for multi-movement services (PO receipts). */
export async function recordMovementInSession(session: ClientSession, input: RecordMovementInput): Promise<RecordedMovement> {
  if (!validId(input.companyId) || !validId(input.materialId)) throw new LedgerError("MATERIAL_NOT_FOUND");
  const companyId = oid(input.companyId);
  const materialId = oid(input.materialId);
  const key = input.idempotencyKey ?? null;

  if (key) {
    const existing = await StockMovement.findOne(idempotencyFilter(companyId, key)).session(session).lean<StockMovementRow | null>();
    if (existing) {
      const current = await Material.findOne({ _id: existing.materialId, companyId }).select("stockOnHand stockReserved").session(session).lean<MaterialCacheRow | null>();
      const stock = { onHand: current?.stockOnHand ?? 0, reserved: current?.stockReserved ?? 0 };
      const requirement = existing.requirementId
        ? await MaterialRequirement.findOne({ _id: existing.requirementId, companyId }).session(session).lean<RequirementRow | null>()
        : null;
      return { movement: existing, before: stock, stock, requirementBefore: requirement, requirement, duplicate: true };
    }
  }

  // The first read fixes the transaction snapshot; a concurrent writer of the same material makes this transaction
  // fail with a write conflict and withTransaction() retries it on fresh data.
  const material = await Material.findOne({ _id: materialId, companyId, deletedAt: null })
    .select("_id stockOnHand stockReserved purchasePriceExclTax")
    .session(session)
    .lean<MaterialCacheRow | null>();
  if (!material) throw new LedgerError("MATERIAL_NOT_FOUND");

  let requirement: RequirementRow | null = null;
  if (input.requirementId) {
    if (!validId(input.requirementId)) throw new LedgerError("REQUIREMENT_NOT_FOUND");
    requirement = await MaterialRequirement.findOne({ _id: oid(input.requirementId), companyId, materialId, deletedAt: null })
      .session(session)
      .lean<RequirementRow | null>();
    if (!requirement) throw new LedgerError("REQUIREMENT_NOT_FOUND");
  }

  const before: StockState = { onHand: material.stockOnHand ?? 0, reserved: material.stockReserved ?? 0 };
  const applied = applyMovement(before, { type: input.type, quantity: input.quantity, reservedForRequirement: requirement?.reservedQty ?? 0 });
  const nextRequirement = requirement ? applyRequirementMovement(requirement, { type: input.type, quantity: input.quantity, fromReserved: applied.fromReserved }) : null;

  const unitCostExclTax =
    input.type === "consumption" ? (typeof material.purchasePriceExclTax === "number" ? material.purchasePriceExclTax : 0) : input.type === "receipt" || input.type === "return" || input.type === "site_receipt" ? input.unitCostExclTax ?? null : null;
  const [created] = await StockMovement.create(
    [
      {
        companyId,
        materialId,
        type: input.type,
        quantity: input.quantity,
        fromReservedQty: applied.fromReserved,
        projectId: requirement ? requirement.projectId : input.projectId ? oid(input.projectId) : null,
        requirementId: requirement ? requirement._id : null,
        purchaseOrderId: input.purchaseOrderId ? oid(input.purchaseOrderId) : null,
        purchaseOrderLineId: input.purchaseOrderLineId ? oid(input.purchaseOrderLineId) : null,
        unitCostExclTax,
        origin: input.type === "return" ? (input.origin ?? null) : null,
        note: input.note ?? null,
        performedBy: oid(input.userId),
        // Taken after the snapshot read: movements of one material are ordered like their commits.
        occurredAt: new Date(),
        idempotencyKey: key,
        mediaId: input.mediaId ? oid(input.mediaId) : null,
      },
    ],
    { session }
  );

  // $set of the rounded next values, guarded by what this transaction read (exact, no float drift from $inc).
  const updated = await Material.updateOne(
    { _id: materialId, companyId, stockOnHand: material.stockOnHand ?? 0, stockReserved: material.stockReserved ?? 0 },
    { $set: { stockOnHand: applied.onHand, stockReserved: applied.reserved } },
    { session }
  );
  if (updated.matchedCount !== 1) throw new Error("Stock cache changed during the transaction");

  let savedRequirement: RequirementRow | null = null;
  if (requirement && nextRequirement) {
    await MaterialRequirement.updateOne(
      { _id: requirement._id, companyId },
      {
        $set: {
          reservedQty: nextRequirement.reservedQty,
          receivedQty: nextRequirement.receivedQty,
          consumedQty: nextRequirement.consumedQty,
          siteQty: nextRequirement.siteQty ?? 0,
          status: nextRequirement.status,
          updatedBy: oid(input.userId),
        },
      },
      { session }
    );
    savedRequirement = { ...requirement, ...nextRequirement };
  }

  return {
    movement: created.toObject() as StockMovementRow,
    before,
    stock: { onHand: applied.onHand, reserved: applied.reserved },
    requirementBefore: requirement,
    requirement: savedRequirement,
    duplicate: false,
  };
}

/**
 * Runs `work` in one transaction (retried on transient errors / write conflicts by withTransaction) and returns its
 * result. LedgerError and every other non-transient error abort the transaction and are rethrown.
 */
export async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  await ConnectDb();
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result as T;
  } finally {
    await session.endSession();
  }
}

/** Audit trail of one recorded movement (material entry + requirement entry when linked). Never throws. */
export async function auditMovement(recorded: RecordedMovement, params: { companyId: IdLike; userId: string; ipAddress?: string | null }): Promise<void> {
  if (recorded.duplicate) return;
  const movement = recorded.movement;
  try {
    await recordAuditLog({
      entityType: "material",
      entityId: String(movement.materialId),
      companyId: String(params.companyId),
      action: "updated",
      fieldName: `stock.${movement.type}`,
      performedBy: params.userId,
      oldValue: { stockOnHand: recorded.before.onHand, stockReserved: recorded.before.reserved },
      newValue: {
        stockOnHand: recorded.stock.onHand,
        stockReserved: recorded.stock.reserved,
        movementId: String(movement._id),
        type: movement.type,
        quantity: movement.quantity,
        projectId: movement.projectId ? String(movement.projectId) : null,
        requirementId: movement.requirementId ? String(movement.requirementId) : null,
        purchaseOrderId: movement.purchaseOrderId ? String(movement.purchaseOrderId) : null,
      },
      ipAddress: params.ipAddress,
    });
    if (recorded.requirementBefore && recorded.requirement) {
      const pick = (row: RequirementRow) => ({ reservedQty: row.reservedQty, receivedQty: row.receivedQty, consumedQty: row.consumedQty, status: row.status });
      await recordAuditLog({
        entityType: "materialRequirement",
        entityId: String(recorded.requirement._id),
        companyId: String(params.companyId),
        action: "updated",
        fieldName: `stock.${movement.type}`,
        performedBy: params.userId,
        oldValue: pick(recorded.requirementBefore),
        newValue: { ...pick(recorded.requirement), movementId: String(movement._id) },
        ipAddress: params.ipAddress,
      });
    }
  } catch (error) {
    console.error("[stock-ledger] audit failed", error);
  }
  // Client spec 21 Dec 2026 §5.2: under the minimum → managers notified (only on the crossing, never throws).
  await notifyThresholdCrossings(params.companyId, [{ materialId: movement.materialId, before: recorded.before, after: recorded.stock }]);
}

/**
 * The one public writer of stock: one movement in its own transaction (or inside `options.session`, then the caller
 * commits and audits). Same idempotency key twice → the first movement is returned (`duplicate: true`), nothing is
 * counted twice. Another company's material / requirement → LedgerError MATERIAL_NOT_FOUND / REQUIREMENT_NOT_FOUND.
 */
export async function recordMovement(input: RecordMovementInput, options: { session?: ClientSession; ipAddress?: string | null } = {}): Promise<RecordedMovement> {
  if (options.session) return recordMovementInSession(options.session, input);
  let recorded: RecordedMovement;
  try {
    recorded = await inTransaction((session) => recordMovementInSession(session, input));
  } catch (error) {
    // Two first calls with the same key raced past the lookup: the unique index kept one, return it.
    if (input.idempotencyKey && (error as { code?: number }).code === 11000) {
      recorded = await inTransaction((session) => recordMovementInSession(session, input));
    } else {
      throw error;
    }
  }
  if (!recorded.duplicate) {
    await auditMovement(recorded, { companyId: input.companyId, userId: String(input.userId), ipAddress: options.ipAddress });
    emitActivityChanged({ userId: String(input.userId), type: "updated" });
  }
  return recorded;
}

/** Ledger replay of one material (order-independent sums, see the header). */
export async function recomputeStock(companyId: IdLike, materialId: IdLike): Promise<StockState> {
  await ConnectDb();
  if (!validId(companyId) || !validId(materialId)) throw new LedgerError("MATERIAL_NOT_FOUND");
  const rows = await StockMovement.aggregate<{ _id: StockMovementType; quantity: number; fromReserved: number }>([
    { $match: { companyId: oid(companyId), materialId: oid(materialId) } },
    { $group: { _id: "$type", quantity: { $sum: "$quantity" }, fromReserved: { $sum: { $ifNull: ["$fromReservedQty", 0] } } } },
  ]);
  const sum = (type: StockMovementType) => rows.find((row) => row._id === type)?.quantity ?? 0;
  const fromReserved = rows.find((row) => row._id === "consumption")?.fromReserved ?? 0;
  return {
    onHand: roundQty(sum("receipt") + sum("return") + sum("adjustment") - sum("consumption")),
    reserved: roundQty(sum("reservation") - sum("release") - fromReserved),
  };
}

/**
 * Administrator fixer: rewrites the caches of one material from the ledger replay (in a transaction) and audits the
 * correction. Returns the caches before and after; `repaired` false when they already matched.
 */
export async function repairStockCache(params: { companyId: IdLike; materialId: IdLike; userId: string }): Promise<{ repaired: boolean; before: StockState; after: StockState }> {
  const replay = await recomputeStock(params.companyId, params.materialId);
  const companyId = oid(params.companyId);
  const materialId = oid(params.materialId);
  const before = await inTransaction(async (session) => {
    const material = await Material.findOne({ _id: materialId, companyId }).select("stockOnHand stockReserved").session(session).lean<MaterialCacheRow | null>();
    if (!material) throw new LedgerError("MATERIAL_NOT_FOUND");
    const current = { onHand: material.stockOnHand ?? 0, reserved: material.stockReserved ?? 0 };
    if (current.onHand !== replay.onHand || current.reserved !== replay.reserved) {
      await Material.updateOne({ _id: materialId, companyId }, { $set: { stockOnHand: replay.onHand, stockReserved: replay.reserved } }, { session });
    }
    return current;
  });
  const repaired = before.onHand !== replay.onHand || before.reserved !== replay.reserved;
  if (repaired) {
    await recordAuditLog({
      entityType: "material",
      entityId: String(materialId),
      companyId: String(companyId),
      action: "updated",
      fieldName: "stock.repair",
      performedBy: params.userId,
      oldValue: { stockOnHand: before.onHand, stockReserved: before.reserved },
      newValue: { stockOnHand: replay.onHand, stockReserved: replay.reserved },
      source: "system",
    });
  }
  return { repaired, before, after: replay };
}
