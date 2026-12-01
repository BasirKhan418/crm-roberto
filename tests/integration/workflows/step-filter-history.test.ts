/**
 * M02/F6 + T2: `workflowStep` list filter (lists + exports, D46) and GET /api/workflows/history (D47)
 * through the real route handlers, plus index usage of the filtered lists.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Client from "@/db/models/Client";
import Quote from "@/db/models/Quote";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { transitionRecord } from "@/db/repository/workflow";
import { scopedFilter } from "@/lib/tenant";
import { makeCatalogueItem, makeClient, makeQuote, makeWorkflowDefinition } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let quotes: Record<"none" | "approved" | "sent" | "unknown", { _id: mongoose.Types.ObjectId; quoteNumber: string }>;
let foreignQuote: { _id: mongoose.Types.ObjectId };

async function setStep(id: mongoose.Types.ObjectId, step: string | null) {
  await Quote.collection.updateOne({ _id: id }, { $set: { workflowStep: step } });
}

async function listQuoteNumbers(query: string) {
  const { GET } = await import("@/app/api/quotes/route");
  const response = await GET(request(`/api/quotes?limit=100&${query}`));
  const body = await response.json();
  return { status: response.status, body, numbers: ((body.data ?? []) as Array<{ quoteNumber: string }>).map((item) => item.quoteNumber).sort() };
}

async function history(query: string) {
  const { GET } = await import("@/app/api/workflows/history/route");
  const response = await GET(request(`/api/workflows/history?${query}`));
  return { status: response.status, body: await response.json() };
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
  await makeWorkflowDefinition({ companyId: A.companyId, createdBy: A.admin.id });
  await makeWorkflowDefinition({ companyId: B.companyId, createdBy: B.admin.id });
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Client A" });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Client B" });
  const made = await Promise.all(
    [1, 2, 3, 4].map((sequence) => makeQuote({ userId: A.admin.id, companyId: A.companyId, client: clientA, sequence }))
  );
  quotes = { none: made[0], approved: made[1], sent: made[2], unknown: made[3] } as typeof quotes;
  await setStep(quotes.none._id, null);
  await setStep(quotes.approved._id, "approved");
  await setStep(quotes.sent._id, "sent");
  await setStep(quotes.unknown._id, "from_an_old_workflow");
  foreignQuote = await makeQuote({ userId: B.admin.id, companyId: B.companyId, client: clientB, sequence: 1 });
  await setStep(foreignQuote._id, "approved");
  session.user = A.admin;
});

describe("workflowStep list filter", () => {
  it("returns the records in a non-initial step, own company only", async () => {
    const result = await listQuoteNumbers("workflowStep=approved");
    expect(result.status).toBe(200);
    expect(result.numbers).toEqual([quotes.approved.quoteNumber]);
  });

  it("the initial step also matches records without a step or with a step the workflow does not know (D24)", async () => {
    expect((await listQuoteNumbers("workflowStep=to_approve")).numbers).toEqual([quotes.none.quoteNumber, quotes.unknown.quoteNumber].sort());
  });

  it("combines with the other filters and keeps the pagination total right", async () => {
    const result = await listQuoteNumbers("workflowStep=sent&status=draft");
    expect(result.numbers).toEqual([quotes.sent.quoteNumber]);
    expect(result.body.pagination.total).toBe(1);
  });

  it.each([
    ["an unknown step", "workflowStep=archived"],
    ["an operator", `workflowStep=${encodeURIComponent('{"$ne":null}')}`],
    ["two values", "workflowStep=approved&workflowStep=sent"],
  ])("answers 400 on %s", async (_label, query) => {
    const result = await listQuoteNumbers(query);
    expect(result.status).toBe(400);
    expect(result.body.errors[0]).toMatchObject({ field: "workflowStep", message: "__i18n__:workflow.invalidStepFilter" });
  });

  it("answers 400 when the entity has no active workflow", async () => {
    await WorkflowDefinition.updateMany({ companyId: A.companyId }, { $set: { isActive: false } });
    expect((await listQuoteNumbers("workflowStep=approved")).status).toBe(400);
  });

  it("works on clients with a client workflow", async () => {
    await makeWorkflowDefinition({
      companyId: A.companyId,
      createdBy: A.admin.id,
      entity: "client",
      steps: [
        { key: "lead", label: { en: "Lead", fr: "Prospect" }, order: 0, isInitial: true },
        { key: "customer", label: { en: "Customer", fr: "Client" }, order: 1, isFinal: true },
      ],
      transitions: [{ from: "lead", to: "customer" }],
    });
    const customer = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Became customer" });
    await Client.collection.updateOne({ _id: customer._id }, { $set: { workflowStep: "customer" } });
    const { GET } = await import("@/app/api/clients/route");
    const body = await (await GET(request("/api/clients?limit=100&workflowStep=customer"))).json();
    expect((body.data as Array<{ fullName: string; workflowStep: string }>).map((client) => [client.fullName, client.workflowStep])).toEqual([
      ["Became customer", "customer"],
    ]);
  });

  it("the export applies the same filter", async () => {
    const { GET } = await import("@/app/api/quotes/export/route");
    const response = await GET(request("/api/quotes/export?format=csv&locale=en&workflowStep=approved"));
    expect(response.status).toBe(200);
    const csv = Buffer.from(await response.arrayBuffer()).toString("utf8");
    expect(csv).toContain(quotes.approved.quoteNumber);
    expect(csv).not.toContain(quotes.sent.quoteNumber);
    expect(csv).not.toContain(quotes.none.quoteNumber);
  });

  it("the catalogue (no workflows) ignores the parameter", async () => {
    await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: "Cement" });
    const { GET } = await import("@/app/api/catalogue/route");
    expect((await GET(request("/api/catalogue?workflowStep=approved"))).status).toBe(200);
  });

  it("a step-filtered list uses a company index (no COLLSCAN)", async () => {
    await expectIndexUsed(Quote, scopedFilter(A.scope, "user", { workflowStep: "approved" }), { createdAt: -1 });
    await expectIndexUsed(Quote, scopedFilter(A.scope, "user", { workflowStep: { $nin: ["approved", "sent"] } }), { createdAt: -1 });
  });
});

describe("GET /api/workflows/history", () => {
  it("returns the history with the names of the users who moved the record", async () => {
    const quoteId = String(quotes.none._id);
    const moved = await transitionRecord({
      companyId: A.companyId,
      entity: "quote",
      recordId: quoteId,
      to: "approved",
      userId: A.admin.id,
      role: "administrator",
      hasEditPermission: true,
      comment: "Checked prices",
    });
    expect(moved.success).toBe(true);
    const result = await history(`entity=quote&recordId=${quoteId}`);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ success: true, workflowStep: "approved" });
    expect(result.body.items).toEqual([
      { from: "to_approve", to: "approved", at: expect.any(String), comment: "Checked prices", by: { _id: A.admin.id, name: A.admin.name } },
    ]);
  });

  it("never reveals the name of a user from another company", async () => {
    await Quote.collection.updateOne(
      { _id: quotes.approved._id },
      { $set: { workflowHistory: [{ from: "to_approve", to: "approved", by: new mongoose.Types.ObjectId(B.admin.id), at: new Date(), comment: null }] } }
    );
    const result = await history(`entity=quote&recordId=${quotes.approved._id}`);
    expect(result.body.items[0].by).toBeNull();
    expect(JSON.stringify(result.body)).not.toContain(B.admin.name);
  });

  it("answers 404 for another company's record, an unknown record and project records", async () => {
    expect((await history(`entity=quote&recordId=${foreignQuote._id}`)).status).toBe(404);
    expect((await history(`entity=quote&recordId=${new mongoose.Types.ObjectId()}`)).status).toBe(404);
    expect((await history(`entity=project&recordId=${new mongoose.Types.ObjectId()}`)).status).toBe(404);
  });

  it("answers 400 on an invalid query", async () => {
    const result = await history("entity=quote&recordId=not-an-id");
    expect(result.status).toBe(400);
    expect(result.body.errors[0].field).toBe("recordId");
    expect((await history("entity=nope&recordId=x")).status).toBe(400);
  });

  it("needs view permission on the record's module (technician has no quotes:view) and a session", async () => {
    session.user = A.technician;
    expect((await history(`entity=quote&recordId=${quotes.none._id}`)).status).toBe(403);
    session.user = null;
    expect((await history(`entity=quote&recordId=${quotes.none._id}`)).status).toBe(401);
  });
});
