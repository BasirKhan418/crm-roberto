/**
 * M04/B6: accepted quote → project in one transaction (work items 1:1, amounts = quote total, idempotency,
 * concurrency, people checks, tender links, M04-D28 adoption of the project the quote is filed in) and the work
 * item list / update rules (money stripped and not writable without projectFinancials + projects:manage).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import DocumentModel from "@/db/models/Document";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import TenderDocument from "@/db/models/TenderDocument";
import WorkItem from "@/db/models/WorkItem";
import type { ProjectAccess } from "@/db/repository/project";
import { createProjectFromQuote, listProjectWorkItems, updateWorkItem } from "@/db/repository/work-item";
import { serializeWorkItems } from "@/lib/projects/serialize-work-item";
import { makeCatalogueItem, makeClient, makeProject, makeQuote, makeTender, makeUser, type SeedQuoteLine } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;
let B: Tenant;
let client: Awaited<ReturnType<typeof makeClient>>;
let adminAccess: ProjectAccess;

const LINES: SeedQuoteLine[] = [
  { kind: "section", number: "1", level: 0, name: "GROS ŒUVRE", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
  { kind: "item", number: "1.1", level: 1, name: "Béton", unit: "m3", quantity: 12.5, unitPriceExcludingTax: 9500, vatRate: 17 },
  { kind: "item", number: "1.2", level: 1, name: "Semelles", unit: "ml", quantity: 0.333, unitPriceExcludingTax: 1001, vatRate: 8, discountPercentage: 10 },
  { kind: "note", number: null, level: 1, name: "Fourniture et pose", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
  { kind: "section", number: "2", level: 0, name: "ENDUITS", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
  { kind: "item", number: "2.1", level: 1, name: "Enduit", unit: "m²", quantity: 85.25, unitPriceExcludingTax: 2400, vatRate: 17 },
  { kind: "subtotal", number: null, level: 1, name: "Sous-total 2", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
];

let sequence = 0;
async function quoteFor(tenant: Tenant, extra: { status?: "accepted" | "sent" | "draft"; lines?: SeedQuoteLine[]; clientOverride?: typeof client } = {}) {
  sequence += 1;
  return makeQuote({ userId: tenant.admin.id, companyId: tenant.companyId, client: extra.clientOverride ?? client, status: extra.status ?? "accepted", sequence, lines: extra.lines ?? LINES });
}

function create(tenant: Tenant, quoteId: unknown, input: Record<string, unknown> = {}, access: ProjectAccess = adminAccess) {
  return createProjectFromQuote({ companyId: tenant.companyId, scope: tenant.scope, access, userId: tenant.admin.id, quoteId: String(quoteId), input, customFields: {} });
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Quote Project");
  B = await seedTenant("Beta Quote Project");
  client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  await mongoose.model("Client").updateOne({ _id: client._id }, { $set: { addressDetails: { streetNumber: "12", streetName: "rue des Bains", postalCode: "1212", city: "Luxembourg", country: "LU" } } });
  adminAccess = { userId: A.admin.id, role: "administrator", canManage: true };
});

describe("createProjectFromQuote", () => {
  it("creates the project and one work item per quote line (subtotal skipped), amounts summing to the quote total", async () => {
    const quote = await quoteFor(A);
    const result = await create(A, quote._id, { includeMaterialsFromQuote: false });
    expect(result.success).toBe(true);
    if (!result.success) return;
    const { project, alreadyExisted, workItemCount } = result.data;
    expect(alreadyExisted).toBe(false);
    // Client report I7: the count shown is the articles (3), not the sections and notes (6 work items).
    expect(workItemCount).toBe(3);
    expect(project).toMatchObject({ status: "planned", number: "PRJ-2026-001", siteAddress: { street: "12 rue des Bains", postalCode: "1212", city: "Luxembourg", country: "LU" } });
    expect(project.name).toContain(quote.quoteNumber);
    expect(project.budget?.amountExclTax).toBe(quote.totalExcludingTax / 100);
    expect(String(project.sourceQuoteId)).toBe(String(quote._id));

    const items = await WorkItem.find({ companyId: A.companyId, projectId: project._id }).sort({ order: 1 }).lean<Array<Record<string, unknown> & { _id: unknown; parentId: unknown; sourceQuoteLineId: unknown; contractQuantity: number; unitPriceExcludingTax: number; contractAmountExcludingTax: number; versions: Array<Record<string, unknown>> }>>();
    expect(items.map((item) => [item.kind, item.number, item.level, item.unit, item.contractQuantity, item.order])).toEqual([
      ["section", "1", 0, null, 0, 0],
      ["item", "1.1", 1, "m3", 12.5, 1],
      ["item", "1.2", 1, "ml", 0.333, 2],
      ["note", null, 1, null, 0, 3],
      ["section", "2", 0, null, 0, 4],
      ["item", "2.1", 1, "m²", 85.25, 5],
    ]);
    expect(String(items[1].parentId)).toBe(String(items[0]._id));
    expect(String(items[3].parentId)).toBe(String(items[0]._id));
    expect(items[4].parentId).toBeNull();
    expect(String(items[5].parentId)).toBe(String(items[4]._id));
    const lines = quote.lineItems as unknown as Array<{ _id: unknown; unitPriceExcludingTax: number; totalExcludingTax: number }>;
    expect(items.map((item) => String(item.sourceQuoteLineId))).toEqual(lines.slice(0, 6).map((line) => String(line._id)));
    // Net unit price after discount (cents) and the line total, so Math.round(qty × price) = contract amount.
    expect(items[2]).toMatchObject({ unitPriceExcludingTax: lines[2].unitPriceExcludingTax, vatRate: 8, contractAmountExcludingTax: lines[2].totalExcludingTax });
    for (const item of items) expect(Math.round(item.contractQuantity * item.unitPriceExcludingTax)).toBe(item.contractAmountExcludingTax);
    expect(items.reduce((sum, item) => sum + item.contractAmountExcludingTax, 0)).toBe(quote.totalExcludingTax);

    expect(String((await Quote.findOne({ _id: quote._id }).lean<{ projectId: unknown }>())!.projectId)).toBe(String(project._id));
    const audit = await AuditLog.findOne({ entityType: "project", entityId: String(project._id), action: "created" }).lean<{ newValue: Record<string, unknown> }>();
    expect(audit?.newValue).toMatchObject({ sourceQuoteId: String(quote._id), workItemCount: 6 });
  });

  it("is idempotent: a second call returns the same project with alreadyExisted and creates nothing", async () => {
    const quote = await quoteFor(A);
    const first = await create(A, quote._id);
    const second = await create(A, quote._id, { name: "Other name" });
    expect(first.success && second.success).toBe(true);
    if (!first.success || !second.success) return;
    expect(second.data).toMatchObject({ alreadyExisted: true, workItemCount: 3 });
    expect(String(second.data.project._id)).toBe(String(first.data.project._id));
    expect(await Project.countDocuments({ companyId: A.companyId })).toBe(1);
    expect(await WorkItem.countDocuments({ companyId: A.companyId })).toBe(6);
  });

  it("concurrent calls create exactly one project and one set of work items", async () => {
    const quote = await quoteFor(A);
    const results = await Promise.all([create(A, quote._id), create(A, quote._id), create(A, quote._id)]);
    expect(results.every((result) => result.success)).toBe(true);
    const created = results.filter((result) => result.success && !result.data.alreadyExisted);
    expect(created).toHaveLength(1);
    const ids = new Set(results.map((result) => (result.success ? String(result.data.project._id) : "")));
    expect(ids.size).toBe(1);
    expect(await Project.countDocuments({ companyId: A.companyId })).toBe(1);
    expect(await WorkItem.countDocuments({ companyId: A.companyId })).toBe(6);
  });

  it("refuses a quote that is not accepted (409 quote_not_accepted) and another company's quote (404)", async () => {
    const sent = await quoteFor(A, { status: "sent" });
    expect(await create(A, sent._id)).toMatchObject({ success: false, status: 409, details: { code: "quote_not_accepted" } });
    const foreignClient = await makeClient({ userId: B.admin.id, companyId: B.companyId });
    const foreign = await quoteFor(B, { clientOverride: foreignClient });
    expect(await create(A, foreign._id)).toMatchObject({ success: false, status: 404 });
    expect(await create(A, "not-an-id")).toMatchObject({ success: false, status: 404 });
    expect(await Project.countDocuments({})).toBe(0);
  });

  it("supervisor and team must be active users of the company, never the external accountant (400)", async () => {
    const quote = await quoteFor(A);
    const foreignUser = await makeUser({ companyId: B.companyId, role: "manager" });
    const accountant = await makeUser({ companyId: A.companyId, role: "external_accountant" });
    const suspended = await makeUser({ companyId: A.companyId, role: "technician" });
    await mongoose.model("User").updateOne({ _id: suspended._id }, { $set: { account_status: "suspended" } });
    expect(await create(A, quote._id, { supervisorId: String(foreignUser._id) })).toMatchObject({ success: false, status: 400, field: "supervisorId" });
    expect(await create(A, quote._id, { teamUserIds: [String(accountant._id)] })).toMatchObject({ success: false, status: 400, field: "teamUserIds" });
    expect(await create(A, quote._id, { teamUserIds: [A.technician.id, String(suspended._id)] })).toMatchObject({ success: false, status: 400, field: "teamUserIds" });
    const ok = await create(A, quote._id, { supervisorId: A.admin.id, teamUserIds: [A.technician.id], startDate: new Date("2026-12-14"), status: "in_progress" });
    expect(ok.success && ok.data.project).toMatchObject({ status: "in_progress", supervisor: { _id: A.admin.id }, team: [{ _id: A.technician.id }] });
  });

  it("links the tender: the project gets the tender, the tender the project, and a 'tender_original' document", async () => {
    const quote = await quoteFor(A);
    const tender = await makeTender({
      companyId: A.companyId,
      createdBy: A.admin.id,
      title: "DPGF Tilleuls",
      original: { storageKey: `companies/${A.companyId}/tenders/2026/12/x-dpgf.xlsx`, fileName: "dpgf.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sizeBytes: 10, sha256: "c".repeat(64) },
      sourceType: "xlsx",
      status: "validated",
    });
    await Quote.updateOne({ _id: quote._id }, { $set: { tenderDocumentId: tender._id } });
    const result = await create(A, quote._id);
    if (!result.success) throw new Error(result.message);
    expect(String(result.data.project.tenderDocumentId)).toBe(String(tender._id));
    expect(String((await TenderDocument.findOne({ _id: tender._id }).lean<{ projectId: unknown }>())!.projectId)).toBe(String(result.data.project._id));
    const documents = await DocumentModel.find({ companyId: A.companyId, projectId: result.data.project._id }).lean<Array<Record<string, unknown> & { _id: unknown; parentId: unknown; sourceQuoteLineId: unknown; contractQuantity: number; unitPriceExcludingTax: number; contractAmountExcludingTax: number; versions: Array<Record<string, unknown>> }>>();
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ category: "tender_original", name: "DPGF Tilleuls" });
    expect(documents[0].versions[0]).toMatchObject({ storageKey: tender.original.storageKey, sha256: "c".repeat(64) });
    expect(await AuditLog.countDocuments({ entityType: "document", entityId: String(documents[0]._id), action: "created" })).toBe(1);
  });

  it("M04-D28: a quote already filed in a project (tender validated into it) fills that project instead of creating one", async () => {
    const quote = await quoteFor(A);
    const existing = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-2026-050", status: "planned" });
    await Quote.updateOne({ _id: quote._id }, { $set: { projectId: existing._id } });
    const result = await create(A, quote._id, { name: "ignored" });
    if (!result.success) throw new Error(result.message);
    expect(String(result.data.project._id)).toBe(String(existing._id));
    expect(result.data).toMatchObject({ alreadyExisted: false, workItemCount: 3 });
    expect(await Project.countDocuments({ companyId: A.companyId })).toBe(1);
    expect(String(result.data.project.sourceQuoteId)).toBe(String(quote._id));
    expect((await create(A, quote._id)).success && (await create(A, quote._id))).toMatchObject({ success: true, data: { alreadyExisted: true } });

    const other = await quoteFor(A);
    await Quote.updateOne({ _id: other._id }, { $set: { projectId: existing._id } });
    expect(await create(A, other._id)).toMatchObject({ success: false, status: 409, details: { projectId: String(existing._id) } });
  });

  it("includes the catalogue products of the quote as the materials plan when asked", async () => {
    const product = await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: "Ciment", priceExcludingTax: 1000, type: "product" });
    const service = await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: "Pose", priceExcludingTax: 1000, type: "service" });
    const quote = await quoteFor(A, {
      lines: [
        { kind: "item", number: "1", name: "Ciment", unit: "t", quantity: 2, unitPriceExcludingTax: 1000, vatRate: 17, productId: product._id },
        { kind: "item", number: "2", name: "Pose", unit: "h", quantity: 3, unitPriceExcludingTax: 1000, vatRate: 17, productId: service._id },
      ],
    });
    const result = await create(A, quote._id, { includeMaterialsFromQuote: true });
    if (!result.success) throw new Error(result.message);
    const project = await Project.findOne({ _id: result.data.project._id }).lean<{ materialsPlan: unknown[] }>();
    expect(project!.materialsPlan).toEqual([{ description: "Ciment", unit: "t", quantity: 2, note: "1" }]);
  });
});

describe("work items: list and update", () => {
  it("lists in order for visible projects only; the serializer drops money keys without projectFinancials", async () => {
    const quote = await quoteFor(A);
    const created = await create(A, quote._id, { teamUserIds: [A.technician.id] });
    if (!created.success) throw new Error(created.message);
    const projectId = String(created.data.project._id);
    const rows = await listProjectWorkItems({ companyId: A.companyId, access: adminAccess, projectId });
    expect(rows!.map((row) => row.order)).toEqual([0, 1, 2, 3, 4, 5]);

    const stripped = serializeWorkItems(rows!, false);
    for (const item of stripped) {
      for (const key of ["unitPriceExcludingTax", "vatRate", "contractAmountExcludingTax"]) expect(item).not.toHaveProperty(key);
    }
    expect(serializeWorkItems(rows!, true)[1]).toMatchObject({ unitPriceExcludingTax: 9500, vatRate: 17, contractAmountExcludingTax: 118750 });

    const outsider = await makeUser({ companyId: A.companyId, role: "technician" });
    expect(await listProjectWorkItems({ companyId: A.companyId, access: { userId: String(outsider._id), role: "technician", canManage: false }, projectId })).toBeNull();
    expect(await listProjectWorkItems({ companyId: A.companyId, access: { userId: A.technician.id, role: "technician", canManage: false }, projectId })).toHaveLength(6);
    expect(await listProjectWorkItems({ companyId: B.companyId, access: { userId: B.admin.id, role: "administrator", canManage: true }, projectId })).toBeNull();
  });

  it("updates instructions/status; money only when allowed (else dropped); another company → 404", async () => {
    const quote = await quoteFor(A);
    const created = await create(A, quote._id);
    if (!created.success) throw new Error(created.message);
    const item = await WorkItem.findOne({ companyId: A.companyId, number: "1.1" }).lean<{ _id: mongoose.Types.ObjectId }>();
    const id = String(item!._id);
    const base = { companyId: A.companyId, access: adminAccess, id, userId: A.admin.id };

    const dropped = await updateWorkItem({ ...base, input: { instructions: "Couler en deux passes", status: "in_progress", unitPriceExcludingTax: 1 }, canWriteFinancials: false });
    expect(dropped.success && dropped.data).toMatchObject({ instructions: "Couler en deux passes", status: "in_progress", unitPriceExcludingTax: 9500 });

    const priced = await updateWorkItem({ ...base, input: { unitPriceExcludingTax: 10000, vatRate: 8 }, canWriteFinancials: true });
    expect(priced.success && priced.data).toMatchObject({ unitPriceExcludingTax: 10000, vatRate: 8, contractAmountExcludingTax: 125000 });
    expect(await AuditLog.countDocuments({ entityType: "workItem", entityId: id, action: "updated" })).toBe(2);

    expect(await updateWorkItem({ companyId: B.companyId, access: { userId: B.admin.id, role: "administrator", canManage: true }, id, userId: B.admin.id, input: { status: "done" }, canWriteFinancials: true })).toMatchObject({ success: false, status: 404 });
    expect(await updateWorkItem({ ...base, id: "bad", input: { status: "done" }, canWriteFinancials: true })).toMatchObject({ success: false, status: 404 });
  });
});
