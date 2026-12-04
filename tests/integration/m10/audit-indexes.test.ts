/**
 * M10/B1 (agent E): index audit on the in-memory replica set. After every model's init() (which builds the declared
 * indexes) scripts/audit-indexes.ts must report no drift; it must report (never fix) a missing and an extra index;
 * and the ExpenseCategory partial unique index (canonicalKey) is now actually built and enforced.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { auditIndexes, formatIndexAudit, loadAllModels } from "@/scripts/audit-indexes";
import { startMongo, stopMongo } from "@/tests/setup/mongo";

let modelNames: string[] = [];

beforeAll(async () => {
  await startMongo();
  modelNames = await loadAllModels();
  for (const name of modelNames) {
    await mongoose.models[name].init();
  }
});

afterAll(async () => {
  await stopMongo();
});

describe("scripts/audit-indexes.ts (M10/B1)", () => {
  it("imports every model of db/models", () => {
    expect(modelNames.length).toBeGreaterThanOrEqual(65);
    for (const name of ["Invoice", "Quote", "ExpenseCategory", "CompanyExport", "Project", "User"]) {
      expect(modelNames).toContain(name);
    }
  });

  it("reports every model in sync after init()", async () => {
    const result = await auditIndexes({ models: modelNames });
    expect(result.rows).toHaveLength(modelNames.length);
    expect(result.drift, formatIndexAudit(result)).toEqual([]);
  });

  it("builds the ExpenseCategory partial unique index (canonicalKey non-empty strings only)", async () => {
    const ExpenseCategory = mongoose.models.ExpenseCategory;
    const indexes = (await ExpenseCategory.collection.indexes()) as Array<{
      key: Record<string, number>;
      unique?: boolean;
      partialFilterExpression?: Record<string, unknown>;
    }>;
    const index = indexes.find((entry) => entry.key.companyId === 1 && entry.key.canonicalKey === 1);
    expect(index?.unique).toBe(true);
    expect(index?.partialFilterExpression).toEqual({ canonicalKey: { $type: "string", $gt: "" } });

    const companyId = new mongoose.Types.ObjectId();
    const base = { companyId, name: "Fuel", isEnabled: true };
    await ExpenseCategory.collection.insertMany([
      { ...base, slug: "a", canonicalKey: "" },
      { ...base, slug: "b", canonicalKey: "" },
      { ...base, slug: "c" },
      { ...base, slug: "d" },
      { ...base, slug: "e", canonicalKey: "fuel" },
    ]);
    await expect(ExpenseCategory.collection.insertOne({ ...base, slug: "f", canonicalKey: "fuel" })).rejects.toMatchObject({ code: 11000 });
    await ExpenseCategory.collection.insertOne({ ...base, companyId: new mongoose.Types.ObjectId(), slug: "g", canonicalKey: "fuel" });
  });

  it("reports a missing and an extra index without applying anything", async () => {
    const ExpenseCategory = mongoose.models.ExpenseCategory;
    const collection = ExpenseCategory.collection;
    const declared = (await collection.indexes()).find((entry) => entry.key.companyId === 1 && entry.key.slug === 1);
    expect(declared?.name).toBeTruthy();

    await collection.dropIndex(declared!.name!);
    await collection.createIndex({ name: 1 }, { name: "m10_audit_extra" });
    try {
      const result = await auditIndexes({ models: ["ExpenseCategory"] });
      const row = result.drift.find((entry) => entry.model === "ExpenseCategory");
      expect(row?.toCreate.some((label) => label.includes('"slug":1'))).toBe(true);
      expect(row?.toDrop).toContain("m10_audit_extra");

      // read only: the database is unchanged by the audit
      const after = (await collection.indexes()).map((entry) => entry.name);
      expect(after).toContain("m10_audit_extra");
      expect(after).not.toContain(declared!.name);
    } finally {
      await collection.dropIndex("m10_audit_extra");
      await collection.deleteMany({});
      await collection.createIndex(declared!.key, { name: declared!.name, unique: true });
    }
    expect((await auditIndexes({ models: ["ExpenseCategory"] })).drift).toEqual([]);
  });

  it("flags a collection that does not exist yet without reporting it as drift", async () => {
    const schema = new mongoose.Schema({ code: String }, { autoCreate: false, autoIndex: false });
    schema.index({ code: 1 }, { unique: true });
    const Probe = mongoose.models.M10AuditProbe || mongoose.model("M10AuditProbe", schema, "m10_audit_probe_never_created");
    expect(Probe.collection.collectionName).toBe("m10_audit_probe_never_created");
    const result = await auditIndexes({ models: ["M10AuditProbe"] });
    expect(result.rows[0]).toMatchObject({ missingCollection: true });
    expect(result.rows[0].toCreate.length).toBe(1);
    expect(result.drift).toEqual([]);
  });
});
