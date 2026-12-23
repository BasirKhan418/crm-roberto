/**
 * Client list 23 Dec 2026 §7, §8, §9 through the real route handlers:
 * the history names what happened (never « Chantier créé » for a client report), shows work orders, documents,
 * planned people, the reception report, payments and the dates of an amendment, once each and only to those who may
 * see them; the original BOQ has its category on the very first visit; a participant is linked to the contact that
 * already has the e-mail and is never invited twice.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import CompletionReport from "@/db/models/CompletionReport";
import Client from "@/db/models/Client";
import DocumentModel from "@/db/models/Document";
import DocumentCategory from "@/db/models/DocumentCategory";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import Task from "@/db/models/Task";
import { recordAuditLog } from "@/db/repository/audit";
import { makeClient, makeInvoice, makeTask } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser } from "../custom-fields/helpers";
import { oid, seedMediaWorld, type MediaWorld } from "../media/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as documentsRoute } from "@/app/api/documents/route";
import { GET as categoriesRoute } from "@/app/api/document-categories/route";
import { POST as inviteRoute } from "@/app/api/projects/[id]/external-participants/route";
import { GET as timelineRoute } from "@/app/api/projects/[id]/timeline/route";

type Item = { type: string; id: string; at: string; actor: { id: string | null; name: string | null }; summary: string; refs: Record<string, unknown> };
let W: MediaWorld;
const at = (day: number) => new Date(Date.UTC(2026, 10, day, 10));

async function history(limit = 100): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 60; guard += 1) {
    const response = await timelineRoute(request(`http://localhost/x?limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`), params(W.project));
    expect(response.status, await response.clone().text()).toBe(200);
    const body = await response.json();
    items.push(...body.items);
    cursor = body.nextCursor;
    if (!cursor) return items;
  }
  throw new Error("pagination did not end");
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await seedMediaWorld("History");
  session.user = W.A.admin;
});

async function seedEvents() {
  const companyId = W.A.companyId;
  const projectId = oid(W.project);
  const createdBy = oid(W.manager.id);
  const file = { version: 1, storageKey: "k", fileName: "dpgf.pdf", mimeType: "application/pdf", size: 1, uploadedBy: createdBy, uploadedAt: at(1) };
  const insert = async (model: mongoose.Model<unknown>, row: Record<string, unknown>) => {
    const _id = new mongoose.Types.ObjectId();
    // Straight to the collection: the timestamps are the ones of the scenario.
    await model.collection.insertOne({ _id, companyId, projectId, createdBy, deletedAt: null, ...row } as never);
    return String(_id);
  };
  const document = await insert(DocumentModel as never, { name: "DPGF original", category: "tender_original", versions: [file], currentVersion: 1, createdAt: at(1) });
  // The signed amendment, archived: already told by the amendment itself.
  await insert(DocumentModel as never, { name: "Avenant signé", category: "contract", immutable: true, versions: [file], currentVersion: 1, createdAt: at(9) });
  const assignment = await insert(ProjectAssignment as never, { userId: oid(W.technician.id), role: "worker", startDate: new Date("2026-11-10"), endDate: new Date("2026-11-12"), createdAt: at(2) });
  const task = await insert(Task as never, { title: "Poser l’isolant", status: "done", createdAt: at(3), completedAt: at(5), updatedAt: at(5), updatedBy: oid(W.technician.id), assigneeId: oid(W.technician.id) });
  const amendment = await insert(Amendment as never, { number: "AVN-1", title: "Plus de surface", status: "accepted", createdAt: at(6), sentAt: at(7), signing: { decision: "accepted", signedAt: at(8), signerName: "Claire Client" }, totals: { netExclTax: 120000 } });
  const report = await insert(CompletionReport as never, { clientId: oid(W.A.admin.id), version: 1, status: "signed", completionDate: at(10), createdAt: at(10), sentAt: null, signature: { signedAt: at(11), usedAt: at(11), signerName: "Claire Client" } });
  const client = await makeClient({ userId: W.A.admin.id, companyId });
  const invoice = await makeInvoice({ userId: W.A.admin.id, companyId, client, sequence: 1 });
  await Invoice.collection.updateOne({ _id: invoice._id }, { $set: { projectId } });
  const payment = await Payment.create({ companyId, userId: W.A.admin.id, invoiceId: invoice._id, stripePaymentId: "manual_1", amount: 50000, currency: "eur", type: "full", status: "succeeded", method: "bank", source: "manual", paidAt: at(12) });
  return { document, assignment, task, amendment, report, payment: String(payment._id) };
}

describe("§7 — project history", () => {
  it("names the record: a client report is not a created project, an unknown record is « Activité »", async () => {
    const expected: Array<[string, string | undefined, string]> = [
      ["created", undefined, "created"],
      ["created", "clientReport", "clientReport_created"],
      ["emailed", "clientReport", "clientReport_emailed"],
      ["created", "loadingSlip", "loadingSlip_created"],
      ["emailed", "retentionReleaseRequest", "retentionReleaseRequest_emailed"],
      ["created", "thread:64b0000000000000000000aa", "thread_created"],
      ["created", "externalParticipant:64b0000000000000000000aa", "externalParticipant_created"],
      ["revoked", "externalParticipant:64b0000000000000000000aa", "externalParticipant_revoked"],
      ["deleted", "message:64b0000000000000000000aa", "message_deleted"],
      ["updated", "planningRelease", "planningRelease_updated"],
      ["created", "somethingNew", "other"],
      ["updated", "name", "updated"],
    ];
    for (const [index, [action, fieldName]] of expected.entries()) {
      await recordAuditLog({ entityType: "project", entityId: W.project, companyId: String(W.A.companyId), action: action as never, fieldName, performedBy: W.manager.id, performedAt: new Date(Date.UTC(2026, 10, 1, 0, 60 - index)) });
    }
    const items = (await history()).filter((item) => item.type === "audit");
    expect(items.map((item) => item.summary)).toEqual(expected.map(([, , key]) => `__i18n__:projectMedia.timeline.audit.${key}`));
  });

  it("shows every important step once, at its own date, also page by page", async () => {
    const ids = await seedEvents();
    const items = await history();
    expect(items.map((item) => [item.type, item.refs.event, item.id])).toEqual([
      ["payment", "received", ids.payment],
      ["completion", "signed", ids.report],
      ["completion", "created", ids.report],
      ["amendment", "accepted", ids.amendment],
      ["amendment", "sent", ids.amendment],
      ["amendment", "created", ids.amendment],
      ["task", "done", ids.task],
      ["task", "created", ids.task],
      ["assignment", "created", ids.assignment],
      ["document", "added", ids.document],
    ]);
    expect(items[0].refs).toMatchObject({ amountInclTax: 50000 });
    expect(items[1].actor).toEqual({ id: null, name: "Claire Client" });
    expect(items[5].summary).toBe("__i18n__:amendments.timeline.draft");
    expect(items[6].actor).toEqual({ id: W.technician.id, name: W.technician.name });
    expect(items[8].refs).toMatchObject({ personName: W.technician.name });
    for (const limit of [1, 3, 4]) expect((await history(limit)).map((item) => `${item.type}${item.refs.event}`)).toEqual(items.map((item) => `${item.type}${item.refs.event}`));
  });

  it("two steps of one record at the same instant stay on one page", async () => {
    const task = await makeTask({ companyId: W.A.companyId, projectId: W.project, createdBy: W.manager.id, title: "Import" } as never);
    await Task.collection.updateOne({ _id: task._id }, { $set: { createdAt: at(3), completedAt: at(3), status: "done" } });
    expect((await history(1)).map((item) => item.refs.event).sort()).toEqual(["created", "done"]);
  });

  it("a technician sees no payment and no amount", async () => {
    await seedEvents();
    session.user = W.technician;
    const items = await history();
    expect(items.some((item) => item.type === "payment")).toBe(false);
    expect(items.some((item) => item.type === "task")).toBe(true);
    expect(JSON.stringify(items)).not.toMatch(/120000|50000/);
  });
});

describe("§8 — category of the original BOQ", () => {
  it("is known on the first visit, even when the documents answer before the categories", async () => {
    await seedEvents();
    expect(await DocumentCategory.countDocuments({ companyId: W.A.companyId })).toBe(0);
    const list = await (await documentsRoute(request(`http://localhost/api/documents?area=project&projectId=${W.project}`))).json();
    const boq = list.items.find((row: { name: string }) => row.name === "DPGF original");
    const categories = await (await categoriesRoute(request(`http://localhost/api/document-categories?scope=project&projectId=${W.project}`))).json();
    const category = categories.items.find((row: { _id: string }) => row._id === boq.categoryId);
    expect(category).toMatchObject({ systemKey: "tender_plans", documentCount: 1 });
  });
});

describe("§9 — external participants", () => {
  const invite = async (body: Record<string, unknown>) => {
    const response = await inviteRoute(request(`http://localhost/api/projects/${W.project}/external-participants`, "POST", body), params(W.project));
    return { status: response.status, body: await response.json() };
  };

  it("offers the three site roles and links the contact that already has the e-mail", async () => {
    const contact = await makeClient({ userId: W.A.admin.id, companyId: W.A.companyId });
    await Client.updateOne({ _id: contact._id }, { $set: { email: "moe@example.test" } });
    for (const [role, email] of [["owner", "moa@example.test"], ["project_manager", "MOE@example.test"], ["engineering_office", "bet@example.test"]]) {
      const created = await invite({ role, name: "Guest", email });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body.item.role).toBe(role);
      expect(created.body.item.clientId ?? null).toBe(role === "project_manager" ? String(contact._id) : null);
    }
    expect(await Client.countDocuments({ companyId: W.A.companyId, email: "moe@example.test" })).toBe(1);
  });

  it("does not invite the same person twice while the access is active", async () => {
    const first = await invite({ role: "owner", name: "Guest", email: "guest@example.test" });
    expect(first.status).toBe(201);
    const second = await invite({ role: "architect", name: "Guest", email: "Guest@example.test" });
    expect(second.status).toBe(409);
    expect(second.body.message).toContain("projectChat.errors.participantExists");
    await ExternalParticipant.updateOne({ _id: oid(first.body.item._id) }, { $set: { revokedAt: new Date() } });
    expect((await invite({ role: "architect", name: "Guest", email: "guest@example.test" })).status).toBe(201);
  });
});
