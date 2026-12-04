/**
 * M09 gate (lead): the migration on the FULL deterministic test seed in its pre-M09 state (no M09 seed: every company
 * has only Company.featureFlags, like production today), then the read-only verification script.
 * dry run → 0 mismatches; --apply → verify → 0 mismatches (company views identical); rollback restores the
 * pre-migration state; a company the Super Admin later moves to a plan is reported as "managed" and not compared.
 * The dry-run / apply / verify reports are written to M09_MIGRATION_REPORT_DIR when set (gate evidence).
 */
import { mkdtempSync } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import { normalizeCompanyFeatureFlags } from "@/lib/company-feature-keys";
import { getCompanyEntitlements, invalidateEntitlements } from "@/lib/modules/entitlements";
import { runFeatureFlagsToSubscriptions } from "@/scripts/migrations/20261205-feature-flags-to-subscriptions";
import { verifyFeatureFlagsMigration } from "@/scripts/migrations/verify-feature-flags-to-subscriptions";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { seedM08Golden } from "@/scripts/seed-m08-golden";
import { runSeed } from "@/scripts/seed-test";
import { startMongo, stopMongo } from "@/tests/setup/mongo";

const reportDir = process.env.M09_MIGRATION_REPORT_DIR || mkdtempSync(path.join(os.tmpdir(), "m09-verify-"));
const backupPath = mkdtempSync(path.join(os.tmpdir(), "m09-verify-backup-"));
let companyCount = 0;

async function viewsOfAllCompanies() {
  const companies = await Company.find({ deletedAt: null }).sort({ _id: 1 }).select("_id slug").lean<Array<{ _id: mongoose.Types.ObjectId; slug: string }>>();
  const views: Record<string, unknown> = {};
  for (const company of companies) {
    await invalidateEntitlements(company._id);
    const entitlements = await getCompanyEntitlements(company._id);
    views[company.slug] = { featureFlags: entitlements?.featureFlags, suspended: entitlements?.suspended };
  }
  return views;
}

beforeAll(async () => {
  await startMongo();
  await runSeed({ writeIdsFile: false });
  await seedM08Golden(); // Delta Chantiers (legacy construction company), also pre-M09
  await seedModulesAndPlans();
  companyCount = await Company.countDocuments({ deletedAt: null });
  expect(companyCount).toBeGreaterThanOrEqual(4); // Alpha, Beta, Gamma (suspended), Delta
}, 240_000);

afterAll(async () => {
  await stopMongo();
});

describe("M09 gate: migration + read-only verification on the pre-M09 test seed", () => {
  it("dry run: 0 mismatches, nothing written", async () => {
    const { report, exitCode } = await runFeatureFlagsToSubscriptions({ mode: "dry-run", reportDir, dbHost: "in-memory (test seed)" });
    expect(exitCode).toBe(0);
    expect(report.counts.mismatches).toBe(0);
    expect(report.counts.toCreate).toBe(companyCount);
    expect(await CompanySubscription.countDocuments()).toBe(0);
  });

  it("before the apply the verifier sees only legacy companies, all equal", async () => {
    const { report, exitCode } = await verifyFeatureFlagsMigration({ reportDir, dbHost: "in-memory (test seed)" });
    expect(exitCode).toBe(0);
    expect(report.counts).toMatchObject({ companies: companyCount, legacy: companyCount, migrated: 0, managed: 0, compared: companyCount, mismatches: 0 });
  });

  it("apply → every company sees exactly the same flags → verifier 0 mismatches → rollback restores", async () => {
    const before = await viewsOfAllCompanies();
    const applied = await runFeatureFlagsToSubscriptions({ mode: "apply", backupPath, reportDir, dbHost: "in-memory (test seed)" });
    expect(applied.exitCode).toBe(0);
    expect(applied.report.counts.created).toBe(companyCount);
    expect(await viewsOfAllCompanies()).toEqual(before);

    const verified = await verifyFeatureFlagsMigration({ reportDir, dbHost: "in-memory (test seed)" });
    expect(verified.exitCode).toBe(0);
    expect(verified.report.counts).toMatchObject({ migrated: companyCount, legacy: 0, managed: 0, compared: companyCount, mismatches: 0 });

    const rolledBack = await runFeatureFlagsToSubscriptions({ mode: "rollback", rollbackReportPath: applied.reportPath, reportDir, dbHost: "in-memory (test seed)" });
    expect(rolledBack.exitCode).toBe(0);
    expect(await CompanySubscription.countDocuments()).toBe(0);
    expect(await viewsOfAllCompanies()).toEqual(before);
  });

  it("a mismatch is reported (exit 2) and a company moved to a plan is 'managed', never compared", async () => {
    const applied = await runFeatureFlagsToSubscriptions({ mode: "apply", backupPath, reportDir, dbHost: "in-memory (test seed)" });
    const [first, second] = applied.report.created;
    // Managed: the Super Admin put the first company on a plan.
    await CompanySubscription.updateOne({ _id: first.subscriptionId }, { $set: { planKey: "business", overrides: [] } });
    // Mismatch: someone flipped a migrated override of the second company.
    const company = await Company.findOne({ _id: second.companyId }).lean<{ featureFlags?: Record<string, boolean> }>();
    const legacy = normalizeCompanyFeatureFlags((company?.featureFlags ?? null) as never);
    await CompanySubscription.updateOne(
      { _id: second.subscriptionId, "overrides.moduleKey": "tickets" },
      { $set: { "overrides.$.enabled": !legacy.tickets } }
    );
    await invalidateEntitlements();
    const verified = await verifyFeatureFlagsMigration({ reportDir, dbHost: "in-memory (test seed)" });
    expect(verified.exitCode).toBe(2);
    expect(verified.report.counts.managed).toBe(1);
    expect(verified.report.managed[0]).toMatchObject({ companyId: first.companyId, planKey: "business" });
    expect(verified.report.mismatches).toEqual([
      { companyId: second.companyId, slug: second.slug, kind: "migrated", key: "tickets", expected: legacy.tickets, resolved: !legacy.tickets },
    ]);
  });
});
