/**
 * M09/B6 (T2): workspace setup with an industry (POST /api/workspace-setup, the real route handler).
 * - industryKey "construction" stores Company.industryKey and creates the template's fields / workflow / terminology;
 * - no industry ("" / absent) → nothing applied, exactly as before M09;
 * - an unknown or unpublished industry → 400 before any account exists;
 * - a template that fails to apply never fails the account: 200, the company exists, an AuditLog
 *   "template_apply_failed" is recorded and nothing partial is left;
 * - the bootstrap-code rule is unchanged (wrong code → 403, nothing created).
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as workspaceSetup } from "@/app/api/(auth)/workspace-setup/route";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string) => cookieJar.set(name, value),
    get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined),
    delete: (name: string) => cookieJar.delete(name),
  }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));

const BOOTSTRAP = "test-bootstrap-code";
let sequence = 0;

function body(extra: Record<string, unknown> = {}) {
  sequence += 1;
  return {
    companyName: `Industry Co ${sequence}`,
    name: "Owner",
    email: `owner-${sequence}-${Date.now()}@industry.test`,
    password: "Owner1234!",
    confirmPassword: "Owner1234!",
    bootstrapCode: BOOTSTRAP,
    ...extra,
  };
}

async function setup(payload: Record<string, unknown>) {
  const response = await workspaceSetup(
    new NextRequest("http://localhost/api/workspace-setup", { method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" } })
  );
  return { status: response.status, json: await response.json() };
}

async function companyOf(email: string) {
  const user = await User.findOne({ email: email.toLowerCase() }).lean<{ companyId: mongoose.Types.ObjectId } | null>();
  return user ? Company.findOne({ _id: user.companyId }).lean<{ _id: mongoose.Types.ObjectId; industryKey: string | null; appliedTemplates: Array<{ key: string }> } | null>() : null;
}

const previousCode = process.env.COMPANY_BOOTSTRAP_CODE;
beforeAll(async () => {
  process.env.COMPANY_BOOTSTRAP_CODE = BOOTSTRAP;
  await startMongo();
});
afterAll(async () => {
  if (previousCode === undefined) delete process.env.COMPANY_BOOTSTRAP_CODE;
  else process.env.COMPANY_BOOTSTRAP_CODE = previousCode;
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await seedIndustryTemplates();
  cookieJar.clear();
});

describe("POST /api/workspace-setup with an industry", () => {
  it('industryKey "construction" creates the fields, the workflow and the terminology (same response as before)', async () => {
    const payload = body({ industryKey: "construction" });
    const { status, json } = await setup(payload);
    expect(status).toBe(200);
    expect(json).toEqual({ success: true, message: "__i18n__:serverMessages.workspaceCreatedSuccessfully", data: { isOnboardingComplete: false, redirectTo: "/onboarding" } });
    expect(cookieJar.get("token")).toBeTruthy();

    const company = await companyOf(payload.email);
    expect(company).toMatchObject({ industryKey: "construction", appliedTemplates: [{ key: "construction", version: 1 }] });
    const fields = await CustomFieldDefinition.find({ companyId: company!._id }).lean();
    expect(fields.map((field) => `${field.entity}.${field.key}`).sort()).toEqual(
      ["project.permit_number", "project.work_type", "project.surface_m2", "project.substrate", "project.waterproofing_system", "project.guarantee", "task.lot_code"].sort()
    );
    expect(await WorkflowDefinition.countDocuments({ companyId: company!._id, entity: "project", isActive: true })).toBe(1);
    const settings = await CompanySettings.findOne({ companyId: company!._id }).lean<{ terminology: Record<string, { en: string; fr: string }> }>();
    expect(settings!.terminology.project).toEqual({ en: "Job site", fr: "Chantier" });
    expect(settings!.terminology.projects).toEqual({ en: "Job sites", fr: "Chantiers" });
  });

  it("without an industry (absent, empty or null) nothing is applied", async () => {
    for (const industryKey of [undefined, "", null]) {
      const payload = body(industryKey === undefined ? {} : { industryKey });
      expect((await setup(payload)).status).toBe(200);
      const company = await companyOf(payload.email);
      expect(company).toMatchObject({ industryKey: null, appliedTemplates: [] });
      expect(await CustomFieldDefinition.countDocuments({ companyId: company!._id })).toBe(0);
    }
  });

  it("an unknown, malformed or unpublished industry → 400 and no account", async () => {
    await IndustryTemplate.updateOne({ key: "retail" }, { $set: { isPublished: false } });
    for (const industryKey of ["nope", "Bad-Key", "retail", { $ne: "" }]) {
      const payload = body({ industryKey });
      const { status, json } = await setup(payload);
      expect(status, JSON.stringify(industryKey)).toBe(400);
      expect(json.fieldErrors?.industryKey ?? json.errors?.map((error: { field: string }) => error.field)).toBeTruthy();
      expect(await User.countDocuments({ email: payload.email.toLowerCase() })).toBe(0);
    }
    expect(await Company.countDocuments({})).toBe(0);
  });

  it("a template that fails to apply never fails the account: 200 + AuditLog template_apply_failed, nothing partial", async () => {
    // A published template whose stored content no longer validates (written directly, bypassing the admin API).
    await IndustryTemplate.updateOne({ key: "cleaning" }, { $set: { customFields: [{ entity: "project", key: "Bad Key", type: "text", label: { en: "x", fr: "y" } }] } });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const payload = body({ industryKey: "cleaning" });
      const { status, json } = await setup(payload);
      expect(status).toBe(200);
      expect(json.success).toBe(true);
      const company = await companyOf(payload.email);
      expect(company).toMatchObject({ industryKey: "cleaning", appliedTemplates: [] });
      expect(await CustomFieldDefinition.countDocuments({ companyId: company!._id })).toBe(0);
      expect(await WorkflowDefinition.countDocuments({ companyId: company!._id })).toBe(0);
      const audit = await AuditLog.find({ companyId: company!._id, action: "template_apply_failed" }).lean();
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ entityType: "companySettings", fieldName: "template.cleaning", newValue: { key: "cleaning", reason: "__i18n__:templates.errors.invalidTemplate" }, source: "system" });
      expect(errors).toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it("the bootstrap-code rule is unchanged: a wrong code → 403, nothing created, no template applied", async () => {
    const payload = body({ industryKey: "construction", bootstrapCode: "wrong" });
    expect((await setup(payload)).status).toBe(403);
    expect(await User.countDocuments({})).toBe(0);
    expect(await CustomFieldDefinition.countDocuments({})).toBe(0);
  });
});
