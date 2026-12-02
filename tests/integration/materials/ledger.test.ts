/**
 * M06/B2 (T2): the transactional stock ledger against a real replica set. 30 concurrent reservations for 10 units →
 * exactly 10 succeed (real concurrency behind a barrier, no timing); caches always equal the ledger replay;
 * idempotency (sequential and concurrent); company scoping of materials and requirements; a refused movement writes
 * nothing; consumption cost snapshot (M06-D11); requirement quantities + status in the same transaction; audit entries;
 * repairStockCache; the inventory provider seam; indexes of the hot ledger queries.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import StockMovement from "@/db/models/StockMovement";
import { getInventoryProvider, InventoryProviderNotImplementedError, robyInventoryProvider } from "@/lib/materials/inventory-provider";
import { idempotencyFilter, isLedgerError, recomputeStock, recordMovement, repairStockCache, type RecordMovementInput } from "@/lib/materials/stock-ledger";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { makeClient, makeMaterial, makeMaterialRequirement, makeProject } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;
let B: Tenant;
let projectA: mongoose.Types.ObjectId;
let projectB: mongoose.Types.ObjectId;

function barrier() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { gate, open };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (isLedgerError(error)) return error.code;
    throw error;
  }
  throw new Error("expected a LedgerError");
}

async function cachesOf(materialId: unknown) {
  const row = await Material.findOne({ _id: materialId }).select("stockOnHand stockReserved").lean<{ stockOnHand: number; stockReserved: number }>();
  return { onHand: row!.stockOnHand, reserved: row!.stockReserved };
}

async function expectCachesEqualReplay(companyId: mongoose.Types.ObjectId, materialId: unknown) {
  const replay = await recomputeStock(companyId, String(materialId));
  expect(await cachesOf(materialId)).toEqual(replay);
  return replay;
}

const move = (overrides: Partial<RecordMovementInput> & Pick<RecordMovementInput, "materialId" | "type" | "quantity">): RecordMovementInput => ({
  companyId: A.companyId,
  userId: A.admin.id,
  ...overrides,
});

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Ledger");
  B = await seedTenant("Beta Ledger");
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  projectA = (await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", status: "in_progress" }))._id;
  projectB = (await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", status: "in_progress" }))._id;
  await Promise.all([Material.init(), StockMovement.init(), MaterialRequirement.init(), AuditLog.init()]);
});

describe("concurrency", () => {
  it("30 concurrent reservations of 1 unit for 10 units on hand → exactly 10 succeed; caches == replay", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Cement" });
    await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 10 }));
    const requirements = await Promise.all(
      Array.from({ length: 30 }, () => makeMaterialRequirement({ companyId: A.companyId, projectId: projectA, materialId: material._id, requiredQty: 1, createdBy: A.admin.id }))
    );

    const { gate, open } = barrier();
    const attempts = requirements.map(async (requirement) => {
      await gate;
      return recordMovement(move({ materialId: material._id, type: "reservation", quantity: 1, requirementId: requirement._id }));
    });
    open();
    const settled = await Promise.allSettled(attempts);

    const fulfilled = settled.filter((result) => result.status === "fulfilled");
    const rejected = settled.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    expect(fulfilled).toHaveLength(10);
    expect(rejected).toHaveLength(20);
    expect(rejected.every((result) => isLedgerError(result.reason) && result.reason.code === "INSUFFICIENT_AVAILABLE")).toBe(true);

    expect(await expectCachesEqualReplay(A.companyId, material._id)).toEqual({ onHand: 10, reserved: 10 });
    expect(await StockMovement.countDocuments({ companyId: A.companyId, materialId: material._id, type: "reservation" })).toBe(10);
    const reserved = await MaterialRequirement.find({ companyId: A.companyId, materialId: material._id, reservedQty: 1 }).lean();
    expect(reserved).toHaveLength(10);
    expect(reserved.every((row) => row.status === "reserved")).toBe(true);
    expect(await MaterialRequirement.countDocuments({ companyId: A.companyId, materialId: material._id, reservedQty: 0, status: "open" })).toBe(20);
  });

  it("the same idempotency key sent 10 times concurrently records one movement", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Sand" });
    const { gate, open } = barrier();
    const attempts = Array.from({ length: 10 }, async () => {
      await gate;
      return recordMovement(move({ materialId: material._id, type: "receipt", quantity: 2.5, idempotencyKey: "delivery-42:line-1" }));
    });
    open();
    const results = await Promise.all(attempts);
    expect(new Set(results.map((result) => String(result.movement._id))).size).toBe(1);
    expect(results.filter((result) => !result.duplicate)).toHaveLength(1);
    expect(await StockMovement.countDocuments({ companyId: A.companyId, materialId: material._id })).toBe(1);
    expect(await expectCachesEqualReplay(A.companyId, material._id)).toEqual({ onHand: 2.5, reserved: 0 });
  });
});

describe("idempotency and scoping", () => {
  it("a second call with the same key returns the first movement and counts nothing twice", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Rail" });
    const first = await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 4, idempotencyKey: "k-1" }));
    const second = await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 4, idempotencyKey: "k-1" }));
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(String(second.movement._id)).toBe(String(first.movement._id));
    expect(second.stock).toEqual({ onHand: 4, reserved: 0 });
    expect(await StockMovement.countDocuments({ companyId: A.companyId })).toBe(1);
    expect(await cachesOf(material._id)).toEqual({ onHand: 4, reserved: 0 });
    // Keys are per company: Beta may use the same key for its own movement.
    const betaMaterial = await makeMaterial({ companyId: B.companyId, name: "Rail B" });
    const beta = await recordMovement({ companyId: B.companyId, userId: B.admin.id, materialId: betaMaterial._id, type: "receipt", quantity: 1, idempotencyKey: "k-1" });
    expect(beta.duplicate).toBe(false);
  });

  it("another company's material → MATERIAL_NOT_FOUND, nothing written", async () => {
    const betaMaterial = await makeMaterial({ companyId: B.companyId, name: "Beta cement", stockOnHand: 0 });
    expect(await codeOf(recordMovement(move({ materialId: betaMaterial._id, type: "receipt", quantity: 1 })))).toBe("MATERIAL_NOT_FOUND");
    expect(await codeOf(recordMovement(move({ materialId: "not-an-id", type: "receipt", quantity: 1 })))).toBe("MATERIAL_NOT_FOUND");
    expect(await StockMovement.countDocuments({})).toBe(0);
    expect(await cachesOf(betaMaterial._id)).toEqual({ onHand: 0, reserved: 0 });
  });

  it("a deleted material → MATERIAL_NOT_FOUND", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Old", extra: { deletedAt: new Date() } });
    expect(await codeOf(recordMovement(move({ materialId: material._id, type: "receipt", quantity: 1 })))).toBe("MATERIAL_NOT_FOUND");
  });

  it("another company's requirement, or one of another material → REQUIREMENT_NOT_FOUND", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Plaster" });
    const other = await makeMaterial({ companyId: A.companyId, name: "Other" });
    await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 5 }));
    const betaMaterial = await makeMaterial({ companyId: B.companyId, name: "Beta" });
    const betaRequirement = await makeMaterialRequirement({ companyId: B.companyId, projectId: projectB, materialId: betaMaterial._id, requiredQty: 1, createdBy: B.admin.id });
    const otherRequirement = await makeMaterialRequirement({ companyId: A.companyId, projectId: projectA, materialId: other._id, requiredQty: 1, createdBy: A.admin.id });
    expect(await codeOf(recordMovement(move({ materialId: material._id, type: "reservation", quantity: 1, requirementId: betaRequirement._id })))).toBe("REQUIREMENT_NOT_FOUND");
    expect(await codeOf(recordMovement(move({ materialId: material._id, type: "reservation", quantity: 1, requirementId: otherRequirement._id })))).toBe("REQUIREMENT_NOT_FOUND");
    expect(await codeOf(recordMovement(move({ materialId: material._id, type: "reservation", quantity: 1, requirementId: "bad" })))).toBe("REQUIREMENT_NOT_FOUND");
    expect(await cachesOf(material._id)).toEqual({ onHand: 5, reserved: 0 });
  });
});

describe("transaction effects", () => {
  it("a refused movement writes nothing (movement, caches, requirement unchanged)", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Conduit" });
    await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 10 }));
    const requirement = await makeMaterialRequirement({ companyId: A.companyId, projectId: projectA, materialId: material._id, requiredQty: 3, createdBy: A.admin.id });
    expect(await codeOf(recordMovement(move({ materialId: material._id, type: "reservation", quantity: 4, requirementId: requirement._id })))).toBe("EXCEEDS_REQUIREMENT");
    expect(await codeOf(recordMovement(move({ materialId: material._id, type: "adjustment", quantity: -10.5 })))).toBe("NEGATIVE_ON_HAND");
    expect(await codeOf(recordMovement(move({ materialId: material._id, type: "receipt", quantity: 1.2345 })))).toBe("INVALID_QUANTITY");
    expect(await StockMovement.countDocuments({ companyId: A.companyId })).toBe(1);
    expect(await cachesOf(material._id)).toEqual({ onHand: 10, reserved: 0 });
    expect(await MaterialRequirement.findOne({ _id: requirement._id }).lean()).toMatchObject({ reservedQty: 0, status: "open" });
  });

  it("reserve → consume updates the requirement and stores the material price as the consumption cost (never the client's)", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Tiles", purchasePriceExclTax: 12.35 });
    await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 20, unitCostExclTax: 11 }));
    const requirement = await makeMaterialRequirement({ companyId: A.companyId, projectId: projectA, materialId: material._id, requiredQty: 5, createdBy: A.admin.id });
    const reserved = await recordMovement(move({ materialId: material._id, type: "reservation", quantity: 5, requirementId: requirement._id }));
    expect(reserved.requirement).toMatchObject({ reservedQty: 5, status: "reserved" });
    expect(reserved.movement.unitCostExclTax).toBeNull();
    expect(String(reserved.movement.projectId)).toBe(String(projectA));

    const consumed = await recordMovement(move({ materialId: material._id, type: "consumption", quantity: 2.5, requirementId: requirement._id, unitCostExclTax: 0.01 }));
    expect(consumed.movement).toMatchObject({ unitCostExclTax: 12.35, fromReservedQty: 2.5, quantity: 2.5 });
    expect(consumed.stock).toEqual({ onHand: 17.5, reserved: 2.5 });
    expect(await MaterialRequirement.findOne({ _id: requirement._id }).lean()).toMatchObject({ reservedQty: 2.5, consumedQty: 2.5, status: "reserved" });

    const rest = await recordMovement(move({ materialId: material._id, type: "consumption", quantity: 3, requirementId: requirement._id }));
    expect(rest.movement.fromReservedQty).toBe(2.5);
    expect(rest.requirement).toMatchObject({ reservedQty: 0, consumedQty: 5.5, status: "consumed" });
    expect(await expectCachesEqualReplay(A.companyId, material._id)).toEqual({ onHand: 14.5, reserved: 0 });
    // A later price change never rewrites past consumptions.
    await Material.updateOne({ _id: material._id }, { $set: { purchasePriceExclTax: 99 } });
    expect((await StockMovement.findOne({ _id: consumed.movement._id }).lean())?.unitCostExclTax).toBe(12.35);
  });

  it("caches equal the replay after every movement of a mixed sequence with decimals", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Render" });
    const requirement = await makeMaterialRequirement({ companyId: A.companyId, projectId: projectA, materialId: material._id, requiredQty: 3.3, createdBy: A.admin.id });
    const steps: Array<Partial<RecordMovementInput> & Pick<RecordMovementInput, "type" | "quantity">> = [
      { type: "receipt", quantity: 0.1 },
      { type: "receipt", quantity: 0.2 },
      { type: "receipt", quantity: 5.005 },
      { type: "reservation", quantity: 0.3, requirementId: requirement._id },
      { type: "reservation", quantity: 1.001 },
      { type: "release", quantity: 0.501 },
      { type: "consumption", quantity: 0.7, requirementId: requirement._id },
      { type: "consumption", quantity: 0.004 },
      { type: "return", quantity: 0.2, requirementId: requirement._id },
      { type: "adjustment", quantity: -1.3 },
      { type: "adjustment", quantity: 0.003 },
      { type: "release", quantity: 0.5 },
    ];
    for (const step of steps) {
      await recordMovement(move({ materialId: material._id, ...step }));
      await expectCachesEqualReplay(A.companyId, material._id);
    }
    expect(await cachesOf(material._id)).toEqual({ onHand: 3.504, reserved: 0 });
    expect(await MaterialRequirement.findOne({ _id: requirement._id }).lean()).toMatchObject({ reservedQty: 0, consumedQty: 0.5, status: "open" });
  });

  it("writes an audit entry per movement (material) and per requirement change", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Audited" });
    const requirement = await makeMaterialRequirement({ companyId: A.companyId, projectId: projectA, materialId: material._id, requiredQty: 2, createdBy: A.admin.id });
    await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 2 }), { ipAddress: "10.0.0.1" });
    const reserved = await recordMovement(move({ materialId: material._id, type: "reservation", quantity: 2, requirementId: requirement._id }));
    const materialEntries = await AuditLog.find({ companyId: A.companyId, entityType: "material", entityId: String(material._id) }).sort({ performedAt: 1 }).lean();
    expect(materialEntries.map((entry) => entry.fieldName)).toEqual(["stock.receipt", "stock.reservation"]);
    expect(materialEntries[0]).toMatchObject({ action: "updated", ipAddress: "10.0.0.1", oldValue: { stockOnHand: 0, stockReserved: 0 } });
    expect(materialEntries[1].newValue).toMatchObject({ stockOnHand: 2, stockReserved: 2, movementId: String(reserved.movement._id), requirementId: String(requirement._id) });
    const requirementEntry = await AuditLog.findOne({ companyId: A.companyId, entityType: "materialRequirement", entityId: String(requirement._id) }).lean();
    expect(requirementEntry).toMatchObject({ oldValue: { reservedQty: 0, status: "open" }, newValue: { reservedQty: 2, status: "reserved" } });
    // A duplicate writes no audit.
    await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 1, idempotencyKey: "audit-dup" }));
    await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 1, idempotencyKey: "audit-dup" }));
    expect(await AuditLog.countDocuments({ companyId: A.companyId, entityType: "material", entityId: String(material._id) })).toBe(3);
  });

  it("repairStockCache rewrites corrupted caches from the replay and audits it; a healthy cache is left alone", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Drifted" });
    await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 7 }));
    await recordMovement(move({ materialId: material._id, type: "reservation", quantity: 2 }));
    expect(await repairStockCache({ companyId: A.companyId, materialId: material._id, userId: A.admin.id })).toMatchObject({ repaired: false });
    await Material.updateOne({ _id: material._id }, { $set: { stockOnHand: 100, stockReserved: 0 } });
    const result = await repairStockCache({ companyId: A.companyId, materialId: material._id, userId: A.admin.id });
    expect(result).toEqual({ repaired: true, before: { onHand: 100, reserved: 0 }, after: { onHand: 7, reserved: 2 } });
    expect(await cachesOf(material._id)).toEqual({ onHand: 7, reserved: 2 });
    expect(await AuditLog.countDocuments({ companyId: A.companyId, entityType: "material", fieldName: "stock.repair" })).toBe(1);
    expect(await codeOf(repairStockCache({ companyId: A.companyId, materialId: new mongoose.Types.ObjectId(), userId: A.admin.id }))).toBe("MATERIAL_NOT_FOUND");
  });
});

describe("inventory provider", () => {
  it("roby is the default; ancora (and anything else) fails with a clear message", () => {
    expect(getInventoryProvider().name).toBe("roby");
    expect(getInventoryProvider("ROBY")).toBe(robyInventoryProvider);
    expect(() => getInventoryProvider("ancora")).toThrow(InventoryProviderNotImplementedError);
    expect(() => getInventoryProvider("ancora")).toThrow(/INVENTORY_PROVIDER=roby/);
  });

  it("availability is company-scoped and goes through the ledger", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Provided" });
    const betaMaterial = await makeMaterial({ companyId: B.companyId, name: "Beta provided", stockOnHand: 3 });
    const requirement = await makeMaterialRequirement({ companyId: A.companyId, projectId: projectA, materialId: material._id, requiredQty: 2, createdBy: A.admin.id });
    const provider = getInventoryProvider("roby");
    await provider.recordReceipt({ companyId: String(A.companyId), userId: A.admin.id, materialId: String(material._id), quantity: 5 });
    await provider.reserve({ companyId: String(A.companyId), userId: A.admin.id, materialId: String(material._id), requirementId: String(requirement._id), quantity: 2 });
    await provider.release({ companyId: String(A.companyId), userId: A.admin.id, materialId: String(material._id), requirementId: String(requirement._id), quantity: 0.5 });
    await provider.recordConsumption({ companyId: String(A.companyId), userId: A.admin.id, materialId: String(material._id), requirementId: String(requirement._id), quantity: 1 });
    const availability = await provider.getAvailability(String(A.companyId), [String(material._id), String(betaMaterial._id), "nope"]);
    expect(availability).toEqual({ [String(material._id)]: { onHand: 4, reserved: 0.5, available: 3.5 } });
    expect(await provider.getAvailability("nope", [String(material._id)])).toEqual({});
    await expectCachesEqualReplay(A.companyId, material._id);
  });
});

describe("indexes", () => {
  it("the idempotency lookup, the replay and the movement history are index-served", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Indexed" });
    for (let i = 0; i < 5; i += 1) await recordMovement(move({ materialId: material._id, type: "receipt", quantity: 1, idempotencyKey: `idx-${i}` }));
    const key = await expectIndexUsed(StockMovement, idempotencyFilter(A.companyId, "idx-3"));
    expect(key.indexes).toContain("stock_movement_idempotency");
    await expectIndexUsed(StockMovement, { companyId: A.companyId, materialId: material._id });
    const history = await expectIndexUsed(StockMovement, { companyId: A.companyId, materialId: material._id }, { occurredAt: -1, _id: -1 });
    expect(history.indexes).toContain("stock_movement_material_history");
    expect(history.stages).not.toContain("SORT");
  });
});
