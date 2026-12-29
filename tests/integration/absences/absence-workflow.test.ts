/**
 * M05/B2: absence requests through the real route handlers (session mocked): the status machine (table-driven),
 * overlap 409, own review 403, on-behalf rules, mass assignment, conflicts with assignments, notifications (managers,
 * requester in-app + email), attachment privacy, list scopes per role and company scoping.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import AbsenceRequest from "@/db/models/AbsenceRequest";
import ActivityLog from "@/db/models/Activity";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import { memoryPlanningCacheSize, planningCacheKey, writePlanningCache } from "@/lib/planning/cache";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeAbsence, makeAssignment, makeClient, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute, POST as createRoute } from "@/app/api/absences/route";
import { POST as approveRoute } from "@/app/api/absences/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/absences/[id]/reject/route";
import { POST as cancelRoute } from "@/app/api/absences/[id]/cancel/route";
import { GET as attachmentRoute } from "@/app/api/absences/[id]/attachment/route";
import { POST as presignRoute } from "@/app/api/absences/upload-presign/route";

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let standard: SessionUser;
let readOnly: SessionUser;

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const list = (query = "") => listRoute(new NextRequest(new URL(`/api/absences${query}`, "http://localhost")));

async function sessionFor(tenant: Tenant, role: string, locale: "en" | "fr" = "fr"): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as never });
  await (await import("@/db/models/User")).default.updateOne({ _id: user._id }, { $set: { locale } });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

async function create(body: Record<string, unknown>) {
  return createRoute(request("/api/absences", "POST", body));
}

const holiday = (over: Record<string, unknown> = {}) => ({ type: "holiday", startDate: "2026-12-14", endDate: "2026-12-18", reason: "Family", ...over });

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  A = await seedTenant("Alpha Absences");
  B = await seedTenant("Beta Absences");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  manager = await sessionFor(A, "manager", "en");
  standard = await sessionFor(A, "standard_user");
  readOnly = await sessionFor(A, "read_only");
  session.user = A.technician;
});

describe("create", () => {
  it("a technician requests a holiday: pending, audited, managers notified (not the requester)", async () => {
    const response = await create(holiday());
    expect(response.status).toBe(201);
    const { item, conflicts } = await response.json();
    expect(item).toMatchObject({ userId: A.technician.id, type: "holiday", startDate: "2026-12-14", endDate: "2026-12-18", status: "pending", workingDays: 5, reason: "Family", attachment: null, reviewedBy: null });
    expect(conflicts).toEqual([]);
    expect(await AuditLog.countDocuments({ entityType: "absence", entityId: item._id, action: "created" })).toBe(1);
    const notified = await Notification.find({ type: "absence_requested", link: "/team/absences" }).lean<Array<{ userId: unknown }>>();
    expect(notified.map((row) => String(row.userId)).sort()).toEqual([A.admin.id, manager.id].sort());
    expect(await ActivityLog.countDocuments({ action: "absence_requested", entityType: "absence", user: A.technician.id })).toBe(0);
  });

  it("ignores a status / reviewer / company sent by a technician (mass assignment): stays pending", async () => {
    const response = await create(holiday({ status: "approved", reviewedBy: A.admin.id, companyId: String(B.companyId), createdBy: A.admin.id }));
    expect(response.status).toBe(201);
    const stored = await AbsenceRequest.findOne({ userId: A.technician.id }).lean<{ status: string; reviewedBy: unknown; companyId: unknown; createdBy: unknown }>();
    expect(stored).toMatchObject({ status: "pending", reviewedBy: null });
    expect(String(stored!.companyId)).toBe(String(A.companyId));
    expect(String(stored!.createdBy)).toBe(A.technician.id);
  });

  it("refuses overlapping pending/approved requests of the same person (409 absence_overlap), not rejected/cancelled ones", async () => {
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "rejected", startDate: "2026-12-14", endDate: "2026-12-14" });
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "cancelled", startDate: "2026-12-15", endDate: "2026-12-15" });
    expect((await create(holiday())).status).toBe(201);
    const overlap = await create(holiday({ startDate: "2026-12-18", endDate: "2026-12-20", type: "training" }));
    expect(overlap.status).toBe(409);
    expect(await overlap.json()).toMatchObject({ code: "absence_overlap", message: "__i18n__:absences.errors.overlap" });
    // Another person on the same days is fine.
    session.user = standard;
    expect((await create(holiday())).status).toBe(201);
  });

  it("only a manager may request for someone else; a manager's sickness on behalf can be approved directly", async () => {
    expect((await create(holiday({ userId: standard.id }))).status).toBe(403);
    session.user = manager;
    const response = await create({ type: "sickness", startDate: "2026-12-03", endDate: "2026-12-04", userId: A.technician.id, status: "approved" });
    expect(response.status).toBe(201);
    const { item } = await response.json();
    expect(item).toMatchObject({ status: "approved", userId: A.technician.id, reviewedBy: { _id: manager.id } });
    expect(await AuditLog.countDocuments({ entityType: "absence", entityId: item._id, action: "approved" })).toBe(1);
    // A holiday on behalf stays pending even with status approved; the manager's own sickness too (no self-approval).
    expect((await (await create({ type: "holiday", startDate: "2026-12-21", endDate: "2026-12-22", userId: standard.id, status: "approved" })).json()).item.status).toBe("pending");
    expect((await (await create({ type: "sickness", startDate: "2026-12-21", endDate: "2026-12-22", status: "approved" })).json()).item.status).toBe("pending");
  });

  it("refuses a person of another company (400 userId) and an attachment key outside the company's absences area", async () => {
    session.user = manager;
    const foreign = await create(holiday({ userId: B.technician.id }));
    expect(foreign.status).toBe(400);
    expect((await foreign.json()).errors[0].field).toBe("userId");
    for (const storageKey of [
      `companies/${B.companyId}/absences/2026/12/x-note.pdf`,
      `companies/${A.companyId}/documents/2026/12/x-note.pdf`,
      `companies/${A.companyId}/absences/../../${B.companyId}/absences/x.pdf`,
    ]) {
      const response = await create(holiday({ attachment: { storageKey, fileName: "note.pdf", mimeType: "application/pdf" } }));
      expect(response.status).toBe(400);
      expect((await response.json()).errors[0].field).toBe("attachment.storageKey");
    }
    expect(await AbsenceRequest.countDocuments({})).toBe(0);
  });
});

describe("status machine through the routes", () => {
  const ACTIONS = { approve: approveRoute, reject: rejectRoute, cancel: cancelRoute } as const;
  const RESULT: Record<string, Record<keyof typeof ACTIONS, number>> = {
    pending: { approve: 200, reject: 200, cancel: 200 },
    approved: { approve: 409, reject: 409, cancel: 200 },
    rejected: { approve: 409, reject: 409, cancel: 409 },
    cancelled: { approve: 409, reject: 409, cancel: 409 },
  };
  const cases = Object.entries(RESULT).flatMap(([status, actions]) => Object.entries(actions).map(([action, code]) => ({ status, action: action as keyof typeof ACTIONS, code })));

  it.each(cases)("$status + $action (manager) → $code", async ({ status, action, code }) => {
    const row = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: status as never, startDate: "2026-12-14", endDate: "2026-12-15" });
    session.user = manager;
    const response = await ACTIONS[action](request(`/api/absences/${row._id}/${action}`, "POST", { note: "ok" }), idParams(String(row._id)));
    expect(response.status).toBe(code);
    const stored = await AbsenceRequest.findOne({ _id: row._id }).lean<{ status: string }>();
    const expected = code === 200 ? { approve: "approved", reject: "rejected", cancel: "cancelled" }[action] : status;
    expect(stored!.status).toBe(expected);
    if (code === 200) expect(await AuditLog.countDocuments({ entityType: "absence", entityId: String(row._id), action: expected })).toBe(1);
  });

  it("a manager cannot review their own request (403)", async () => {
    const row = await makeAbsence({ companyId: A.companyId, userId: manager.id, startDate: "2026-12-14", endDate: "2026-12-15" });
    session.user = manager;
    expect((await approveRoute(request(`/api/absences/${row._id}/approve`, "POST", {}), idParams(String(row._id)))).status).toBe(403);
    expect((await rejectRoute(request(`/api/absences/${row._id}/reject`, "POST", {}), idParams(String(row._id)))).status).toBe(403);
  });

  it("a technician cannot approve (403, role matrix) and cancels only their own pending request", async () => {
    const own = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, startDate: "2026-12-14", endDate: "2026-12-15" });
    const approvedOwn = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "approved", startDate: "2026-12-20", endDate: "2026-12-20" });
    const colleague = await makeAbsence({ companyId: A.companyId, userId: standard.id, startDate: "2026-12-14", endDate: "2026-12-15" });
    expect((await approveRoute(request(`/api/absences/${own._id}/approve`, "POST", {}), idParams(String(own._id)))).status).toBe(403);
    expect((await cancelRoute(request(`/api/absences/${colleague._id}/cancel`, "POST", {}), idParams(String(colleague._id)))).status).toBe(404);
    expect((await cancelRoute(request(`/api/absences/${approvedOwn._id}/cancel`, "POST", {}), idParams(String(approvedOwn._id)))).status).toBe(403);
    expect((await cancelRoute(request(`/api/absences/${own._id}/cancel`, "POST", {}), idParams(String(own._id)))).status).toBe(200);
  });

  it("a manager needs a note to cancel an approved absence", async () => {
    const row = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "approved", startDate: "2026-12-14", endDate: "2026-12-15" });
    session.user = manager;
    const missing = await cancelRoute(request(`/api/absences/${row._id}/cancel`, "POST", {}), idParams(String(row._id)));
    expect(missing.status).toBe(400);
    expect((await missing.json()).errors[0].field).toBe("note");
    const ok = await cancelRoute(request(`/api/absences/${row._id}/cancel`, "POST", { note: "Site moved" }), idParams(String(row._id)));
    expect(ok.status).toBe(200);
    expect((await ok.json()).item).toMatchObject({ status: "cancelled", reviewNote: "Site moved" });
  });

  it("approval notifies the requester in-app and by email in their language", async () => {
    const row = await makeAbsence({ companyId: A.companyId, userId: manager.id, startDate: "2026-12-14", endDate: "2026-12-15" });
    session.user = A.admin;
    expect((await approveRoute(request(`/api/absences/${row._id}/approve`, "POST", { note: "Enjoy" }), idParams(String(row._id)))).status).toBe(200);
    const notification = await Notification.findOne({ userId: manager.id, type: "absence_reviewed" }).lean<{ title: string; link: string; entityType: string }>();
    expect(notification).toMatchObject({ title: "Absence request Approved", link: "/team/absences", entityType: "absence" });
    const mail = getOutbox().find((message) => message.to.includes(manager.email));
    expect(mail?.subject).toBe("Absence request Approved: Holiday");
    expect(mail?.html).toContain("Enjoy");
  });

  it("approval reports the overlapping assignments and notifies the managers (absence_conflict)", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-A-7", name: "Tower", status: "in_progress" });
    const assignment = await makeAssignment({ companyId: A.companyId, projectId: project._id, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-10", endDate: "2026-12-15" });
    await makeAssignment({ companyId: A.companyId, projectId: project._id, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-01", endDate: "2026-12-02" });
    const row = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, startDate: "2026-12-14", endDate: "2026-12-18" });
    session.user = manager;
    const response = await approveRoute(request(`/api/absences/${row._id}/approve`, "POST", {}), idParams(String(row._id)));
    const { conflicts } = await response.json();
    expect(conflicts).toEqual([{ assignmentId: String(assignment._id), projectId: String(project._id), projectNumber: "PRJ-A-7", projectName: "Tower", date: "2026-12-14", from: "2026-12-14", to: "2026-12-15" }]);
    const told = await Notification.find({ type: "absence_conflict" }).lean<Array<{ userId: unknown }>>();
    expect(told.map((row) => String(row.userId))).toEqual([A.admin.id]);
  });

  it("every transition invalidates the planning cache", async () => {
    const key = planningCacheKey(String(A.companyId), { probe: 1 });
    await writePlanningCache(key, { x: 1 });
    expect(memoryPlanningCacheSize(String(A.companyId))).toBe(1);
    expect((await create(holiday())).status).toBe(201);
    expect(memoryPlanningCacheSize(String(A.companyId))).toBe(0);
  });
});

describe("lists", () => {
  beforeEach(async () => {
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "approved", startDate: "2026-11-02", endDate: "2026-11-03" });
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "pending", startDate: "2026-10-01", endDate: "2026-10-01" });
    await makeAbsence({ companyId: A.companyId, userId: standard.id, status: "pending", startDate: "2026-12-20", endDate: "2026-12-21" });
    await makeAbsence({ companyId: B.companyId, userId: B.technician.id, status: "pending", startDate: "2026-12-20", endDate: "2026-12-21" });
  });

  it("mine = the caller's own requests, pending first", async () => {
    const payload = await (await list()).json();
    expect(payload.items.map((row: { status: string; startDate: string }) => [row.status, row.startDate])).toEqual([
      ["pending", "2026-10-01"],
      ["approved", "2026-11-02"],
    ]);
    expect(payload.pagination).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
  });

  it("team: 403 for a technician / standard user, allowed for managers and read_only; company-scoped; filters", async () => {
    expect((await list("?scope=team")).status).toBe(403);
    session.user = standard;
    expect((await list("?scope=team")).status).toBe(403);
    for (const user of [manager, readOnly]) {
      session.user = user;
      const payload = await (await list("?scope=team")).json();
      expect(payload.items).toHaveLength(3);
      expect(payload.items[0].status).toBe("pending");
      expect(JSON.stringify(payload)).not.toContain(String(B.companyId));
    }
    session.user = manager;
    expect((await (await list(`?scope=team&userId=${standard.id}`)).json()).items).toHaveLength(1);
    expect((await (await list("?scope=team&status=approved")).json()).items).toHaveLength(1);
    expect((await (await list("?scope=team&from=2026-11-01&to=2026-11-30")).json()).items).toHaveLength(1);
    expect((await list("?scope=everyone")).status).toBe(400);
    expect((await list("?scope=team&limit=101")).status).toBe(400);
  });

  it("never exposes the attachment's storage key", async () => {
    await makeAbsence({ companyId: A.companyId, userId: A.technician.id, type: "sickness", startDate: "2026-09-01", endDate: "2026-09-01", attachment: { storageKey: `companies/${A.companyId}/absences/2026/09/k-note.pdf`, fileName: "note.pdf", mimeType: "application/pdf" } });
    const text = JSON.stringify(await (await list()).json());
    expect(text).toContain("note.pdf");
    expect(text).not.toContain("storageKey");
    expect(text).not.toContain("k-note.pdf");
  });
});

describe("attachment privacy", () => {
  it("owner and managers get a presigned redirect; a colleague, another company and no-attachment get 404", async () => {
    // The file has to be there: a missing one answers 404 (29 Dec 2026).
    const storageDir = await mkdtemp(path.join(os.tmpdir(), "absences-test-"));
    vi.stubEnv("LOCAL_STORAGE_DIR", storageDir);
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await rm(storageDir, { recursive: true, force: true });
    });
    await getStorageDriver().putObject({ key: `companies/${A.companyId}/absences/2026/09/k-note.pdf`, body: Buffer.from("%PDF-1.4 note") });
    const row = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, type: "sickness", status: "approved", startDate: "2026-09-01", endDate: "2026-09-01", attachment: { storageKey: `companies/${A.companyId}/absences/2026/09/k-note.pdf`, fileName: "note.pdf", mimeType: "application/pdf" } });
    const bare = await makeAbsence({ companyId: A.companyId, userId: A.technician.id, startDate: "2026-09-10", endDate: "2026-09-10" });
    const get = (id: string) => attachmentRoute(request(`/api/absences/${id}/attachment`), idParams(id));
    for (const user of [A.technician, manager, A.admin]) {
      session.user = user;
      expect((await get(String(row._id))).status).toBe(302);
    }
    for (const user of [standard, readOnly]) {
      session.user = user;
      expect((await get(String(row._id))).status).toBe(404);
    }
    session.user = A.technician;
    expect((await get(String(bare._id))).status).toBe(404);
    session.user = B.admin;
    expect((await get(String(row._id))).status).toBe(404);
  });

  it("presign returns a key under the caller's company absences area; refuses other types and > 10 MB", async () => {
    const ok = await presignRoute(request("/api/absences/upload-presign", "POST", { fileName: "note.pdf", mimeType: "application/pdf", sizeBytes: 10 * 1024 * 1024, companyId: String(B.companyId) }));
    expect(ok.status).toBe(200);
    const { item } = await ok.json();
    expect(item.storageKey.startsWith(`companies/${A.companyId}/absences/`)).toBe(true);
    expect(item.expiresIn).toBeLessThanOrEqual(300);
    expect((await presignRoute(request("/api/absences/upload-presign", "POST", { fileName: "a.exe", mimeType: "application/x-msdownload", sizeBytes: 10 }))).status).toBe(400);
    expect((await presignRoute(request("/api/absences/upload-presign", "POST", { fileName: "a.pdf", mimeType: "application/pdf", sizeBytes: 10 * 1024 * 1024 + 1 }))).status).toBe(400);
    session.user = readOnly;
    expect((await presignRoute(request("/api/absences/upload-presign", "POST", { fileName: "a.pdf", mimeType: "application/pdf", sizeBytes: 10 }))).status).toBe(403);
  });
});

describe("company scoping", () => {
  it("another company's request: 404 on approve / reject / cancel", async () => {
    const foreign = await makeAbsence({ companyId: B.companyId, userId: B.technician.id, startDate: "2026-12-14", endDate: "2026-12-15" });
    session.user = A.admin;
    for (const route of [approveRoute, rejectRoute, cancelRoute]) {
      expect((await route(request(`/api/absences/${foreign._id}/x`, "POST", { note: "x" }), idParams(String(foreign._id)))).status).toBe(404);
    }
    expect((await AbsenceRequest.findOne({ _id: foreign._id }).lean<{ status: string }>())!.status).toBe("pending");
  });

  it("open without the Construction module (Universal Planning: every sector); Business Center off → 403 Feature disabled", async () => {
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": false } });
    expect((await list()).status).toBe(200);
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.businessCenter": false } });
    const response = await list();
    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("Feature disabled");
  });
});
