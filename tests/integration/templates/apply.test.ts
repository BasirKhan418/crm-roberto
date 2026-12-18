/**
 * M09/B6 + B7 (T2): applying an industry template to a company (db/repository/industry-templates.ts + the company
 * routes), against the in-memory replica set.
 * - the construction template creates its fields / workflow / terminology / units / widgets, Company.appliedTemplates
 *   gets one entry and an AuditLog "template_applied" is written;
 * - applying the same version twice creates nothing (and two concurrent applies create everything exactly once);
 * - existing data is never modified: same-key fields (same or other type), an active workflow, a set term, stored
 *   defaults stay byte-for-byte; unrelated companies are untouched;
 * - a forced error mid-way rolls the whole transaction back (no field, workflow, settings or appliedTemplates entry);
 * - the routes: preview → planHash → apply; a stale planHash → 409 templates.errors.planChanged and nothing written;
 *   apply is administrator-only; an unpublished template is invisible to companies;
 * - B7: the applied terminology reaches the server PDFs (completion report label) and the project-invoice label.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as applyRoute } from "@/app/api/settings/templates/apply/route";
import { POST as previewRoute } from "@/app/api/settings/templates/preview/route";
import { GET as listRoute } from "@/app/api/settings/templates/route";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { applyTemplateToCompany, loadTerminologySources, previewTemplateForCompany } from "@/db/repository/industry-templates";
import { withProjectTermLabel } from "@/lib/pdf/project-billing-terms";
import { renderCompletionReportPdf } from "@/lib/pdf/render-completion-report";
import { resolveTerm } from "@/lib/terminology";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";
import { request, seedTenant, type SessionUser, type Tenant } from "@/tests/integration/custom-fields/helpers";
import { makeCustomFieldDefinition, makeWorkflowDefinition } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { extractPdfText } from "@/tests/setup/pdf-text";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const L = (en: string, fr: string) => ({ en, fr });
let tenant: Tenant;

async function counts(companyId: mongoose.Types.ObjectId) {
  const [fields, workflows, settings, company] = await Promise.all([
    CustomFieldDefinition.countDocuments({ companyId }),
    WorkflowDefinition.countDocuments({ companyId }),
    CompanySettings.findOne({ companyId }).lean<Record<string, unknown> | null>(),
    Company.findOne({ _id: companyId }).lean<{ appliedTemplates: unknown[]; industryKey: string | null }>(),
  ]);
  return { fields, workflows, settings, applied: company?.appliedTemplates.length ?? 0, industryKey: company?.industryKey ?? null };
}

async function apply(companyId = tenant.companyId, extra: Partial<Parameters<typeof applyTemplateToCompany>[0]> = {}) {
  return applyTemplateToCompany({ companyId, key: "construction", publishedOnly: true, actorId: tenant.admin.id, ...extra });
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await seedIndustryTemplates();
  tenant = await seedTenant("Template Co");
  session.user = tenant.admin;
});

describe("applyTemplateToCompany", () => {
  it("creates the construction fields, workflow, terminology, units and widgets, records appliedTemplates + AuditLog", async () => {
    const result = await apply();
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.applied).toBe(true);
    expect(result.data.summary).toMatchObject({ conflict: 0, customFields: ["project.permit_number", "project.work_type", "project.surface_m2", "project.substrate", "project.waterproofing_system", "project.guarantee", "task.lot_code"] });

    const fields = await CustomFieldDefinition.find({ companyId: tenant.companyId }).sort({ entity: 1, order: 1 }).lean();
    expect(fields.map((field) => `${field.entity}.${field.key}:${field.type}:${field.order}`)).toEqual([
      "project.permit_number:text:0",
      "project.work_type:list:1",
      "project.surface_m2:number:2",
      "project.substrate:list:3",
      "project.waterproofing_system:list:4",
      "project.guarantee:list:5",
      "task.lot_code:text:0",
    ]);
    expect(fields.every((field) => String(field.createdBy) === tenant.admin.id)).toBe(true);
    const workflows = await WorkflowDefinition.find({ companyId: tenant.companyId }).lean();
    expect(workflows).toHaveLength(1);
    expect(workflows[0]).toMatchObject({ entity: "project", isActive: true, name: { en: "Job site", fr: "Chantier" } });
    expect(workflows[0].steps.map((step) => step.key)).toEqual(["prospect", "signed", "preparation", "in_progress", "acceptance", "closed"]);

    const settings = await CompanySettings.findOne({ companyId: tenant.companyId }).lean<Record<string, unknown>>();
    expect(Object.fromEntries(Object.entries(settings!.terminology as Record<string, unknown>).map(([key, value]) => [key, value]))).toMatchObject({
      project: { en: "Job site", fr: "Chantier" },
    });
    // A client and a project owner are two roles: the template no longer renames the one into the other.
    expect(settings!.terminology).not.toHaveProperty("client");
    expect((settings!.productUnits as Array<{ code: string }>).map((unit) => unit.code)).toEqual(["m", "m2", "m3", "kg", "t", "h", "day", "lump_sum", "u"]);
    expect(settings!.dashboardWidgets).toEqual([
      { key: "construction.kpis", order: 0 },
      { key: "construction.alerts", order: 1 },
      { key: "operations.overview", order: 2 },
      { key: "financial.overview", order: 3 },
    ]);
    // Schema defaults of a settings document created by the apply.
    expect(settings!.defaults).toMatchObject({ paymentTermsDays: 30, defaultVatRate: 17 });

    const company = await Company.findOne({ _id: tenant.companyId }).lean<{ industryKey: string; appliedTemplates: Array<{ key: string; version: number; appliedBy: unknown; summary: unknown }> }>();
    expect(company!.industryKey).toBe("construction");
    expect(company!.appliedTemplates).toHaveLength(1);
    expect(company!.appliedTemplates[0]).toMatchObject({ key: "construction", version: 1 });
    expect(String(company!.appliedTemplates[0].appliedBy)).toBe(tenant.admin.id);
    const audit = await AuditLog.find({ companyId: tenant.companyId, action: "template_applied" }).lean();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entityType: "companySettings", fieldName: "template.construction", newValue: { key: "construction", version: 1 } });
  });

  it("is idempotent per template version: a second apply creates nothing and records nothing", async () => {
    expect((await apply()).success).toBe(true);
    const before = await counts(tenant.companyId);
    const second = await apply();
    expect(second.success && second.data.applied).toBe(false);
    expect(second.success && second.data.plan.alreadyApplied).toBe(true);
    expect(await counts(tenant.companyId)).toEqual(before);
    expect(await AuditLog.countDocuments({ companyId: tenant.companyId, action: "template_applied" })).toBe(1);
  });

  it("two concurrent applies of the same version create everything exactly once", async () => {
    const results = await Promise.all([apply(), apply()]);
    expect(results.filter((result) => result.success && result.data.applied)).toHaveLength(1);
    expect(results.every((result) => result.success)).toBe(true);
    const after = await counts(tenant.companyId);
    expect(after).toMatchObject({ fields: 7, workflows: 1, applied: 1 });
  });

  it("a new template version is applied again and only adds what is missing", async () => {
    await apply();
    await IndustryTemplate.updateOne(
      { key: "construction" },
      { $set: { version: 2 }, $push: { customFields: { entity: "client", key: "site_contact", type: "text", label: L("Site contact", "Contact chantier") } } }
    );
    const result = await apply();
    expect(result.success && result.data.applied).toBe(true);
    expect(result.success && result.data.summary.customFields).toEqual(["client.site_contact"]);
    expect(result.success && result.data.summary.workflows).toEqual([]);
    expect((await counts(tenant.companyId)).applied).toBe(2);
  });

  it("never modifies existing fields, workflows, terminology or stored defaults", async () => {
    const sameType = await makeCustomFieldDefinition({ companyId: tenant.companyId, createdBy: tenant.admin.id, entity: "project", key: "permit_number", type: "text", label: L("Our permit", "Notre permis") });
    const otherType = await makeCustomFieldDefinition({ companyId: tenant.companyId, createdBy: tenant.admin.id, entity: "project", key: "surface_m2", type: "text", label: L("Surface", "Surface") });
    const workflow = await makeWorkflowDefinition({
      companyId: tenant.companyId,
      createdBy: tenant.admin.id,
      entity: "project",
      name: L("Our flow", "Notre flux"),
      isActive: true,
      steps: [
        { key: "a1", label: L("A", "A"), order: 0, isInitial: true },
        { key: "b1", label: L("B", "B"), order: 1, isFinal: true },
      ],
      transitions: [{ from: "a1", to: "b1" }],
    });
    await CompanySettings.create({
      companyId: tenant.companyId,
      terminology: { project: { en: "Our site", fr: "Notre site" } },
      productUnits: [{ code: "m2", label: L("square metre", "mètre carré") }],
      dashboardWidgets: [{ key: "financial.overview", order: 0 }],
      documentTexts: { legalMentions: { en: "Ours", fr: null } },
    } as Record<string, unknown>);
    const snapshot = async () =>
      JSON.stringify(
        await Promise.all([
          CustomFieldDefinition.find({ _id: { $in: [sameType._id, otherType._id] } }).sort({ _id: 1 }).lean(),
          WorkflowDefinition.findOne({ _id: workflow._id }).lean(),
        ])
      );
    const before = await snapshot();

    const result = await apply();
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.plan.customFields.map((row) => [row.key, row.action])).toEqual([
      ["permit_number", "skip-existing"],
      ["work_type", "create"],
      ["surface_m2", "conflict"],
      ["substrate", "create"],
      ["waterproofing_system", "create"],
      ["guarantee", "create"],
      ["lot_code", "create"],
    ]);
    expect(result.data.plan.workflows[0]).toMatchObject({ action: "skip-existing", reason: "activeWorkflow" });
    expect(await snapshot()).toBe(before);
    expect(await WorkflowDefinition.countDocuments({ companyId: tenant.companyId })).toBe(1);
    const settings = await CompanySettings.findOne({ companyId: tenant.companyId }).lean<Record<string, unknown>>();
    const terminology = settings!.terminology as Record<string, { en: string; fr: string }>;
    expect(terminology.project).toEqual({ en: "Our site", fr: "Notre site" });
    expect(terminology.task).toEqual({ en: "Work order", fr: "Ordre de travail" });
    const units = settings!.productUnits as Array<{ code: string; label: { en: string } }>;
    expect(units[0]).toEqual({ code: "m2", label: { en: "square metre", fr: "mètre carré" } });
    expect(units.filter((unit) => unit.code === "m2")).toHaveLength(1);
    expect(settings!.dashboardWidgets).toEqual([{ key: "financial.overview", order: 0 }]);
    expect((settings!.documentTexts as { legalMentions: unknown }).legalMentions).toEqual({ en: "Ours", fr: null });
  });

  it("rolls the whole transaction back on a forced error mid-way (nothing partial is left)", async () => {
    const other = await seedTenant("Bystander");
    const before = await counts(tenant.companyId);
    for (const step of ["company", "customFields", "workflows", "settings"] as const) {
      await expect(
        apply(tenant.companyId, {
          onStep: (current) => {
            if (current === step) throw new Error(`forced failure after ${step}`);
          },
        })
      ).rejects.toThrow(`forced failure after ${step}`);
      expect(await counts(tenant.companyId), step).toEqual(before);
    }
    expect(await AuditLog.countDocuments({ action: "template_applied" })).toBe(0);
    expect(await counts(other.companyId)).toMatchObject({ fields: 0, workflows: 0, applied: 0 });
    // The same apply then succeeds normally.
    expect((await apply()).success).toBe(true);
    expect(await counts(tenant.companyId)).toMatchObject({ fields: 7, workflows: 1, applied: 1 });
  });

  it("a stale planHash → 409 planChanged, nothing written; a deleted company → 404", async () => {
    const preview = await previewTemplateForCompany({ companyId: tenant.companyId, key: "construction", publishedOnly: true });
    expect(preview.success).toBe(true);
    if (!preview.success) return;
    await makeCustomFieldDefinition({ companyId: tenant.companyId, createdBy: tenant.admin.id, entity: "task", key: "lot_code", type: "text", label: L("Lot", "Lot") });
    const stale = await apply(tenant.companyId, { expectedPlanHash: preview.data.planHash });
    expect(stale).toMatchObject({ success: false, status: 409, message: "__i18n__:templates.errors.planChanged" });
    expect(await counts(tenant.companyId)).toMatchObject({ fields: 1, workflows: 0, applied: 0 });

    await Company.updateOne({ _id: tenant.companyId }, { $set: { deletedAt: new Date() } });
    expect(await apply()).toMatchObject({ success: false, status: 404, message: "__i18n__:templates.errors.companyNotFound" });
    expect(await previewTemplateForCompany({ companyId: tenant.companyId, key: "construction", publishedOnly: true })).toMatchObject({ success: false, status: 404 });
  });

  it("an unpublished or unknown template is not found for companies; an invalid stored template → 422", async () => {
    await IndustryTemplate.updateOne({ key: "retail" }, { $set: { isPublished: false } });
    expect(await applyTemplateToCompany({ companyId: tenant.companyId, key: "retail", publishedOnly: true, actorId: tenant.admin.id })).toMatchObject({ success: false, status: 404 });
    expect(await applyTemplateToCompany({ companyId: tenant.companyId, key: "nope", publishedOnly: false, actorId: tenant.admin.id })).toMatchObject({ success: false, status: 404 });
    await IndustryTemplate.updateOne({ key: "cleaning" }, { $set: { customFields: [{ entity: "project", key: "Bad Key", type: "text", label: L("x", "y") }] } });
    expect(await applyTemplateToCompany({ companyId: tenant.companyId, key: "cleaning", publishedOnly: true, actorId: tenant.admin.id })).toMatchObject({
      success: false,
      status: 422,
      message: "__i18n__:templates.errors.invalidTemplate",
    });
    expect((await counts(tenant.companyId)).fields).toBe(0);
  });
});

describe("company routes", () => {
  it("GET lists the published templates and the company's current industry", async () => {
    await IndustryTemplate.updateOne({ key: "retail" }, { $set: { isPublished: false } });
    const response = await listRoute();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items.map((item: { key: string }) => item.key)).toEqual([
      "construction",
      "graphic_design",
      "it_services",
      "cleaning",
      "professional_services",
      "electrician",
      "plumber",
      "painter",
      "garage",
      "carpenter",
      "gardener",
      "architecture",
    ]);
    expect(body.items[0]).toMatchObject({ icon: "HardHat", version: 1, counts: { customFields: 7, workflows: 1, terminology: 4, productUnits: 9, dashboardWidgets: 4 } });
    expect(body.current).toEqual({ industryKey: null, appliedTemplates: [] });
  });

  it("preview → planHash → apply; the same planHash a second time answers applied:false; a stale hash → 409", async () => {
    const preview = await previewRoute(request("/api/settings/templates/preview", "POST", { key: "construction" }));
    expect(preview.status).toBe(200);
    const { item } = await preview.json();
    expect(item.planHash).toMatch(/^[a-f0-9]{64}$/);
    expect(item.plan.summary.create).toBeGreaterThan(0);

    const applied = await applyRoute(request("/api/settings/templates/apply", "POST", { key: "construction", planHash: item.planHash }));
    expect(applied.status).toBe(200);
    expect((await applied.json()).item.applied).toBe(true);
    // The plan changed (everything now exists): the old hash is stale.
    const again = await applyRoute(request("/api/settings/templates/apply", "POST", { key: "construction", planHash: item.planHash }));
    expect(again.status).toBe(409);
    expect((await again.json()).message).toBe("__i18n__:templates.errors.planChanged");
    const fresh = await (await previewRoute(request("/api/settings/templates/preview", "POST", { key: "construction" }))).json();
    expect(fresh.item.plan.alreadyApplied).toBe(true);
    const noop = await applyRoute(request("/api/settings/templates/apply", "POST", { key: "construction", planHash: fresh.item.planHash }));
    expect(noop.status).toBe(200);
    expect((await noop.json()).item.applied).toBe(false);
    expect((await counts(tenant.companyId)).applied).toBe(1);
  });

  it("validation, unknown template, non-administrators and anonymous callers", async () => {
    expect((await previewRoute(request("/api/settings/templates/preview", "POST", { key: { $ne: "" } }))).status).toBe(400);
    expect((await previewRoute(request("/api/settings/templates/preview", "POST", { key: "nope" }))).status).toBe(404);
    expect((await applyRoute(request("/api/settings/templates/apply", "POST", { key: "construction" }))).status).toBe(400);
    expect((await applyRoute(request("/api/settings/templates/apply", "POST", { key: "construction", planHash: "0".repeat(64), companyId: "x" }))).status).toBe(400);

    session.user = tenant.technician;
    expect((await previewRoute(request("/api/settings/templates/preview", "POST", { key: "construction" }))).status).toBe(403);
    expect((await applyRoute(request("/api/settings/templates/apply", "POST", { key: "construction", planHash: "0".repeat(64) }))).status).toBe(403);
    session.user = null;
    expect((await applyRoute(request("/api/settings/templates/apply", "POST", { key: "construction", planHash: "0".repeat(64) }))).status).toBe(401);
    expect((await counts(tenant.companyId)).fields).toBe(0);
  });
});

describe("B7 terminology on server documents", () => {
  const report = (companyId: mongoose.Types.ObjectId) => ({
    _id: new mongoose.Types.ObjectId(),
    companyId,
    version: 1,
    completionDate: new Date("2026-12-01T00:00:00.000Z"),
    workSnapshot: [],
    amendmentSnapshot: [],
    reservations: [],
  });
  const render = (companyId: mongoose.Types.ObjectId, locale: "en" | "fr") =>
    renderCompletionReportPdf({ locale, report: report(companyId), project: { number: "P-1", name: "Roof" }, client: { name: "ACME", rows: [] }, photos: [], showAmounts: false, signature: null });

  it("a company without terminology keeps the built-in labels; after the construction template the PDF says Job site, and a client stays a client", async () => {
    const plain = (await extractPdfText(await render(tenant.companyId, "en"))).join("\n");
    expect(plain).toMatch(/Project/i);
    expect(plain).not.toMatch(/Job site/i);

    await apply();
    const english = (await extractPdfText(await render(tenant.companyId, "en"))).join("\n");
    expect(english).toMatch(/Job site/i);
    const french = (await extractPdfText(await render(tenant.companyId, "fr"))).join("\n");
    expect(french).toMatch(/Chantier/i);
    expect(french).not.toMatch(/Maître d'ouvrage/i);
  });

  it("a company that applied the former construction template reads 'Client' again, without a migration", async () => {
    await CompanySettings.updateOne({ companyId: tenant.companyId }, { $set: { terminology: { client: { en: "Client", fr: "Maître d'ouvrage" }, clients: { en: "Clients", fr: "Maîtres d'ouvrage" }, project: { en: "Job site", fr: "Chantier" } } } }, { upsert: true });
    const sources = await loadTerminologySources(tenant.companyId);
    expect(resolveTerm(sources, "client", "fr")).toBe("Client");
    expect(resolveTerm(sources, "clients", "fr")).toBe("Clients");
    expect(resolveTerm(sources, "project", "fr")).toBe("Chantier");
    // A word the company chose itself is kept.
    await CompanySettings.updateOne({ companyId: tenant.companyId }, { $set: { "terminology.client": { en: "Customer", fr: "Donneur d'ordre" } } });
    expect(resolveTerm(await loadTerminologySources(tenant.companyId), "client", "fr")).toBe("Donneur d'ordre");
  });

  it("terminology sources: company renames win over the applied template; project-invoice label follows", async () => {
    await apply();
    await CompanySettings.updateOne({ companyId: tenant.companyId }, { $set: { "terminology.project": { en: "Worksite", fr: "Ouvrage" } } });
    const sources = await loadTerminologySources(tenant.companyId);
    expect(resolveTerm(sources, "project", "fr")).toBe("Ouvrage");
    expect(resolveTerm(sources, "projects", "fr")).toBe("Chantiers");
    expect(resolveTerm(sources, "workItem", "en")).toBe("Work item");

    const billing = { kind: "progress" as const, sequence: 1, projectNumber: "P-1", projectName: "Roof", progressLines: [], workBilled: 0, advanceRecovery: null, contract: null, originalInvoiceNumber: null, creditNoteReason: null };
    expect(await withProjectTermLabel(billing, String(tenant.companyId), "en")).toEqual({ ...billing, projectLabel: "Worksite" });
    expect(await withProjectTermLabel(undefined, String(tenant.companyId), "en")).toBeUndefined();
    const other = await seedTenant("No terms");
    expect(await withProjectTermLabel(billing, String(other.companyId), "fr")).toBe(billing);
    // A broken id never throws (a PDF must not fail because of a label).
    expect(await loadTerminologySources("not-an-id")).toEqual({ company: null, templates: [] });
  });
});
