/**
 * M03/B4: project decision log through the route handlers: create (projects:edit, references checked), list
 * newest first, 24 h edit window for the author (fake timers), administrator soft delete at any time (audited),
 * project visibility (404), another company (404).
 */
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import DecisionLog from "@/db/models/DecisionLog";
import { GET as listRoute, POST as createRoute } from "@/app/api/projects/[id]/decisions/route";
import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/projects/[id]/decisions/[decisionId]/route";
import { createI18nKey } from "@/lib/i18n/messages";
import { makeClient, makeDocument, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let standard: SessionUser;
const ctx: Record<string, string> = {};

const decisionParams = (id: string, decisionId: string) => ({ params: Promise.resolve({ id, decisionId }) });
const HOUR = 60 * 60 * 1000;

async function addUser(tenant: Tenant, role: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as "manager" });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function create(projectId: string, body: Record<string, unknown>) {
  return createRoute(request(`http://localhost/api/projects/${projectId}/decisions`, "POST", body), params(projectId));
}

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { item?: Record<string, unknown>; items?: Array<Record<string, unknown>> };
}

beforeAll(startMongo);
afterAll(stopMongo);
afterEach(() => vi.useRealTimers());

beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Decisions");
  B = await seedTenant("Beta Decisions");
  manager = await addUser(A, "manager");
  standard = await addUser(A, "standard_user");
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Decision Client" });
  const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-DL-1", teamUserIds: [standard.id] });
  const other = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-DL-2" });
  const document = await makeDocument({ companyId: A.companyId, createdBy: A.admin.id, projectId: project._id, name: "Plan" });
  const otherDocument = await makeDocument({ companyId: A.companyId, createdBy: A.admin.id, projectId: other._id, name: "Other plan" });
  Object.assign(ctx, { project: String(project._id), other: String(other._id), document: String(document._id), otherDocument: String(otherDocument._id) });
  session.user = manager;
});

describe("create + list", () => {
  it("creates a decision (decidedBy defaults to the author, audited) and lists newest decision first", async () => {
    const first = await create(ctx.project, { title: "Use oak", decision: "Oak floors in all rooms.", decidedAt: "2026-11-20T10:00:00.000Z", relatedDocumentIds: [ctx.document], participants: ["Client"] });
    expect(first.status).toBe(201);
    const item = (await json(first)).item!;
    expect(item).toMatchObject({ title: "Use oak", decidedBy: manager.id, createdByName: manager.name, editable: true, deletable: true });
    expect(item.relatedDocuments).toEqual([{ _id: ctx.document, name: "Plan" }]);
    await create(ctx.project, { title: "Paint white", decision: "White walls.", decidedAt: "2026-11-25T10:00:00.000Z" });
    expect(await AuditLog.countDocuments({ entityType: "decision", action: "created", companyId: A.companyId })).toBe(2);

    const list = await json(await listRoute(request(`http://localhost/api/projects/${ctx.project}/decisions`), params(ctx.project)));
    expect(list.items!.map((row) => row.title)).toEqual(["Paint white", "Use oak"]);
    expect(list.pagination).toMatchObject({ page: 1, limit: 20, total: 2, totalPages: 1 });
  });

  it("rejects a document of another project, a user of another company and an empty decision", async () => {
    const otherDoc = await create(ctx.project, { title: "x", decision: "y", relatedDocumentIds: [ctx.otherDocument] });
    expect(otherDoc.status).toBe(400);
    expect((await json(otherDoc)).fieldErrors).toHaveProperty("relatedDocumentIds");
    const foreignUser = await create(ctx.project, { title: "x", decision: "y", decidedBy: B.admin.id });
    expect((await json(foreignUser)).fieldErrors).toHaveProperty("decidedBy");
    const empty = await create(ctx.project, { title: "x", decision: "  " });
    expect((await json(empty)).fieldErrors).toHaveProperty("decision");
    expect(await DecisionLog.countDocuments({})).toBe(0);
  });

  it("projects:view users read but cannot write (technician 403); invisible project and another company → 404", async () => {
    session.user = A.technician;
    expect((await listRoute(request("x"), params(ctx.project))).status).toBe(404); // not on the team
    expect((await create(ctx.project, { title: "t", decision: "d" })).status).toBe(403);
    session.user = standard;
    expect((await listRoute(request("x"), params(ctx.project))).status).toBe(200);
    expect((await listRoute(request("x"), params(ctx.other))).status).toBe(404);
    session.user = B.admin;
    expect((await listRoute(request("x"), params(ctx.project))).status).toBe(404);
    expect((await create(ctx.project, { title: "t", decision: "d" })).status).toBe(404);
  });
});

