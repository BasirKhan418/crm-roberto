/**
 * Client functional test report of 16 Dec 2026, project screens and amendments, against a real database:
 * - an expense filed under « Matériaux » counts in the materials bar of the cost breakdown, not « Dépenses »;
 * - a project made from a quote without a site manager sent gets the person creating it (an explicit null is kept);
 * - an older project's work items without unit / number show the quote line's unit and display numbers (Ouvrages,
 *   Progress summary, amendment pricing);
 * - a workflow step change reads « Étape du projet modifiée » in the project history.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";

import Expense from "@/db/models/Expense";
import ExpenseCategory from "@/db/models/ExpenseCategory";
import Project from "@/db/models/Project";
import WorkItem from "@/db/models/WorkItem";
import { projectWorkItems } from "@/db/repository/amendment";
import { recordAuditLog } from "@/db/repository/audit";
import { getProgressSummary } from "@/db/repository/progress";
import { getProjectProfitability } from "@/db/repository/profitability";
import { type ProjectAccess } from "@/db/repository/project";
import { createProjectFromQuote, listProjectWorkItems } from "@/db/repository/work-item";
import { getProjectTimeline } from "@/lib/projects/timeline";
import { makeClient, makeExpense, makeProject, makeQuote, type SeedQuoteLine } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;
let client: Awaited<ReturnType<typeof makeClient>>;
let admin: ProjectAccess;
let sequence = 0;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Construction SA");
  client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  admin = { userId: A.admin.id, role: "administrator", canManage: true };
});

const LINES: SeedQuoteLine[] = [
  { kind: "section", name: "Gros œuvre", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
  { kind: "item", level: 1, name: "Béton", unit: "m³", quantity: 10, unitPriceExcludingTax: 10000, vatRate: 17 },
  { kind: "item", level: 1, name: "Coffrage", unit: "m²", quantity: 20, unitPriceExcludingTax: 5000, vatRate: 17 },
];

async function create(input: Record<string, unknown> = {}, lines: SeedQuoteLine[] = LINES) {
  sequence += 1;
  const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "accepted", sequence, lines });
  const result = await createProjectFromQuote({ companyId: A.companyId, scope: A.scope, access: admin, userId: A.admin.id, quoteId: String(quote._id), input, customFields: {} });
  if (!result.success) throw new Error(result.message);
  return new mongoose.Types.ObjectId(result.data.project._id);
}

describe("« Matériaux » expenses in the cost breakdown", () => {
  it("count as materials; other categories stay expenses", async () => {
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-M-1" });
    const [materials, fuel] = await ExpenseCategory.create([
      { companyId: A.companyId, name: "Matériaux", slug: "materiaux", canonicalKey: "materiaux" },
      { companyId: A.companyId, name: "Carburant", slug: "fuel", canonicalKey: "fuel" },
    ]);
    for (const [cents, categoryId] of [
      [30000, materials._id],
      [5000, fuel._id],
      [2000, null],
    ] as const) {
      const expense = await makeExpense({ companyId: A.companyId, userId: A.admin.id, amountExclVatCents: cents });
      await Expense.collection.updateOne({ _id: expense._id }, { $set: { projectId: String(project._id), categoryId, deletedAt: null } });
    }
    const result = await getProjectProfitability({ companyId: A.companyId, access: admin, id: String(project._id) });
    expect(result).toMatchObject({ materials: 300, expenses: 70, totalCost: 370 });
  });
});

describe("site manager of a project made from a signed quote", () => {
  it("defaults to the person creating it; « Aucun » (null) is kept", async () => {
    const withDefault = await create();
    expect(String((await Project.findById(withDefault).lean<{ supervisorId: unknown }>())!.supervisorId)).toBe(A.admin.id);
    const none = await create({ supervisorId: null });
    expect((await Project.findById(none).lean<{ supervisorId: unknown }>())!.supervisorId).toBeNull();
  });
});

describe("older project: work items without unit and number", () => {
  it("show the quote line's unit and display numbers in Ouvrages, Progress and amendment pricing", async () => {
    const projectId = await create();
    // What a project made before the unit / numbering fixes looks like.
    await WorkItem.updateMany({ projectId }, { $set: { unit: null, number: null } });

    const listed = (await listProjectWorkItems({ companyId: A.companyId, access: admin, projectId: String(projectId) }))!;
    expect(listed.map((row) => [row.number, row.description, row.unit ?? null])).toEqual([
      ["1", "Gros œuvre", null],
      ["1.1", "Béton", "m³"],
      ["1.2", "Coffrage", "m²"],
    ]);

    const summary = await getProgressSummary({ companyId: A.companyId, projectId, canViewFinancials: true });
    expect(summary.items.map((item) => item.number)).toEqual(["1", "1.1", "1.2"]);
    expect((await projectWorkItems(A.companyId, projectId)).map((row) => row.number)).toEqual(["1", "1.1", "1.2"]);
    // Nothing was written.
    expect(await WorkItem.countDocuments({ projectId, number: null })).toBe(3);
  });
});

describe("project history: workflow step change", () => {
  it("reads « step changed » with the field and its values", async () => {
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-H-1" });
    await recordAuditLog({ entityType: "project", entityId: String(project._id), companyId: String(A.companyId), action: "workflow.transition", performedBy: A.admin.id, fieldName: "workflowStep", oldValue: "signed", newValue: "preparation" });
    const page = await getProjectTimeline({
      companyId: A.companyId,
      projectId: String(project._id),
      viewer: { userId: A.admin.id, canViewChat: false, canManageChat: false, canViewStock: false, canViewAudit: true, canViewMaterialCost: false, canViewProjectFinancials: true },
      cursor: null,
      limit: 10,
    });
    const item = page.items.find((entry) => entry.type === "audit");
    expect(item?.summary).toContain("projectMedia.timeline.audit.step_changed");
    expect(item?.refs).toMatchObject({ field: "workflowStep", from: "signed", to: "preparation" });
  });
});
