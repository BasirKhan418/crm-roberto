/**
 * M09/B3: scripts/migrations/20261205-feature-flags-to-subscriptions.ts on the in-memory DB (00-GROUND-RULES §9):
 * companies with varied legacy flags (+ one suspended, one deleted) → dry run writes nothing → apply → every
 * company's resolved featureFlags (all 14 keys) equal the legacy flags → second apply creates 0 → pilot gets
 * construction → a verification mismatch exits 2 and writes nothing → rollback deletes exactly the created
 * subscriptions and the resolution falls back to the legacy flags (M09-D4).
 */
import { mkdtempSync, readFileSync } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import { normalizeCompanyFeatureFlags } from "@/lib/company-feature-keys";
import { getCompanyEntitlements } from "@/lib/modules/entitlements";
import { runFeatureFlagsToSubscriptions, type FeatureFlagsMigrationReport } from "@/scripts/migrations/20261205-feature-flags-to-subscriptions";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompany } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

let reportDir: string;
let backupPath: string;
const NOW = new Date("2026-12-05T08:00:00.000Z");

type Fixture = { id: mongoose.Types.ObjectId; slug: string; flags: Record<string, boolean> | null; status?: "active" | "suspended" };
let fixtures: Record<"defaults" | "allOff" | "construction" | "paid" | "suspended" | "pilot" | "deleted", Fixture>;

async function snapshot() {
  return { subscriptions: await CompanySubscription.find({}).sort({ companyId: 1 }).lean(), companies: await Company.find({}).sort({ _id: 1 }).lean() };
}

async function resolvedFlags(id: mongoose.Types.ObjectId) {
  const entitlements = await getCompanyEntitlements(id);
  return entitlements?.featureFlags ?? null;
}

beforeAll(async () => {
  await startMongo();
  reportDir = mkdtempSync(path.join(os.tmpdir(), "m09-ff-migration-"));
  backupPath = mkdtempSync(path.join(os.tmpdir(), "m09-backup-"));
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  const make = async (slug: string, flags: Record<string, boolean> | null, status: "active" | "suspended" = "active"): Promise<Fixture> => {
    const company = await makeCompany({ name: slug, slug, status, ...(flags ? { featureFlags: flags } : {}) });
    if (!flags) await mongoose.connection.db!.collection("companies").updateOne({ _id: company._id }, { $unset: { featureFlags: "" } });
    return { id: company._id, slug, flags, status };
  };
  fixtures = {
    defaults: await make("defaults-co", null),
    allOff: await make("all-off-co", { expenses: false, tickets: false, financialDashboard: false, accountantPortal: false, exports: false, advancedRoles: false, customFields: false, workflows: false, businessCenter: false }),
    construction: await make("construction-co", { expenses: true, tickets: false, financialDashboard: true, accountantPortal: false, exports: true, advancedRoles: true, businessCenter: true, construction: true }),
    paid: await make("paid-co", { expenses: true, tickets: true, financialDashboard: true, accountantPortal: true, exports: true, advancedRoles: false, businessCenter: true, construction: true, aiTenderImport: false, voiceMessages: true, videoMessages: true, aiTranscription: true }),
    suspended: await make("suspended-co", { expenses: false, tickets: true, financialDashboard: true, accountantPortal: true, exports: true, advancedRoles: false }, "suspended"),
    pilot: await make("applux", { expenses: true, tickets: true, financialDashboard: true, accountantPortal: true, exports: true, advancedRoles: false, businessCenter: true }),
    deleted: await make("deleted-co", { expenses: true, tickets: true, financialDashboard: true, accountantPortal: true, exports: true, advancedRoles: false }),
  };
  await Company.updateOne({ _id: fixtures.deleted.id }, { $set: { deletedAt: NOW } });
});

const live = () => Object.entries(fixtures).filter(([key]) => key !== "deleted").map(([, fixture]) => fixture);
const legacyOf = (fixture: Fixture) => normalizeCompanyFeatureFlags((fixture.flags ?? null) as never);