describe("24 h edit window", () => {
  it("the author edits within 24 h (audited diff); after 24 h it is read-only for the author", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z"));
    const id = String((await json(await create(ctx.project, { title: "Draft", decision: "First text" }))).item!._id);

    vi.setSystemTime(new Date("2026-12-02T08:59:00.000Z")); // 23 h 59 min later
    const edited = await patchRoute(request("x", "PATCH", { decision: "Second text" }), decisionParams(ctx.project, id));
    expect(edited.status).toBe(200);
    expect((await json(edited)).item).toMatchObject({ decision: "Second text", editable: true });
    expect(await AuditLog.countDocuments({ entityType: "decision", entityId: id, action: "updated", fieldName: "decision" })).toBe(1);

    vi.setSystemTime(new Date("2026-12-02T09:00:01.000Z")); // 24 h + 1 s
    const late = await patchRoute(request("x", "PATCH", { decision: "Too late" }), decisionParams(ctx.project, id));
    expect(late.status).toBe(403);
    expect((await json(late)).message).toBe(createI18nKey("projects.decisions.editWindowClosed"));
    const list = await json(await listRoute(request("x"), params(ctx.project)));
    expect(list.items![0]).toMatchObject({ decision: "Second text", editable: false, deletable: false });
    expect((await deleteRoute(request("x", "DELETE"), decisionParams(ctx.project, id))).status).toBe(403);
  });

  it("someone else cannot edit or delete within the window; the administrator can soft-delete after it (audited)", async () => {
    const id = String((await json(await create(ctx.project, { title: "Mine", decision: "Manager decision" }))).item!._id);
    session.user = standard;
    const notAuthor = await patchRoute(request("x", "PATCH", { title: "Hijack" }), decisionParams(ctx.project, id));
    expect(notAuthor.status).toBe(403);
    expect((await json(notAuthor)).message).toBe(createI18nKey("projects.decisions.notAuthor"));
    expect((await deleteRoute(request("x", "DELETE"), decisionParams(ctx.project, id))).status).toBe(403);

    await DecisionLog.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - 48 * HOUR) } });
    session.user = A.admin;
    expect((await deleteRoute(request("x", "DELETE"), decisionParams(ctx.project, id))).status).toBe(200);
    expect(await AuditLog.countDocuments({ entityType: "decision", entityId: id, action: "deleted", performedBy: A.admin.id })).toBe(1);
    expect((await json(await listRoute(request("x"), params(ctx.project)))).items).toEqual([]);
    expect((await patchRoute(request("x", "PATCH", { title: "gone" }), decisionParams(ctx.project, id))).status).toBe(404);
  });

  it("a decision id of another project or company → 404", async () => {
    const id = String((await json(await create(ctx.project, { title: "Scoped", decision: "x" }))).item!._id);
    expect((await patchRoute(request("x", "PATCH", { title: "y" }), decisionParams(ctx.other, id))).status).toBe(404);
    session.user = B.admin;
    expect((await deleteRoute(request("x", "DELETE"), decisionParams(ctx.project, id))).status).toBe(404);
  });
});
