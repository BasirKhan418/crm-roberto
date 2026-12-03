/**
 * M06/B6 (T2): threads through the real route handlers — create (internal never accepts external participants,
 * members of the company only, the creator joins a restricted thread), list (M06-D10 visibility per role, field staff
 * off the project → 404, archived hidden unless asked, pagination), PATCH (creator or manage, archive/unarchive,
 * participants of THIS project only), unread counts per caller (index-served aggregation) and POST read (no duplicate
 * read marks under concurrency), audit entries.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getThreadRoute, PATCH as patchThreadRoute } from "@/app/api/projects/[id]/threads/[threadId]/route";
import { POST as readRoute } from "@/app/api/projects/[id]/threads/[threadId]/read/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/projects/[id]/threads/route";
import AuditLog from "@/db/models/AuditLog";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import { unreadMatch } from "@/db/repository/project-thread";
import { makeAssignment, makeProjectMessage } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { ctxOf, json, participant, request, seedChatTenant, session, thread, type ChatTenant } from "./helpers";

vi.mock("@/utils/middlewares/useMe", async () => {
  const { session: current } = await import("./helpers");
  const getMe = async () => (current.user ? { success: true, message: "ok", user: current.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: ChatTenant;
let B: ChatTenant;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

const base = (tenant: ChatTenant, projectId = tenant.projectId) => `http://localhost/api/projects/${projectId}/threads`;
const list = (tenant: ChatTenant, query = "", projectId = tenant.projectId) => listRoute(request(`${base(tenant, projectId)}${query}`), ctxOf({ id: projectId }));
const create = (tenant: ChatTenant, body: unknown, projectId = tenant.projectId) => createRoute(request(base(tenant, projectId), "POST", body), ctxOf({ id: projectId }));
const patch = (tenant: ChatTenant, threadId: string, body: unknown) => patchThreadRoute(request(`${base(tenant)}/${threadId}`, "PATCH", body), ctxOf({ id: tenant.projectId, threadId }));
const read = (tenant: ChatTenant, threadId: string) => readRoute(request(`${base(tenant)}/${threadId}/read`, "POST"), ctxOf({ id: tenant.projectId, threadId }));

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-chat-threads-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  A = await seedChatTenant("Alpha");
  B = await seedChatTenant("Beta");
  session.user = A.users.manager;
});

describe("POST /api/projects/[id]/threads", () => {
  it("creates an internal thread open to the team (lastMessageAt = now), audited on the project", async () => {
    const response = await create(A, { title: "  Site team  ", visibility: "internal", companyId: String(B.companyId), createdBy: A.users.technician.id });
    expect(response.status).toBe(201);
    const item = (await json(response)).item!;
    expect(item).toMatchObject({ title: "Site team", visibility: "internal", members: [], externalParticipants: [], archivedAt: null, createdBy: A.users.manager.id, unreadCount: 0 });
    expect(item.lastMessageAt).not.toBeNull();
    const stored = await ProjectThread.findOne({ _id: item._id }).lean<{ companyId: unknown }>();
    expect(String(stored?.companyId)).toBe(String(A.companyId));
    expect(await AuditLog.countDocuments({ companyId: A.companyId, entityType: "project", entityId: A.projectId, action: "created", fieldName: `thread:${String(item._id)}` })).toBe(1);
  });

  it("refuses external participants on an internal thread (400 externalParticipantIds)", async () => {
    const guest = await participant(A);
    const response = await create(A, { title: "Team", visibility: "internal", externalParticipantIds: [guest.id] });
    expect(response.status).toBe(400);
    expect((await json(response)).fieldErrors).toHaveProperty("externalParticipantIds");
  });

  it("creates an external thread with participants of this project only", async () => {
    const guest = await participant(A);
    const ok = await create(A, { title: "Client", visibility: "external", externalParticipantIds: [guest.id] });
    expect(ok.status).toBe(201);
    expect((await json(ok)).item!.externalParticipants).toEqual([{ _id: guest.id, name: guest.row.name, role: "customer" }]);
    const otherProject = await participant(A, { projectId: A.otherProjectId });
    const betaGuest = await participant(B);
    for (const id of [otherProject.id, betaGuest.id, "64b0000000000000000000ff"]) {
      const refused = await create(A, { title: "Client", visibility: "external", externalParticipantIds: [id] });
      expect(refused.status).toBe(400);
      expect((await json(refused)).fieldErrors).toHaveProperty("externalParticipantIds");
    }
  });

  it("restricted members: same company, active, never the external accountant; the creator is added", async () => {
    const ok = await create(A, { title: "Pair", visibility: "internal", memberUserIds: [A.users.technician.id] });
    expect(ok.status).toBe(201);
    expect(((await json(ok)).item!.members as Array<{ _id: string }>).map((member) => member._id).sort()).toEqual([A.users.technician.id, A.users.manager.id].sort());
    for (const id of [B.users.technician.id, A.users.external_accountant.id]) {
      const refused = await create(A, { title: "Pair", visibility: "internal", memberUserIds: [id] });
      expect(refused.status).toBe(400);
      expect((await json(refused)).fieldErrors).toHaveProperty("memberUserIds");
    }
  });

  it("400 field paths: title, visibility, ids", async () => {
    const cases: Array<[unknown, string]> = [
      [{ visibility: "internal" }, "title"],
      [{ title: " ", visibility: "internal" }, "title"],
      [{ title: "x".repeat(161), visibility: "internal" }, "title"],
      [{ title: "x", visibility: "public" }, "visibility"],
      [{ title: "x", visibility: "internal", memberUserIds: ["nope"] }, "memberUserIds.0"],
      [{ title: "x", visibility: "internal", memberUserIds: [A.users.technician.id, A.users.technician.id] }, "memberUserIds"],
    ];
    for (const [body, field] of cases) {
      const response = await create(A, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await json(response)).fieldErrors, JSON.stringify(body)).toHaveProperty([field]);
    }
  });

  it("read_only (projectChat:view) gets 403; another company's project and field staff off the project get 404", async () => {
    session.user = A.users.read_only;
    expect((await create(A, { title: "x", visibility: "internal" })).status).toBe(403);
    session.user = A.users.manager;
    expect((await create(A, { title: "x", visibility: "internal" }, B.projectId)).status).toBe(404);
    session.user = A.users.technicianOff;
    expect((await create(A, { title: "x", visibility: "internal" })).status).toBe(404);
    expect((await list(A)).status).toBe(404);
  });

  it("an assigned technician (ProjectAssignment) reaches the project", async () => {
    await makeAssignment({ companyId: A.companyId, projectId: A.projectId, userId: A.users.technicianOff.id, createdBy: A.users.manager.id, startDate: "2026-12-01", endDate: "2099-12-31" });
    session.user = A.users.technicianOff;
    expect((await list(A)).status).toBe(200);
  });
});

describe("GET /api/projects/[id]/threads (visibility M06-D10)", () => {
  it("members see open threads and their restricted ones; managers see all; archived only on request", async () => {
    const open = await thread(A, "internal", { title: "Open" });
    const restricted = await thread(A, "internal", { title: "Restricted", memberUserIds: [A.users.manager.id] });
    const mine = await thread(A, "internal", { title: "Mine", memberUserIds: [A.users.technician.id] });
    const archived = await thread(A, "external", { title: "Archived" });
    await ProjectThread.updateOne({ _id: archived._id }, { $set: { archivedAt: new Date() } });
    await thread(A, "internal", { title: "Other project", projectId: A.otherProjectId });

    session.user = A.users.technician;
    const technician = await json(await list(A));
    expect(technician.items!.map((row) => row.title).sort()).toEqual(["Mine", "Open"]);
    session.user = A.users.manager;
    expect((await json(await list(A))).items!.map((row) => row.title).sort()).toEqual(["Mine", "Open", "Restricted"]);
    expect((await json(await list(A, "?includeArchived=1"))).items!.map((row) => row.title).sort()).toEqual(["Archived", "Mine", "Open", "Restricted"]);
    expect((await json(await list(A, "?visibility=internal&includeArchived=1"))).items!).toHaveLength(3);
    session.user = A.users.read_only;
    expect((await json(await list(A))).items!.map((row) => row.title).sort()).toEqual(["Open"]);
    expect([String(open._id), String(restricted._id), String(mine._id)]).toHaveLength(3);
  });

  it("a hidden restricted thread is 404 for a non-member (GET, PATCH, read)", async () => {
    const restricted = await thread(A, "internal", { memberUserIds: [A.users.manager.id] });
    session.user = A.users.technician;
    const id = String(restricted._id);
    expect((await getThreadRoute(request(`${base(A)}/${id}`), ctxOf({ id: A.projectId, threadId: id }))).status).toBe(404);
    expect((await patch(A, id, { title: "x" })).status).toBe(404);
    expect((await read(A, id)).status).toBe(404);
  });

  it("paginates newest activity first (limit cap 100, page past the end → [])", async () => {
    for (let index = 0; index < 5; index += 1) {
      const row = await thread(A, "internal", { title: `T${index}` });
      await ProjectThread.updateOne({ _id: row._id }, { $set: { lastMessageAt: new Date(Date.UTC(2026, 11, 1, index)) } });
    }
    const first = await json(await list(A, "?limit=2"));
    expect(first.items!.map((row) => row.title)).toEqual(["T4", "T3"]);
    expect(first.pagination).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3 });
    expect((await json(await list(A, "?limit=2&page=3"))).items!.map((row) => row.title)).toEqual(["T0"]);
    expect((await json(await list(A, "?limit=2&page=9"))).items).toEqual([]);
    const tooMany = await list(A, "?limit=101");
    expect(tooMany.status).toBe(400);
    expect((await json(tooMany)).fieldErrors).toHaveProperty("limit");
  });

  it("the list query is served by the { companyId, projectId, lastMessageAt, _id } index", async () => {
    const { indexes, stages } = await expectIndexUsed(
      ProjectThread,
      { companyId: A.companyId, projectId: new mongoose.Types.ObjectId(A.projectId), archivedAt: null, $or: [{ "memberUserIds.0": { $exists: false } }, { memberUserIds: new mongoose.Types.ObjectId(A.users.technician.id) }] },
      { lastMessageAt: -1, _id: -1 }
    );
    expect(indexes).toContain("companyId_1_projectId_1_lastMessageAt_-1__id_-1");
    expect(stages).not.toContain("SORT");
  });
});

describe("unread counts + POST read", () => {
  it("counts messages from others without the caller's read mark, per thread and per caller", async () => {
    const one = await thread(A, "internal", { title: "One" });
    const two = await thread(A, "internal", { title: "Two" });
    const post = (threadId: mongoose.Types.ObjectId, userId: string, body: string) =>
      makeProjectMessage({ companyId: A.companyId, projectId: A.projectId, threadId, body, author: { type: "user", userId, displayName: "x" } });
    await post(one._id, A.users.manager.id, "m1");
    await post(one._id, A.users.manager.id, "m2");
    await post(one._id, A.users.technician.id, "t1");
    await post(two._id, A.users.manager.id, "m3");
    const deleted = await post(two._id, A.users.manager.id, "gone");
    await ProjectMessage.updateOne({ _id: deleted._id }, { $set: { deletedAt: new Date() } });
    await makeProjectMessage({ companyId: A.companyId, projectId: A.projectId, threadId: two._id, body: "from outside", author: { type: "external", externalParticipantId: new mongoose.Types.ObjectId(), displayName: "Guest" } });

    const counts = async () => Object.fromEntries((await json(await list(A))).items!.map((row) => [row.title, row.unreadCount]));
    session.user = A.users.technician;
    expect(await counts()).toEqual({ One: 2, Two: 2 });
    session.user = A.users.manager;
    expect(await counts()).toEqual({ One: 1, Two: 1 });

    session.user = A.users.technician;
    const marked = await read(A, String(one._id));
    expect(marked.status).toBe(200);
    expect((await json(marked)).item).toEqual({ threadId: String(one._id), unreadCount: 0, marked: 3 });
    expect(await counts()).toEqual({ One: 0, Two: 2 });
    await post(one._id, A.users.manager.id, "after read");
    expect(await counts()).toEqual({ One: 1, Two: 2 });
    session.user = A.users.manager;
    expect(await counts()).toEqual({ One: 1, Two: 1 });
  });

  it("10 concurrent POST read add exactly one read mark per message for the caller", async () => {
    const one = await thread(A, "internal");
    for (let index = 0; index < 5; index += 1) {
      await makeProjectMessage({ companyId: A.companyId, projectId: A.projectId, threadId: one._id, body: `m${index}`, author: { type: "user", userId: A.users.manager.id, displayName: "M" } });
    }
    session.user = A.users.technician;
    const responses = await Promise.all(Array.from({ length: 10 }, () => read(A, String(one._id))));
    expect(responses.map((response) => response.status)).toEqual(Array(10).fill(200));
    const marks = await Promise.all(responses.map(async (response) => ((await json(response)).item as { marked: number }).marked));
    expect(marks.reduce((sum, value) => sum + value, 0)).toBe(5);
    const rows = await ProjectMessage.find({ threadId: one._id }).lean<Array<{ readBy: Array<{ userId: unknown }> }>>();
    for (const row of rows) expect(row.readBy.filter((mark) => String(mark.userId) === A.users.technician.id)).toHaveLength(1);
  });

  it("the unread aggregation's $match is index-served (companyId first)", async () => {
    const one = await thread(A, "internal");
    const match = unreadMatch({ companyId: A.companyId, threadIds: [one._id as mongoose.Types.ObjectId], userId: new mongoose.Types.ObjectId(A.users.technician.id) });
    expect(Object.keys(match)[0]).toBe("companyId");
    const { indexes } = await expectIndexUsed(ProjectMessage, match);
    expect(indexes.some((name) => name.startsWith("companyId_1_threadId_1_createdAt"))).toBe(true);
    const explained = (await ProjectMessage.aggregate([{ $match: match }, { $group: { _id: "$threadId", count: { $sum: 1 } } }]).explain("queryPlanner")) as unknown;
    expect(JSON.stringify(explained)).not.toContain("COLLSCAN");
  });
});

describe("PATCH /api/projects/[id]/threads/[threadId]", () => {
  it("the creator renames, restricts, archives and unarchives; each change is audited", async () => {
    session.user = A.users.standard_user;
    const created = (await json(await create(A, { title: "Mine", visibility: "internal" }))).item!;
    const id = String(created._id);
    const renamed = await patch(A, id, { title: "Renamed", memberUserIds: [A.users.standard_user.id, A.users.technician.id] });
    expect(renamed.status).toBe(200);
    expect((await json(renamed)).item).toMatchObject({ title: "Renamed", archivedAt: null });
    const archived = await json(await patch(A, id, { archived: true }));
    expect(archived.item!.archivedAt).not.toBeNull();
    expect((await json(await patch(A, id, { archived: false }))).item!.archivedAt).toBeNull();
    const actions = (await AuditLog.find({ companyId: A.companyId, fieldName: `thread:${id}` }).lean<Array<{ action: string }>>()).map((row) => row.action).sort();
    expect(actions).toEqual(["archived", "created", "restored", "updated"]);
  });

  it("someone else without manage gets 403; a manager may change any thread", async () => {
    const row = await thread(A, "internal");
    session.user = A.users.technician;
    expect((await patch(A, String(row._id), { title: "x" })).status).toBe(403);
    session.user = A.users.administrator;
    expect((await patch(A, String(row._id), { title: "Admin rename" })).status).toBe(200);
  });

  it("external participants only on external threads, only of this project", async () => {
    const internal = await thread(A, "internal");
    const external = await thread(A, "external");
    const guest = await participant(A);
    const other = await participant(A, { projectId: A.otherProjectId });
    const refused = await patch(A, String(internal._id), { externalParticipantIds: [guest.id] });
    expect(refused.status).toBe(400);
    expect((await json(refused)).fieldErrors).toHaveProperty("externalParticipantIds");
    const wrongProject = await patch(A, String(external._id), { externalParticipantIds: [other.id] });
    expect(wrongProject.status).toBe(400);
    const ok = await patch(A, String(external._id), { externalParticipantIds: [guest.id] });
    expect(ok.status).toBe(200);
    expect(((await json(ok)).item!.externalParticipants as unknown[]).length).toBe(1);
  });

  it("400 on an empty body; 404 for another company's thread id", async () => {
    const row = await thread(A, "internal");
    const empty = await patch(A, String(row._id), {});
    expect(empty.status).toBe(400);
    const betaThread = await thread(B, "internal");
    expect((await patch(A, String(betaThread._id), { title: "x" })).status).toBe(404);
  });
});
