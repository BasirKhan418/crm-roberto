/**
 * Client functional test report of 16 Dec 2026, phase 2, against a real database:
 * B5 the quote's payment schedule reaches the project; B9 catalogue products become material requirements;
 * B7 a contact with documents shows what is linked to it; B8 the starting step is the one chosen and the job moves on
 * by itself; I4 a closed project is read-only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import { clientLinkedRecords, hasClientLinkedRecords } from "@/db/repository/client";
import { setProjectStatus, updateProject, type ProjectAccess } from "@/db/repository/project";
import { advanceProjectStep } from "@/db/repository/project-auto-step";
import { createProjectFromQuote } from "@/db/repository/work-item";
import { makeCatalogueItem, makeClient, makeQuote, makeWorkflowDefinition, type SeedQuoteLine } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const KEYS = ["prospect", "signed", "preparation", "in_progress", "acceptance", "closed"];
const STEPS = KEYS.map((key, order) => ({ key, label: { en: key, fr: key }, color: "gray", order, isInitial: order === 0, isFinal: order === KEYS.length - 1 }));
const TRANSITIONS = KEYS.slice(1).map((to, index) => ({ from: KEYS[index], to, allowedRoles: [], requireComment: false }));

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
  await makeWorkflowDefinition({ companyId: A.companyId, createdBy: A.admin.id, entity: "project", isActive: true, steps: STEPS, transitions: TRANSITIONS } as never);
});

async function quote(lines?: SeedQuoteLine[]) {
  sequence += 1;
  return makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "accepted", sequence, ...(lines ? { lines } : {}) });
}
async function create(quoteId: unknown, input: Record<string, unknown> = {}) {
  const result = await createProjectFromQuote({ companyId: A.companyId, scope: A.scope, access: admin, userId: A.admin.id, quoteId: String(quoteId), input, customFields: {} });
  if (!result.success) throw new Error(result.message);
  return result.data.project._id;
}
const row = async (id: unknown) => (await Project.findById(id).lean<{ status: string; workflowStep: string | null }>())!;

describe("B5: payment schedule", () => {
  it("30 / 40 / 30 on the quote becomes three planned schedule steps", async () => {
    const q = await quote();
    await Quote.updateOne(
      { _id: q._id },
      { $set: { paymentSchedule: [{ label: "À la commande", percent: 30 }, { label: "Mi-chantier", percent: 40 }, { label: "Réception", percent: 30 }], plannedStartDate: new Date("2027-01-04"), plannedEndDate: new Date("2027-03-04") } }
    );
    const id = await create(q._id);
    const schedule = await InvoiceSchedule.findOne({ projectId: id }).lean<{ entries: Array<{ type: string; mode: string; value: number; label: string; status: string }> }>();
    expect(schedule!.entries.map((e) => [e.type, e.mode, e.value, e.label, e.status])).toEqual([
      ["advance", "percent", 30, "À la commande", "planned"],
      ["advance", "percent", 40, "Mi-chantier", "planned"],
      ["advance", "percent", 30, "Réception", "planned"],
    ]);
  });
});

describe("B9: materials from the quote", () => {
  it("catalogue products become material requirements of the project", async () => {
    const product = await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: "Ciment", priceExcludingTax: 1000, type: "product" });
    const service = await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: "Pose", priceExcludingTax: 1000, type: "service" });
    const q = await quote([
      { kind: "item", number: "1", name: "Ciment", unit: "t", quantity: 30, unitPriceExcludingTax: 1000, vatRate: 17, productId: product._id },
      { kind: "item", number: "2", name: "Pose", unit: "h", quantity: 3, unitPriceExcludingTax: 1000, vatRate: 17, productId: service._id },
    ]);
    const id = await create(q._id, { includeMaterialsFromQuote: true });
    const requirements = await MaterialRequirement.find({ projectId: id }).lean<Array<{ requiredQty: number; status: string }>>();
    expect(requirements).toHaveLength(1);
    expect(requirements[0]).toMatchObject({ requiredQty: 30, status: "open" });
  });
});

describe("B7: a contact with documents", () => {
  it("lists what is linked to it", async () => {
    expect(hasClientLinkedRecords(await clientLinkedRecords(A.scope, String(client._id)))).toBe(false);
    const q = await quote();
    await create(q._id);
    const linked = await clientLinkedRecords(A.scope, String(client._id));
    expect(linked).toMatchObject({ quotes: 1, projects: 1 });
    expect(hasClientLinkedRecords(linked)).toBe(true);
  });
});

describe("B8: project steps", () => {
  it("starts in the step chosen in the dialog", async () => {
    const q = await quote();
    const id = await create(q._id, { workflowStep: "preparation" });
    expect(await row(id)).toMatchObject({ workflowStep: "preparation", status: "planned" });
  });

  it("refuses the final step or an unknown one as a starting step", async () => {
    for (const step of ["closed", "nope"]) {
      const q = await quote();
      const result = await createProjectFromQuote({ companyId: A.companyId, scope: A.scope, access: admin, userId: A.admin.id, quoteId: String(q._id), input: { workflowStep: step } as never, customFields: {} });
      expect(result).toMatchObject({ success: false, status: 400 });
    }
  });

  it("moves to « in progress » on the first progress and to « acceptance » on the signed reception, never back", async () => {
    const q = await quote();
    const id = await create(q._id);
    expect(await row(id)).toMatchObject({ workflowStep: "signed", status: "planned" });
    await advanceProjectStep({ companyId: A.companyId, projectId: id, target: "in_progress", userId: A.admin.id });
    expect(await row(id)).toMatchObject({ workflowStep: "in_progress", status: "in_progress" });
    await advanceProjectStep({ companyId: A.companyId, projectId: id, target: "acceptance", userId: A.admin.id });
    expect(await row(id)).toMatchObject({ workflowStep: "acceptance", status: "in_progress" });
    await advanceProjectStep({ companyId: A.companyId, projectId: id, target: "in_progress", userId: A.admin.id });
    expect(await row(id)).toMatchObject({ workflowStep: "acceptance" });
  });

  it("leaves a paused project alone", async () => {
    const q = await quote();
    const id = await create(q._id);
    await setProjectStatus({ companyId: A.companyId, scope: A.scope, access: admin, id: String(id), to: "on_hold" });
    await advanceProjectStep({ companyId: A.companyId, projectId: id, target: "in_progress", userId: A.admin.id });
    expect(await row(id)).toMatchObject({ status: "on_hold", workflowStep: "signed" });
  });
});

describe("I4: a cancelled project is read-only", () => {
  it("cannot be edited", async () => {
    const q = await quote();
    const id = await create(q._id);
    await setProjectStatus({ companyId: A.companyId, scope: A.scope, access: admin, id: String(id), to: "cancelled" });
    const result = await updateProject({ companyId: A.companyId, scope: A.scope, access: admin, id: String(id), input: { name: "Renamed" } });
    expect(result).toMatchObject({ success: false, status: 409 });
    expect((await Project.findById(id).lean<{ name: string }>())!.name).not.toBe("Renamed");
  });
});