describe("M09/B3 feature flags → subscriptions migration", () => {
  it("dry run writes nothing, reports what --apply would create and passes the verification", async () => {
    const before = await snapshot();
    const { report, reportPath, exitCode } = await runFeatureFlagsToSubscriptions({ mode: "dry-run", reportDir, now: NOW, pilotSlugs: ["applux"] });
    expect(exitCode).toBe(0);
    expect(report.counts).toMatchObject({ companies: 7, deleted: 1, existing: 0, toCreate: 6, created: 0, pilots: 1, mismatches: 0 });
    expect(report.created).toEqual([]);
    expect(await snapshot()).toEqual(before);
    expect(reportPath).toMatch(/feature-flags-to-subscriptions-.*-dry-run\.json$/);
    expect(JSON.parse(readFileSync(reportPath, "utf8")).mode).toBe("dry-run");
  });

  it("--apply requires an existing --backup-path", async () => {
    await expect(runFeatureFlagsToSubscriptions({ mode: "apply", reportDir, now: NOW })).rejects.toThrow(/--backup-path/);
    await expect(runFeatureFlagsToSubscriptions({ mode: "apply", reportDir, now: NOW, backupPath: path.join(backupPath, "missing") })).rejects.toThrow(/does not exist/);
    expect(await CompanySubscription.countDocuments()).toBe(0);
  });

  it("apply → every company resolves to its legacy flags (14 keys), suspended mirrored, pilot gets construction; idempotent; rollback restores the legacy resolution", async () => {
    const legacyBefore = new Map<string, unknown>();
    for (const fixture of live()) legacyBefore.set(fixture.slug, await resolvedFlags(fixture.id));
    const companiesBefore = await Company.find({}).sort({ _id: 1 }).lean();

    const applied = await runFeatureFlagsToSubscriptions({ mode: "apply", reportDir, backupPath, now: NOW, pilotSlugs: ["APPLUX", "zenith"] });
    expect(applied.exitCode).toBe(0);
    expect(applied.report.counts).toMatchObject({ toCreate: 6, created: 6, pilots: 1, mismatches: 0 });
    expect(applied.report.unknownPilotSlugs).toEqual(["zenith"]);
    expect(await CompanySubscription.countDocuments()).toBe(6);
    expect(await CompanySubscription.exists({ companyId: fixtures.deleted.id })).toBeNull();
    // Company.featureFlags (rollback path) is never touched.
    expect(await Company.find({}).sort({ _id: 1 }).lean()).toEqual(companiesBefore);

    for (const fixture of live()) {
      const subscription = await CompanySubscription.findOne({ companyId: fixture.id }).lean<{ planKey: string | null; status: string; source: string; billingCycle: string; overrides: Array<{ moduleKey: string; enabled: boolean; reason: string }> }>();
      expect(subscription).toMatchObject({ planKey: null, source: "manual", billingCycle: "custom", status: fixture.status === "suspended" ? "suspended" : "active" });
      expect(subscription!.overrides).toHaveLength(14);
      const entitlements = await getCompanyEntitlements(fixture.id);
      expect(entitlements?.source).toBe("subscription");
      if (fixture.status === "suspended") {
        expect(entitlements?.suspended).toBe(true);
        continue;
      }
      const expected = fixture === fixtures.pilot ? { ...legacyOf(fixture), construction: true } : legacyOf(fixture);
      expect(entitlements?.featureFlags).toEqual(expected);
      if (fixture !== fixtures.pilot) expect(entitlements?.featureFlags).toEqual(legacyBefore.get(fixture.slug));
    }
    const pilot = await CompanySubscription.findOne({ companyId: fixtures.pilot.id }).lean<{ overrides: Array<{ moduleKey: string; enabled: boolean; reason: string }> }>();
    expect(pilot!.overrides.find((row) => row.moduleKey === "construction")).toMatchObject({ enabled: true, reason: expect.stringMatching(/pilot/) });
    expect((await getCompanyEntitlements(fixtures.pilot.id))?.modules.construction).toMatchObject({ entitled: true, reason: "override" });

    const report = JSON.parse(readFileSync(applied.reportPath, "utf8")) as FeatureFlagsMigrationReport;
    expect(report.created.map((row) => row.subscriptionId).sort()).toEqual((await CompanySubscription.find({}).select("_id").lean()).map((row) => String(row._id)).sort());

    // Idempotent: a second apply creates nothing and changes no subscription.
    const between = await snapshot();
    const again = await runFeatureFlagsToSubscriptions({ mode: "apply", reportDir, backupPath, now: NOW, pilotSlugs: ["applux"] });
    expect(again.exitCode).toBe(0);
    expect(again.report.counts).toMatchObject({ existing: 6, toCreate: 0, created: 0 });
    expect(await snapshot()).toEqual(between);

    // A subscription created after the migration (not in the report) survives the rollback.
    const late = await makeCompany({ name: "late-co", slug: "late-co" });
    await CompanySubscription.create({ companyId: late._id, planKey: "pro", status: "active" });

    const rolledBack = await runFeatureFlagsToSubscriptions({ mode: "rollback", rollbackReportPath: applied.reportPath, reportDir });
    expect(rolledBack.report.rollback?.deleted).toBe(6);
    expect(await CompanySubscription.countDocuments()).toBe(1);
    expect(await CompanySubscription.exists({ companyId: late._id })).not.toBeNull();
    for (const fixture of live()) {
      const entitlements = await getCompanyEntitlements(fixture.id);
      expect(entitlements?.source).toBe("legacy");
      if (fixture.status !== "suspended") expect(entitlements?.featureFlags).toEqual(legacyBefore.get(fixture.slug));
    }
    expect(await Company.find({ _id: { $ne: late._id } }).sort({ _id: 1 }).lean()).toEqual(companiesBefore);
  });

  it("a verification mismatch (dependency, retired module) exits 2 and writes nothing, even with --apply", async () => {
    // businessCenter off + construction on: the dependency rule would switch construction off → not identical.
    await Company.updateOne({ _id: fixtures.allOff.id }, { $set: { "featureFlags.construction": true } });
    const before = await snapshot();
    const { report, exitCode } = await runFeatureFlagsToSubscriptions({ mode: "apply", reportDir, backupPath, now: NOW });
    expect(exitCode).toBe(2);
    expect(report.counts.created).toBe(0);
    expect(report.mismatches).toContainEqual({ companyId: String(fixtures.allOff.id), slug: "all-off-co", key: "construction", expected: true, resolved: false });
    expect(await snapshot()).toEqual(before);

    // A retired module that a company still has on is a mismatch too (every one of the 14 keys is compared).
    await Company.updateOne({ _id: fixtures.allOff.id }, { $set: { "featureFlags.construction": false } });
    await mongoose.connection.db!.collection("moduledefinitions").updateOne({ key: "tickets" }, { $set: { isActive: false } });
    const retired = await runFeatureFlagsToSubscriptions({ mode: "dry-run", reportDir, now: NOW });
    expect(retired.exitCode).toBe(2);
    expect(retired.report.mismatches.filter((row) => row.key === "tickets").map((row) => row.slug).sort()).toEqual(["applux", "defaults-co", "paid-co", "suspended-co"]);
    expect(await CompanySubscription.countDocuments()).toBe(0);
  });

  it("rollback refuses a report that is not an apply of this migration", async () => {
    const dry = await runFeatureFlagsToSubscriptions({ mode: "dry-run", reportDir, now: NOW });
    await expect(runFeatureFlagsToSubscriptions({ mode: "rollback", rollbackReportPath: dry.reportPath, reportDir })).rejects.toThrow(/--apply run/);
  });
});
