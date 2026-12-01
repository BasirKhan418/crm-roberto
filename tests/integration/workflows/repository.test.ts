/**
 * M02/B7: workflow repository and routes (single active workflow, step removal guard, transitions with
 * history + audit, optimistic concurrency, initial step on create, company isolation).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import Supplier from "@/db/models/Supplier";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import {
  activateWorkflow,
  createWorkflow,
  deactivateWorkflow,
  getActiveWorkflow,
  transitionRecord,
  updateWorkflow,
} from "@/db/repository/workflow";
import { makeClient, makeQuote, makeUser, makeWorkflowDefinition, QUOTE_APPROVAL_STEPS } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { createWorkflowSchema } from "@/validators/workflow.schema";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let secretary: SessionUser;

async function addUser(tenant: Tenant, role: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as "manager" });
  tenant.scope.companyUserIds.push(user._id as mongoose.Types.ObjectId);
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

const label = (text: string) => ({ en: text, fr: text });

function definitionBody(overrides: Record<string, unknown> = {}) {
  return createWorkflowSchema.parse({
    entity: "quote",
    name: label("Quote approval"),
    steps: QUOTE_APPROVAL_STEPS,
    transitions: [
      { from: "to_approve", to: "approved", allowedRoles: ["administrator", "manager"], requireComment: true },
      { from: "approved", to: "sent" },
    ],
    ...overrides,
  });
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await WorkflowDefinition.init();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  manager = await addUser(A, "manager");
  secretary = await addUser(A, "secretary");
  session.user = A.admin;
});

async function activeQuoteWorkflow(tenant: Tenant) {
  return makeWorkflowDefinition({ companyId: tenant.companyId, createdBy: tenant.admin.id });
}

async function quoteOf(tenant: Tenant, step: string | null = null) {
  const client = await makeClient({ userId: tenant.admin.id, companyId: tenant.companyId });
  const quote = await makeQuote({ userId: tenant.admin.id, companyId: tenant.companyId, client, sequence: Math.floor(Math.random() * 900) + 10 });
  if (step) await Quote.updateOne({ _id: quote._id }, { $set: { workflowStep: step } });
  return { client, quote };
}

describe("one active workflow per entity", () => {
  it("activating a workflow deactivates the previous one, with audit entries", async () => {
    const first = await createWorkflow({ companyId: A.companyId, userId: A.admin.id, payload: definitionBody({ isActive: true }) });
    const second = await createWorkflow({ companyId: A.companyId, userId: A.admin.id, payload: definitionBody({ name: label("V2") }) });
    expect(first.success && first.data.isActive).toBe(true);
    expect(second.success && second.data.isActive).toBe(false);
    if (!first.success || !second.success) throw new Error("create failed");

    const activated = await activateWorkflow({ companyId: A.companyId, id: String(second.data._id), userId: A.admin.id });
    expect(activated.success && activated.data.isActive).toBe(true);
    expect(await WorkflowDefinition.countDocuments({ companyId: A.companyId, entity: "quote", isActive: true })).toBe(1);
    expect(String((await getActiveWorkflow(A.companyId, "quote"))?._id)).toBe(String(second.data._id));

    const actions = await AuditLog.find({ companyId: A.companyId, entityType: "workflow" }).sort({ performedAt: 1 }).lean();
    expect(actions.map((row) => [String(row.entityId), row.action])).toEqual(
      expect.arrayContaining([
        [String(first.data._id), "activated"],
        [String(first.data._id), "deactivated"],
        [String(second.data._id), "activated"],
      ])
    );
  });

  it("creating an active workflow replaces the active one; another entity or company is untouched", async () => {
    const quoteA = await activeQuoteWorkflow(A);
    const quoteB = await activeQuoteWorkflow(B);
    const supplier = await createWorkflow({
      companyId: A.companyId,
      userId: A.admin.id,
      payload: definitionBody({ entity: "supplier", isActive: true }),
    });
    expect(supplier.success).toBe(true);
    const replacement = await createWorkflow({ companyId: A.companyId, userId: A.admin.id, payload: definitionBody({ isActive: true }) });
    expect(replacement.success).toBe(true);

    expect((await WorkflowDefinition.findOne({ _id: quoteA._id }).lean())?.isActive).toBe(false);
    expect((await WorkflowDefinition.findOne({ _id: quoteB._id }).lean())?.isActive).toBe(true);
    expect(await WorkflowDefinition.countDocuments({ companyId: A.companyId, isActive: true })).toBe(2);
  });

  it("concurrent activations leave exactly one active workflow", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const created = await createWorkflow({ companyId: A.companyId, userId: A.admin.id, payload: definitionBody({ name: label(`V${i}`) }) });
      if (created.success) ids.push(String(created.data._id));
    }
    const results = await Promise.all(ids.map((id) => activateWorkflow({ companyId: A.companyId, id, userId: A.admin.id })));
    expect(results.some((result) => result.success)).toBe(true);
    expect(results.every((result) => result.success || result.status === 409)).toBe(true);
    expect(await WorkflowDefinition.countDocuments({ companyId: A.companyId, entity: "quote", isActive: true })).toBe(1);
  });

  it("the database refuses a second active row for the same company + entity", async () => {
    await activeQuoteWorkflow(A);
    await expect(
      WorkflowDefinition.create({ ...definitionBody(), companyId: A.companyId, isActive: true, createdBy: A.admin.id })
    ).rejects.toMatchObject({ code: 11000 });
  });

  it("deactivate is idempotent and audited once", async () => {
    const def = await activeQuoteWorkflow(A);
    await deactivateWorkflow({ companyId: A.companyId, id: String(def._id), userId: A.admin.id });
    const again = await deactivateWorkflow({ companyId: A.companyId, id: String(def._id), userId: A.admin.id });
    expect(again.success && again.data.isActive).toBe(false);
    expect(await AuditLog.countDocuments({ companyId: A.companyId, entityType: "workflow", action: "deactivated" })).toBe(1);
    expect(await getActiveWorkflow(A.companyId, "quote")).toBeNull();
  });
});

describe("editing a workflow", () => {
  it("a step in use cannot be removed from the active workflow (409); unused steps can", async () => {
    const def = await activeQuoteWorkflow(A);
    await quoteOf(A, "approved");
    const withoutApproved = {
      steps: QUOTE_APPROVAL_STEPS.filter((step) => step.key !== "approved").map((step, order) => ({ ...step, order, color: "gray" as const, isInitial: Boolean(step.isInitial), isFinal: Boolean(step.isFinal) })),
      transitions: [{ from: "to_approve", to: "sent", allowedRoles: [], requireComment: false }],
    };
    const refused = await updateWorkflow({ companyId: A.companyId, id: String(def._id), userId: A.admin.id, payload: withoutApproved });
    expect(refused).toMatchObject({ success: false, status: 409, field: "steps" });

    await Quote.updateMany({ companyId: A.companyId }, { $set: { workflowStep: "sent" } });
    const allowed = await updateWorkflow({ companyId: A.companyId, id: String(def._id), userId: A.admin.id, payload: withoutApproved });
    expect(allowed.success && allowed.data.steps.map((step) => step.key)).toEqual(["to_approve", "sent"]);
  });

  it("another company's records in that step do not block the removal", async () => {
    const def = await activeQuoteWorkflow(A);
    await quoteOf(B, "approved");
    const result = await updateWorkflow({
      companyId: A.companyId,
      id: String(def._id),
      userId: A.admin.id,
      payload: {
        steps: [
          { key: "to_approve", label: label("To approve"), order: 0, color: "amber", isInitial: true, isFinal: false },
          { key: "sent", label: label("Sent"), order: 1, color: "green", isInitial: false, isFinal: true },
        ],
        transitions: [{ from: "to_approve", to: "sent", allowedRoles: [], requireComment: false }],
      },
    });
    expect(result.success).toBe(true);
  });

  it("relabel and add steps; the merged definition is re-validated (400 with the path)", async () => {
    const def = await activeQuoteWorkflow(A);
    const relabel = await updateWorkflow({ companyId: A.companyId, id: String(def._id), userId: A.admin.id, payload: { name: label("Approval v2") } });
    expect(relabel.success && relabel.data.name.en).toBe("Approval v2");

    const invalid = await updateWorkflow({
      companyId: A.companyId,
      id: String(def._id),
      userId: A.admin.id,
      payload: { transitions: [{ from: "sent", to: "approved", allowedRoles: [], requireComment: false }] },
    });
    expect(invalid).toMatchObject({ success: false, status: 400, field: "transitions.0" });
    expect(await AuditLog.countDocuments({ companyId: A.companyId, entityType: "workflow", action: "updated", fieldName: "name" })).toBe(1);
  });

  it("PATCH through the route ignores a mass-assigned entity / companyId", async () => {
    const def = await activeQuoteWorkflow(A);
    const { PATCH } = await import("@/app/api/workflows/[id]/route");
    const response = await PATCH(
      request(`/api/workflows/${def._id}`, "PATCH", { name: label("Renamed"), entity: "client", companyId: String(B.companyId) }),
      params(String(def._id))
    );
    expect(response.status).toBe(200);
    const stored = await WorkflowDefinition.findOne({ _id: def._id }).lean();
    expect(stored?.entity).toBe("quote");
    expect(String(stored?.companyId)).toBe(String(A.companyId));
  });
});

describe("transitions", () => {
  async function postTransition(user: SessionUser, body: Record<string, unknown>) {
    session.user = user;
    const { POST } = await import("@/app/api/workflows/transition/route");
    return POST(request("/api/workflows/transition", "POST", body));
  }

  it("moves a record, writes history and an audit entry; the quote status is untouched", async () => {
    await activeQuoteWorkflow(A);
    const { quote } = await quoteOf(A, "to_approve");
    const response = await postTransition(manager, { entity: "quote", recordId: String(quote._id), to: "approved", comment: " Looks good " });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.item.workflowStep).toBe("approved");
    expect(body.item.workflowHistory).toHaveLength(1);
    expect(body.item.workflowHistory[0]).toMatchObject({ from: "to_approve", to: "approved", by: manager.id, comment: "Looks good" });

    const stored = await Quote.findOne({ _id: quote._id }).lean();
    expect(stored?.workflowStep).toBe("approved");
    expect(stored?.status).toBe(quote.status);

    const audit = await AuditLog.findOne({ companyId: A.companyId, entityType: "quote", entityId: String(quote._id), action: "workflow.transition" }).lean();
    expect(audit).toMatchObject({ fieldName: "workflowStep", oldValue: "to_approve", newValue: "approved" });
    expect(String(audit?.performedBy)).toBe(manager.id);
  });

  it("a record without a step (created before activation) starts from the initial step", async () => {
    await activeQuoteWorkflow(A);
    const { quote } = await quoteOf(A, null);
    const response = await postTransition(A.admin, { entity: "quote", recordId: String(quote._id), to: "approved", comment: "ok" });
    expect(response.status).toBe(200);
    expect((await response.json()).item.workflowHistory[0].from).toBe("to_approve");
  });

  it("secretary has no quotes:edit → 403 Forbidden before the workflow rule", async () => {
    await activeQuoteWorkflow(A);
    const { quote } = await quoteOf(A, "to_approve");
    const response = await postTransition(secretary, { entity: "quote", recordId: String(quote._id), to: "approved", comment: "x" });
    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("Forbidden");
  });

  it("a role outside allowedRoles gets 403 workflow.roleNotAllowed (secretary on suppliers)", async () => {
    await makeWorkflowDefinition({
      companyId: A.companyId,
      createdBy: A.admin.id,
      entity: "supplier",
      steps: [
        { key: "to_check", label: label("To check"), order: 0, isInitial: true },
        { key: "validated", label: label("Validated"), order: 1, isFinal: true },
      ],
      transitions: [{ from: "to_check", to: "validated", allowedRoles: ["administrator", "manager"] }],
    });
    session.user = secretary;
    const { POST } = await import("@/app/api/suppliers/route");
    const created = await POST(request("/api/suppliers", "POST", { fullName: "Béton SA", email: "beton@example.test" }));
    expect(created.status).toBe(201);
    const supplierId = (await created.json()).data._id;

    const response = await postTransition(secretary, { entity: "supplier", recordId: supplierId, to: "validated" });
    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("__i18n__:workflow.roleNotAllowed");
    expect((await Supplier.findOne({ _id: supplierId }).lean())?.workflowStep).toBe("to_check");
  });

  it("comment required → 400 with field comment; invalid edge → 409; no active workflow → 409", async () => {
    await activeQuoteWorkflow(A);
    const { quote } = await quoteOf(A, "to_approve");
    const missing = await postTransition(manager, { entity: "quote", recordId: String(quote._id), to: "approved" });
    expect(missing.status).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.message).toBe("__i18n__:workflow.commentRequired");
    expect(missingBody.errors[0].field).toBe("comment");

    const skip = await postTransition(manager, { entity: "quote", recordId: String(quote._id), to: "sent" });
    expect(skip.status).toBe(409);
    expect((await skip.json()).message).toBe("__i18n__:workflow.invalidTransition");

    const { client } = await quoteOf(A);
    const none = await postTransition(A.admin, { entity: "client", recordId: String(client._id), to: "approved" });
    expect(none.status).toBe(409);
    expect((await none.json()).message).toBe("__i18n__:workflow.noActiveWorkflow");
  });

  it("another company's recordId → 404 and nothing changes", async () => {
    await activeQuoteWorkflow(A);
    await activeQuoteWorkflow(B);
    const { quote } = await quoteOf(A, "to_approve");
    const response = await postTransition(B.admin, { entity: "quote", recordId: String(quote._id), to: "approved", comment: "x" });
    expect(response.status).toBe(404);
    expect((await Quote.findOne({ _id: quote._id }).lean())?.workflowStep).toBe("to_approve");
  });

  it("400 on an invalid body; 404 for project records until M03", async () => {
    await activeQuoteWorkflow(A);
    expect((await postTransition(A.admin, { entity: "quote", recordId: { $gt: "" }, to: "approved" })).status).toBe(400);
    expect((await postTransition(A.admin, { entity: "planet", recordId: "64b0000000000000000000ff", to: "approved" })).status).toBe(400);
    expect((await postTransition(A.admin, { entity: "project", recordId: "64b0000000000000000000ff", to: "approved" })).status).toBe(404);
  });

  it("concurrent transitions: exactly one succeeds, the other gets 409", async () => {
    await activeQuoteWorkflow(A);
    const { quote } = await quoteOf(A, "approved");
    const attempt = () =>
      transitionRecord({
        companyId: A.companyId,
        entity: "quote",
        recordId: String(quote._id),
        to: "sent",
        userId: A.admin.id,
        role: "administrator",
        hasEditPermission: true,
      });
    const results = await Promise.all(Array.from({ length: 5 }, attempt));
    expect(results.filter((result) => result.success)).toHaveLength(1);
    const failures = results.filter((result) => !result.success);
    expect(failures.every((result) => !result.success && result.status === 409)).toBe(true);
    const stored = await Quote.findOne({ _id: quote._id }).lean();
    expect(stored?.workflowHistory).toHaveLength(1);
  });
});

describe("initial step on create", () => {
  it("clients, suppliers, quotes and invoices enter the initial step of their active workflow", async () => {
    await activeQuoteWorkflow(A);
    for (const entity of ["client", "supplier", "invoice"] as const) {
      await makeWorkflowDefinition({
        companyId: A.companyId,
        createdBy: A.admin.id,
        entity,
        steps: [
          { key: "new_one", label: label("New"), order: 0, isInitial: true },
          { key: "closed", label: label("Closed"), order: 1, isFinal: true },
        ],
        transitions: [{ from: "new_one", to: "closed" }],
      });
    }

    const clients = await import("@/app/api/clients/route");
    const clientResponse = await clients.POST(
      request("/api/clients", "POST", { clientType: "company", companyName: "Chantier SA", email: "c@example.test", workflowStep: "closed" })
    );
    expect(clientResponse.status).toBe(201);
    const client = (await clientResponse.json()).data;
    expect(client.workflowStep).toBe("new_one");
    expect(client.workflowHistory[0]).toMatchObject({ from: null, to: "new_one", by: A.admin.id });

    const suppliers = await import("@/app/api/suppliers/route");
    const supplier = (await (await suppliers.POST(request("/api/suppliers", "POST", { fullName: "Bois SARL" }))).json()).data;
    expect(supplier.workflowStep).toBe("new_one");

    const quotes = await import("@/app/api/quotes/route");
    const quoteResponse = await quotes.POST(
      request("/api/quotes", "POST", { clientId: client._id, lineItems: [{ name: "Pose", quantity: 1, unitPriceExcludingTax: 10000, vatRate: 17 }] })
    );
    expect(quoteResponse.status).toBe(201);
    expect((await quoteResponse.json()).data.workflowStep).toBe("to_approve");

    const invoices = await import("@/app/api/invoices/route");
    const invoiceResponse = await invoices.POST(
      request("/api/invoices", "POST", {
        clientId: client._id,
        subject: "Travaux",
        date: "2026-12-01",
        lineItems: [{ name: "Pose", quantity: 1, unitPriceExcludingTax: 10000, vatRate: 17 }],
      })
    );
    expect(invoiceResponse.status).toBe(201);
    const invoiceId = (await invoiceResponse.json()).data._id;
    expect((await Invoice.findOne({ _id: invoiceId }).lean())?.workflowStep).toBe("new_one");
  });

  it("no active workflow → no step (inactive workflows and other companies are ignored)", async () => {
    await makeWorkflowDefinition({ companyId: A.companyId, createdBy: A.admin.id, entity: "client", isActive: false, steps: QUOTE_APPROVAL_STEPS });
    await makeWorkflowDefinition({ companyId: B.companyId, createdBy: B.admin.id, entity: "client", steps: QUOTE_APPROVAL_STEPS });
    const clients = await import("@/app/api/clients/route");
    const response = await clients.POST(request("/api/clients", "POST", { clientType: "company", companyName: "Sans flux", email: "s@example.test" }));
    const created = (await response.json()).data;
    expect(created.workflowStep).toBeNull();
    expect(created.workflowHistory).toEqual([]);
    expect(await Client.countDocuments({ workflowStep: { $ne: null } })).toBe(0);
  });
});

describe("routes and isolation", () => {
  it("GET list: administrator sees own workflows; secretary may read quote workflows (quotes:view) but not all", async () => {
    await activeQuoteWorkflow(A);
    await activeQuoteWorkflow(B);
    const { GET } = await import("@/app/api/workflows/route");
    const all = await GET(request("/api/workflows"));
    expect(all.status).toBe(200);
    const items = (await all.json()).items;
    expect(items).toHaveLength(1);
    expect(String(items[0].companyId)).toBe(String(A.companyId));

    session.user = secretary;
    expect((await GET(request("/api/workflows?entity=quote&activeOnly=true"))).status).toBe(200);
    expect((await GET(request("/api/workflows"))).status).toBe(403);
    session.user = A.technician;
    expect((await GET(request("/api/workflows?entity=quote"))).status).toBe(403);
  });

  it("POST creates (201), manager cannot (403), invalid body 400 with path", async () => {
    const { POST } = await import("@/app/api/workflows/route");
    const created = await POST(request("/api/workflows", "POST", { ...definitionBody(), isActive: true, companyId: String(B.companyId) }));
    expect(created.status).toBe(201);
    expect(String((await created.json()).item.companyId)).toBe(String(A.companyId));

    const invalid = await POST(request("/api/workflows", "POST", { ...definitionBody(), steps: [] }));
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).errors.map((error: { field: string }) => error.field)).toContain("steps");

    session.user = manager;
    expect((await POST(request("/api/workflows", "POST", definitionBody()))).status).toBe(403);
  });

  it("another company's workflow id → 404 on GET, PATCH, activate and deactivate", async () => {
    const foreign = await activeQuoteWorkflow(B);
    const id = String(foreign._id);
    const item = await import("@/app/api/workflows/[id]/route");
    const activate = await import("@/app/api/workflows/[id]/activate/route");
    const deactivate = await import("@/app/api/workflows/[id]/deactivate/route");
    expect((await item.GET(request(`/api/workflows/${id}`), params(id))).status).toBe(404);
    expect((await item.PATCH(request(`/api/workflows/${id}`, "PATCH", { name: label("x") }), params(id))).status).toBe(404);
    expect((await activate.POST(request(`/api/workflows/${id}/activate`, "POST"), params(id))).status).toBe(404);
    expect((await deactivate.POST(request(`/api/workflows/${id}/deactivate`, "POST"), params(id))).status).toBe(404);
    expect((await item.GET(request("/api/workflows/not-an-id"), params("not-an-id"))).status).toBe(404);
    expect((await WorkflowDefinition.findOne({ _id: foreign._id }).lean())?.isActive).toBe(true);
  });
});
