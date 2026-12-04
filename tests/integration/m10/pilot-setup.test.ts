/**
 * M10/B6: scripts/setup-pilot-companies.ts (npm run setup:pilots).
 *   - the dry run (default) writes nothing;
 *   - --apply creates the 4 pilot companies with their industry template + a manual active CompanySubscription on the
 *     M10-D6 plan, the owner invited (email in the test outbox, pending, never a chosen password);
 *   - a second --apply changes 0 and sends no email;
 *   - --apply is refused while a TODO value remains (the committed pilots.json carries TODO owner emails);
 *   - the production guard refuses a non-local host without --i-know-this-is-production.
 */
import { promises as fs } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Admin from "@/db/models/Admin";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import User from "@/db/models/User";
import { adminFeatureFlagsOf } from "@/db/repository/legacy-flag-overrides";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { assertTargetAllowed, loadPilotDefinitions, PilotSetupError, runPilotSetup, todoMarkers } from "@/scripts/setup-pilot-companies";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const EXPECTED = [
  { slug: "applux", template: "construction", plan: "business" },
  { slug: "zenith", template: "retail", plan: "pro" },
  { slug: "faya-meubles-marques", template: "retail", plan: "pro" },
  { slug: "ac-creation", template: "graphic_design", plan: "starter" },
];

let tmpDir: string;
let localFile: string;
const silent = () => undefined;

async function counts() {
  const [companies, users, subscriptions, fields, audits] = await Promise.all([
    Company.countDocuments({}),
    User.countDocuments({}),
    CompanySubscription.countDocuments({}),
    CustomFieldDefinition.countDocuments({}),
    AuditLog.countDocuments({}),
  ]);
  return { companies, users, subscriptions, fields, audits };
}

beforeAll(async () => {
  await startMongo();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "pilots-"));
  localFile = path.join(tmpDir, "pilots.local.json");
  await fs.writeFile(
    localFile,
    JSON.stringify(EXPECTED.map((row) => ({ slug: row.slug, ownerEmail: `owner.${row.slug}@pilot.test`, ownerName: `Owner ${row.slug}` })))
  );
});
afterAll(async () => {
  await stopMongo();
  await fs.rm(tmpDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  await seedModulesAndPlans();
  await seedIndustryTemplates();
  await Admin.create({ name: "Platform Admin", email: "root@roby.test", password: "x".repeat(60) });
});

describe("M10/B6 setup:pilots", () => {
  it("the committed pilots.json carries the 4 pilots with M10-D6 templates / plans and TODO owner emails only", async () => {
    const pilots = await loadPilotDefinitions({ local: path.join(tmpDir, "missing.json") });
    expect(pilots.map((row) => [row.slug, row.industryTemplate, row.plan])).toEqual(EXPECTED.map((row) => [row.slug, row.template, row.plan]));
    expect(pilots.every((row) => row.ownerEmail === "todo")).toBe(true);
    expect(todoMarkers(pilots)).toContain("applux.ownerEmail");
  });

  it("a dry run (default) changes nothing and reports the planned changes", async () => {
    const before = await counts();
    const result = await runPilotSetup({ apply: false, files: { local: localFile }, log: silent });
    expect(await counts()).toEqual(before);
    expect(getOutbox()).toHaveLength(0);
    for (const row of EXPECTED) {
      expect(result.perPilot[row.slug].map((change) => change.action)).toEqual(expect.arrayContaining(["company_created", "owner_invited", "subscription_created", "template_applied"]));
    }
  });

  it("--apply creates 4 companies with template + manual active subscription, invites the owners; a second --apply changes 0", async () => {
    const first = await runPilotSetup({ apply: true, files: { local: localFile }, log: silent, baseUrl: "https://app.roby.test" });
    expect(first.invitationsSent).toBe(4);

    for (const row of EXPECTED) {
      const company = await Company.findOne({ slug: row.slug }).lean<{ _id: mongoose.Types.ObjectId; ownerUserId: mongoose.Types.ObjectId; industryKey: string; appliedTemplates: Array<{ key: string }> }>();
      expect(company, row.slug).toBeTruthy();
      expect(company!.industryKey).toBe(row.template);
      expect(company!.appliedTemplates.map((applied) => applied.key)).toEqual([row.template]);
      const subscription = await CompanySubscription.findOne({ companyId: company!._id }).lean<{ planKey: string; status: string; source: string }>();
      expect(subscription).toMatchObject({ planKey: row.plan, status: "active", source: "manual" });
      const owner = await User.findOne({ _id: company!.ownerUserId }).select("+invitationTokenHash").lean<{ email: string; role: string; companyId: mongoose.Types.ObjectId; invitationStatus: string; isEmailVerified: boolean; invitationTokenHash: string | null }>();
      expect(owner).toMatchObject({ email: `owner.${row.slug}@pilot.test`, role: "administrator", invitationStatus: "pending", isEmailVerified: false });
      expect(String(owner!.companyId)).toBe(String(company!._id));
      expect(owner!.invitationTokenHash).toBeTruthy();
      const mail = getOutbox().find((message) => message.to.includes(`owner.${row.slug}@pilot.test`));
      expect(mail, row.slug).toBeTruthy();
      expect(mail!.html ?? mail!.text ?? "").toContain("https://app.roby.test/signup?invitationToken=");
    }
    // The graphic_design template needs businessCenter, which the starter plan lacks → a pilot override.
    const ac = await Company.findOne({ slug: "ac-creation" }).lean<{ _id: mongoose.Types.ObjectId }>();
    expect((await adminFeatureFlagsOf(ac!._id))?.businessCenter).toBe(true);
    const applux = await Company.findOne({ slug: "applux" }).lean<{ _id: mongoose.Types.ObjectId }>();
    expect((await adminFeatureFlagsOf(applux!._id))?.construction).toBe(true);

    const before = await counts();
    const mails = getOutbox().length;
    const second = await runPilotSetup({ apply: true, files: { local: localFile }, log: silent });
    expect(second.changes).toEqual([]);
    expect(second.invitationsSent).toBe(0);
    expect(await counts()).toEqual(before);
    expect(getOutbox()).toHaveLength(mails);
  });

  it("refuses --apply while any TODO remains, and writes nothing", async () => {
    const before = await counts();
    await expect(runPilotSetup({ apply: true, files: { local: path.join(tmpDir, "missing.json") }, log: silent })).rejects.toThrow(/TODO/);
    expect(await counts()).toEqual(before);
    expect(getOutbox()).toHaveLength(0);
  });

  it("production guard: a non-local host needs --i-know-this-is-production", () => {
    expect(() => assertTargetAllowed("mongodb+srv://user:pw@cluster0.example.mongodb.net/roby", false)).toThrow(PilotSetupError);
    expect(() => assertTargetAllowed("mongodb://db.prod.example.com:27017/roby", false)).toThrow(/production/);
    expect(() => assertTargetAllowed("mongodb+srv://user:pw@cluster0.example.mongodb.net/roby", true)).not.toThrow();
    expect(() => assertTargetAllowed("mongodb://127.0.0.1:27017/roby", false)).not.toThrow();
  });
});
