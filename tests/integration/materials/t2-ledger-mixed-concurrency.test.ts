/**
 * M06/T2: mixed concurrency on ONE material (ledger.test.ts covers 30 reservations for 10 units and concurrent
 * idempotency). Behind a barrier, receipts, reservations, releases, consumptions (from the reservation and from free
 * stock), returns and negative adjustments race on the same material and its requirements, through recordMovement
 * (each one its own transaction). Whatever the interleaving: every refusal is a LedgerError with a business code,
 * each success wrote exactly one movement, the material caches equal the ledger replay, 0 ≤ reserved ≤ on hand, and
 * each requirement's quantities equal the sums of ITS movements with the M06-D8 status. Three seeded rounds.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import StockMovement from "@/db/models/StockMovement";
import { deriveRequirementStatus, isLedgerError, recomputeStock, recordMovement, type RecordMovementInput } from "@/lib/materials/stock-ledger";
import { roundQty } from "@/lib/money";
import { makeClient, makeMaterial, makeMaterialRequirement, makeProject } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;
let projectId: mongoose.Types.ObjectId;

const BUSINESS_CODES = new Set(["INSUFFICIENT_AVAILABLE", "INSUFFICIENT_RESERVED", "NEGATIVE_ON_HAND", "EXCEEDS_REQUIREMENT", "INVALID_QUANTITY"]);

function barrier() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { gate, open };
}

function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

type RequirementDoc = { _id: mongoose.Types.ObjectId; requiredQty: number; reservedQty: number; orderedQty: number; receivedQty: number; consumedQty: number; status: string };
type MovementDoc = { type: string; quantity: number; fromReservedQty?: number | null; requirementId?: mongoose.Types.ObjectId | null };

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Mixed Ledger");
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  projectId = (await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-MIX-1", status: "in_progress" }))._id as mongoose.Types.ObjectId;
  await Promise.all([Material.init(), StockMovement.init(), MaterialRequirement.init()]);
});

describe("mixed concurrent movements on one material", () => {
  it.each([11, 2026, 777])("seed %i: 60 concurrent movements; caches == replay; requirements == their movements", async (seed) => {
    const random = prng(seed);
    const material = await makeMaterial({ companyId: A.companyId, name: "Mortar", purchasePriceExclTax: 0 });
    const base = { companyId: A.companyId, userId: A.admin.id, materialId: material._id } satisfies Partial<RecordMovementInput>;
    await recordMovement({ ...base, type: "receipt", quantity: 20 });
    const requirements: mongoose.Types.ObjectId[] = [];
    for (let index = 0; index < 5; index += 1) {
      const requirement = await makeMaterialRequirement({ companyId: A.companyId, projectId, materialId: material._id, requiredQty: 6, createdBy: A.admin.id });
      await recordMovement({ ...base, type: "reservation", quantity: 2, requirementId: requirement._id });
      requirements.push(requirement._id as mongoose.Types.ObjectId);
    }
    expect(await recomputeStock(A.companyId, material._id)).toEqual({ onHand: 20, reserved: 10 });

    const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
    const quantity = () => roundQty(0.25 + Math.floor(random() * 12) * 0.25);
    const inputs: RecordMovementInput[] = Array.from({ length: 60 }, (_, index) => {
      const kind = pick(["receipt", "reservation", "release", "consumption", "consumption-free", "return", "adjustment"] as const);
      const requirementId = pick(requirements);
      switch (kind) {
        case "receipt":
          return { ...base, type: "receipt", quantity: quantity(), idempotencyKey: `r-${seed}-${index}` };
        case "reservation":
          return { ...base, type: "reservation", quantity: quantity(), requirementId, projectId };
        case "release":
          return { ...base, type: "release", quantity: quantity(), requirementId, projectId };
        case "consumption":
          return { ...base, type: "consumption", quantity: quantity(), requirementId, projectId };
        case "consumption-free":
          return { ...base, type: "consumption", quantity: quantity(), projectId };
        case "return":
          return { ...base, type: "return", quantity: quantity(), requirementId, projectId };
        default:
          return { ...base, type: "adjustment", quantity: -quantity(), note: "inventory count" };
      }
    });

    const { gate, open } = barrier();
    const attempts = inputs.map(async (input) => {
      await gate;
      return recordMovement(input);
    });
    open();
    const settled = await Promise.allSettled(attempts);

    const rejected = settled.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    for (const result of rejected) {
      expect(isLedgerError(result.reason), String(result.reason)).toBe(true);
      expect(BUSINESS_CODES.has(result.reason.code), result.reason.code).toBe(true);
    }
    const fulfilled = settled.length - rejected.length;
    expect(fulfilled).toBeGreaterThan(5);
    // 1 initial receipt + 5 initial reservations + one movement per success.
    expect(await StockMovement.countDocuments({ companyId: A.companyId, materialId: material._id })).toBe(6 + fulfilled);

    const replay = await recomputeStock(A.companyId, material._id);
    const caches = await Material.findOne({ _id: material._id }).lean<{ stockOnHand: number; stockReserved: number }>();
    expect({ onHand: caches!.stockOnHand, reserved: caches!.stockReserved }).toEqual(replay);
    expect(replay.reserved).toBeGreaterThanOrEqual(0);
    expect(replay.reserved).toBeLessThanOrEqual(replay.onHand);

    const movements = await StockMovement.find({ companyId: A.companyId, materialId: material._id }).lean<MovementDoc[]>();
    let reservedByRequirements = 0;
    for (const id of requirements) {
      const own = movements.filter((movement) => String(movement.requirementId ?? "") === String(id));
      const sum = (type: string) => own.filter((movement) => movement.type === type).reduce((total, movement) => total + movement.quantity, 0);
      const fromReserved = own.filter((movement) => movement.type === "consumption").reduce((total, movement) => total + (movement.fromReservedQty ?? 0), 0);
      const row = (await MaterialRequirement.findOne({ _id: id }).lean<RequirementDoc>())!;
      const expected = { reservedQty: roundQty(sum("reservation") - sum("release") - fromReserved), consumedQty: roundQty(sum("consumption") - sum("return")) };
      expect({ reservedQty: row.reservedQty, consumedQty: row.consumedQty }, String(id)).toEqual(expected);
      expect(row.reservedQty).toBeGreaterThanOrEqual(0);
      expect(row.reservedQty).toBeLessThanOrEqual(row.requiredQty);
      expect(row.status).toBe(deriveRequirementStatus({ ...row, status: row.status as never }));
      reservedByRequirements = roundQty(reservedByRequirements + row.reservedQty);
    }
    // Every reservation of this material belongs to one of the requirements.
    expect(reservedByRequirements).toBe(replay.reserved);
  });

  it("two consumptions of a whole reservation at once: one draws the reservation, the other only free stock (or is refused)", async () => {
    const material = await makeMaterial({ companyId: A.companyId, name: "Glue", purchasePriceExclTax: 0 });
    const base = { companyId: A.companyId, userId: A.admin.id, materialId: material._id } satisfies Partial<RecordMovementInput>;
    await recordMovement({ ...base, type: "receipt", quantity: 5 });
    const requirement = await makeMaterialRequirement({ companyId: A.companyId, projectId, materialId: material._id, requiredQty: 8, createdBy: A.admin.id });
    await recordMovement({ ...base, type: "reservation", quantity: 4, requirementId: requirement._id });

    const { gate, open } = barrier();
    const attempts = [0, 1].map(async () => {
      await gate;
      return recordMovement({ ...base, type: "consumption", quantity: 4, requirementId: requirement._id, projectId });
    });
    open();
    const settled = await Promise.allSettled(attempts);
    // 5 on hand, 4 reserved for the requirement: the first takes the 4 reserved, the second needs 4 free (only 1) → refused.
    expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const refusal = settled.find((result): result is PromiseRejectedResult => result.status === "rejected")!;
    expect(refusal.reason.code).toBe("INSUFFICIENT_AVAILABLE");
    expect(await recomputeStock(A.companyId, material._id)).toEqual({ onHand: 1, reserved: 0 });
    expect(await MaterialRequirement.findOne({ _id: requirement._id }).lean()).toMatchObject({ reservedQty: 0, consumedQty: 4, status: "open" });
  });
});
