/**
 * Client review (APPLUX, 2026-12-07): the industry chosen when a company is created must shape the whole workspace,
 * through BOTH creation paths (Super Admin "Create company" and the public sign-up), for all 12 templates:
 * industry key, modules (construction family for the building trades, its workshop part for field service; Dashboard and the general modules never
 * hidden), terminology, custom fields, workflows with their automations, dashboard blocks. Changing industry later
 * switches all of it, and the words of the previous industry never stay behind.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sentCodes = new Map<string, string>();
vi.mock("@/emails/platform/platformEmails", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendPlatformEmail: vi.fn(async (email: { to: string | string[]; code?: string | null }) => {
    if (email.code) sentCodes.set(String(email.to), email.code);
  }),
}));
vi.mock("@/emails/auth/sendInvitationEmail", () => ({ sendInvitationEmail: vi.fn(async () => ({ success: true })) }));

import Company from "@/db/models/Company";
import CompanyProfile from "@/db/models/CompanyProfile";
import CompanySettings from "@/db/models/CompanySettings";
import CompanySubscription from "@/db/models/CompanySubscription";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { provisionCompany } from "@/db/repository/company-provisioning";
import { applyTemplateToCompany, loadTerminologySources } from "@/db/repository/industry-templates";
import { startRegistration, verifyRegistration } from "@/db/repository/registration";
import { CONSTRUCTION_FAMILY, modulesHiddenForIndustry } from "@/lib/industry/modules";
import { resolveTerm } from "@/lib/terminology";
import { seedIndustryTemplates, validatedIndustryTemplateSeeds } from "@/scripts/seed-industry-templates";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const ADMIN_ID = "65f000000000000000000001";
const TEMPLATES = validatedIndustryTemplateSeeds();
let sequence = 0;

beforeAll(async () => {
  await startMongo();
  await User.init();
});
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  await seedIndustryTemplates();
  sentCodes.clear();
});

async function viaSuperAdmin(industryKey: string): Promise<string> {
  sequence += 1;
  const result = await provisionCompany(
    { companyName: `Admin ${industryKey} ${sequence}`, ownerName: "Owner", ownerEmail: `admin-${sequence}@industry.test`, locale: "fr", industryKey, start: { kind: "trial" }, sendInvitation: false },
    { adminId: ADMIN_ID }
  );
  if (!result.success) throw new Error(JSON.stringify(result));
  return result.data.companyId;
}

async function viaPublicSignup(industryKey: string): Promise<string> {
  sequence += 1;
  const email = `signup-${sequence}@industry.test`;
  const started = await startRegistration(
    { companyName: `Signup ${industryKey} ${sequence}`, ownerName: "Owner", email, password: "Str0ng!Passw0rd", locale: "fr", acceptTerms: true, industryKey } as never,
    { locale: "fr" }
  );
  if (!started.success) throw new Error(JSON.stringify(started));
  const verified = await verifyRegistration({ token: started.data.token, code: sentCodes.get(email)! });
  if (!verified.success || verified.data.status !== "approved") throw new Error(JSON.stringify(verified));
  const user = await User.findOne({ email }).lean<{ companyId: mongoose.Types.ObjectId }>();
  return String(user!.companyId);
}

async function workspaceOf(companyId: string) {
  const id = new mongoose.Types.ObjectId(companyId);
  const [company, subscription, settings, workflows, fields, sources] = await Promise.all([
    Company.findById(id).lean<{ industryKey?: string | null; appliedTemplates?: Array<{ key: string }> }>(),
    CompanySubscription.findOne({ companyId: id }).lean<{ hiddenModuleKeys?: string[] }>(),
    CompanySettings.findOne({ companyId: id }).lean<{ dashboardWidgets?: Array<{ key: string }> }>(),
    WorkflowDefinition.find({ companyId: id, isActive: true }).lean<Array<{ entity: string; automations: unknown[] }>>(),
    CustomFieldDefinition.find({ companyId: id }).lean<Array<{ entity: string; key: string }>>(),
    loadTerminologySources(companyId),
  ]);
  return { company, hidden: subscription?.hiddenModuleKeys ?? [], widgets: (settings?.dashboardWidgets ?? []).map((widget) => widget.key), workflows, fields, sources };
}

describe.each([
  ["Super Admin creation", viaSuperAdmin],
  ["public registration", viaPublicSignup],
] as const)("%s", (_path, create) => {
  it.each(TEMPLATES.map((template) => [template.key, template] as const))("%s: the workspace follows the industry", async (key, template) => {
    const workspace = await workspaceOf(await create(key));
    expect(workspace.company?.industryKey).toBe(key);
    expect(workspace.company?.appliedTemplates?.map((entry) => entry.key)).toContain(key);

    // Modules: only the construction family depends on the industry (building trades keep all of it, field-service
    // trades such as the garage keep the workshop part, the others none); general modules are never hidden.
    const hiddenFamily = modulesHiddenForIndustry(template.moduleKeys);
    for (const family of CONSTRUCTION_FAMILY) expect(workspace.hidden.includes(family), `${key} ${family}`).toBe(hiddenFamily.includes(family));
    if (key === "garage") expect(workspace.hidden).toEqual(["aiTenderImport"]);
    for (const general of ["financialDashboard", "businessCenter", "expenses", "tickets", "quotes", "invoices"]) expect(workspace.hidden).not.toContain(general);

    // Words, fields, workflows with automations, dashboard.
    for (const [term, label] of Object.entries(template.terminology)) {
      if (["projects", "tasks", "clients", "workItems", "sites"].includes(term)) continue;
      expect(resolveTerm(workspace.sources, term, "fr"), `${key} ${term}`).toBe(label.fr);
    }
    for (const field of template.customFields) expect(workspace.fields.some((row) => row.entity === field.entity && row.key === field.key), `${key} ${field.key}`).toBe(true);
    for (const workflow of template.workflows) {
      const stored = workspace.workflows.find((row) => row.entity === workflow.entity);
      expect(stored, `${key} ${workflow.entity}`).toBeTruthy();
      expect(stored!.automations.length).toBe(workflow.automations.length);
    }
    expect(workspace.widgets).toEqual(template.dashboardWidgets.map((widget) => widget.key));
  });
});

describe("Super Admin creation", () => {
  it("creates the company profile at once (an invited owner never sees 'Company profile not found')", async () => {
    const companyId = await viaSuperAdmin("it_services");
    expect(await CompanyProfile.exists({ companyId: new mongoose.Types.ObjectId(companyId) })).toBeTruthy();
  });
});

describe("changing industry", () => {
  it("IT services → construction → IT services switches modules and words, without leftovers", async () => {
    const companyId = await viaSuperAdmin("it_services");
    const owner = (await Company.findById(companyId).lean<{ ownerUserId: mongoose.Types.ObjectId }>())!.ownerUserId;
    let workspace = await workspaceOf(companyId);
    expect(workspace.hidden).toEqual(expect.arrayContaining([...CONSTRUCTION_FAMILY]));
    expect(resolveTerm(workspace.sources, "project", "fr")).toBe("Projet informatique");

    expect((await applyTemplateToCompany({ companyId, key: "construction", publishedOnly: true, actorId: String(owner) })).success).toBe(true);
    workspace = await workspaceOf(companyId);
    expect(workspace.company?.industryKey).toBe("construction");
    for (const family of CONSTRUCTION_FAMILY) expect(workspace.hidden).not.toContain(family);
    expect(resolveTerm(workspace.sources, "project", "fr")).toBe("Chantier");
    expect(resolveTerm(workspace.sources, "task", "fr")).not.toBe("Intervention");

    expect((await applyTemplateToCompany({ companyId, key: "it_services", publishedOnly: true, actorId: String(owner) })).success).toBe(true);
    workspace = await workspaceOf(companyId);
    expect(workspace.company?.industryKey).toBe("it_services");
    expect(workspace.hidden).toEqual(expect.arrayContaining([...CONSTRUCTION_FAMILY]));
    expect(resolveTerm(workspace.sources, "project", "fr")).toBe("Projet informatique");
  });
});
