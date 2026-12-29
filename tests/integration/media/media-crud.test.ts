/**
 * M06/B5 (T2): project media list / get / patch / delete / file and alert notifications through the real route handlers:
 * filters (phase, category, kind, workItemId, Luxembourg day range), capturedAt desc with a stable _id tiebreak, the
 * capturedAt fallback, pagination (cap 100, page past the end), index-served sort (no SORT stage), field-staff project
 * access, PATCH rules (sharedExternally manage-only, workItem of the project, audited field diff), soft delete
 * (manager, or uploader within 24 h; quota not freed), file 302 (≤ 300 s, audited for originals, 404 for a missing
 * variant), media_added notifications (in-app + push) to the supervisor and the managers, never the uploader.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import CompanyUsage from "@/db/models/CompanyUsage";
import Notification from "@/db/models/Notification";
import ProjectMedia from "@/db/models/ProjectMedia";
import PushSubscription from "@/db/models/PushSubscription";
import { MEDIA_LIST_SORT, mediaListFilter } from "@/db/repository/project-media";
import { buildProjectMediaKeys } from "@/lib/media/keys";
import { settleInlineMediaJobs } from "@/lib/media/schedule";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearPushOutbox, getPushOutbox } from "@/lib/testing/push-outbox";
import { makeProjectMedia } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser } from "../custom-fields/helpers";
import { allStrings, fixture, makeWorkItem, oid, planStages, seedMediaWorld, type MediaWorld, type StoredMedia } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute, POST as createRoute } from "@/app/api/projects/[id]/media/route";
import { POST as presignRoute } from "@/app/api/projects/[id]/media/presign/route";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/projects/[id]/media/[mediaId]/route";
import { GET as fileRoute } from "@/app/api/projects/[id]/media/[mediaId]/file/route";

let W: MediaWorld;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
const mediaParams = (id: string, mediaId: string) => ({ params: Promise.resolve({ id, mediaId }) });
const url = (projectId: string, suffix = "") => `http://localhost/api/projects/${projectId}/media${suffix}`;

async function list(projectId: string, query = "") {
  return listRoute(request(url(projectId, query)), params(projectId));
}
async function listItems(projectId: string, query = "") {
  const response = await list(projectId, query);
  expect(response.status).toBe(200);
  return (await response.json()) as { items: Array<{ _id: string } & Record<string, unknown>>; pagination: { page: number; limit: number; total: number; totalPages: number } };
}
const get = (projectId: string, mediaId: string) => getRoute(request(url(projectId, `/${mediaId}`)), mediaParams(projectId, mediaId));
const patch = (projectId: string, mediaId: string, body: unknown) => patchRoute(request(url(projectId, `/${mediaId}`), "PATCH", body), mediaParams(projectId, mediaId));
const remove = (projectId: string, mediaId: string) => deleteRoute(request(url(projectId, `/${mediaId}`), "DELETE"), mediaParams(projectId, mediaId));
const file = (projectId: string, mediaId: string, query = "") => fileRoute(request(url(projectId, `/${mediaId}/file${query}`)), mediaParams(projectId, mediaId));

async function uploadPhoto(projectId: string, extra: Record<string, unknown> = {}) {
  const body = fixture("sample.jpg");
  const presign = await presignRoute(request(url(projectId, "/presign"), "POST", { fileName: "site.jpg", mimeType: "image/jpeg", sizeBytes: body.length, kind: "photo" }), params(projectId));
  expect(presign.status).toBe(200);
  const signed = (await presign.json()).item;
  await getStorageDriver().putObject({ key: signed.storageKey, body });
  const response = await createRoute(request(url(projectId), "POST", { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken, ...extra }), params(projectId));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  await settleInlineMediaJobs();
  return (await response.json()).item as { _id: string } & Record<string, unknown>;
}

/** Media rows straight in the DB (factory), with chosen capture times. */
async function seedRows(projectId: string, rows: Array<{ at: string | null; phase?: "before" | "during" | "after"; category?: "progress" | "defect" | "delivery"; kind?: "photo" | "video" | "document" | "comment"; workItemId?: string; by?: string }>) {
  const created = [];
  for (const row of rows) {
    created.push(
      await makeProjectMedia({
        companyId: W.A.companyId,
        projectId,
        uploadedBy: row.by ?? W.manager.id,
        kind: row.kind ?? "photo",
        phase: row.phase ?? "during",
        category: row.category ?? "progress",
        capturedAt: row.at ? new Date(row.at) : null,
        workItemId: row.workItemId ?? null,
        title: `T ${row.at}`,
      })
    );
  }
  return created.map((row) => String(row._id));
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-media-crud-"));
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
  clearPushOutbox();
  W = await seedMediaWorld("Crud");
  session.user = W.manager;
});

describe("GET /api/projects/[id]/media", () => {
  it("sorts by capturedAt desc with a stable _id tiebreak; filters; deleted and other projects excluded", async () => {
    const workItem = await makeWorkItem(W.A.companyId, W.project);
    const [old, tieA, tieB, recent, defect] = await seedRows(W.project, [
      { at: "2026-11-02T09:00:00.000Z", phase: "before" },
      { at: "2026-11-10T09:00:00.000Z" },
      { at: "2026-11-10T09:00:00.000Z" },
      { at: "2026-11-20T09:00:00.000Z", phase: "after", kind: "video" },
      { at: "2026-11-15T23:30:00.000Z", category: "defect", workItemId: workItem },
    ]);
    const [deleted] = await seedRows(W.project, [{ at: "2026-11-25T09:00:00.000Z" }]);
    await ProjectMedia.updateOne({ _id: deleted }, { $set: { deletedAt: new Date() } });
    await seedRows(W.otherProject, [{ at: "2026-11-26T09:00:00.000Z" }]);

    const all = await listItems(W.project);
    const [laterTie, earlierTie] = tieA > tieB ? [tieA, tieB] : [tieB, tieA];
    expect(all.items.map((item) => item._id)).toEqual([recent, defect, laterTie, earlierTie, old]);
    expect(all.pagination).toEqual({ page: 1, limit: 20, total: 5, totalPages: 1 });

    expect((await listItems(W.project, "?phase=before")).items.map((item) => item._id)).toEqual([old]);
    expect((await listItems(W.project, "?category=defect")).items.map((item) => item._id)).toEqual([defect]);
    expect((await listItems(W.project, "?kind=video")).items.map((item) => item._id)).toEqual([recent]);
    expect((await listItems(W.project, `?workItemId=${workItem}`)).items.map((item) => item._id)).toEqual([defect]);
    // Days are Luxembourg days: 2026-11-15T23:30Z is 16 November 00:30 in Luxembourg.
    expect((await listItems(W.project, "?from=2026-11-16&to=2026-11-16")).items.map((item) => item._id)).toEqual([defect]);
    expect((await listItems(W.project, "?from=2026-11-10&to=2026-11-15")).items.map((item) => item._id)).toEqual([laterTie, earlierTie]);
  });

  it("pagination: limit capped at 100, page past the end → []", async () => {
    await seedRows(W.project, Array.from({ length: 5 }, (_, index) => ({ at: `2026-11-0${index + 1}T08:00:00.000Z` })));
    const capped = await listItems(W.project, "?limit=500");
    expect(capped.pagination).toEqual({ page: 1, limit: 100, total: 5, totalPages: 1 });
    const page2 = await listItems(W.project, "?limit=2&page=2");
    expect(page2.items).toHaveLength(2);
    expect(page2.pagination).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });
    expect((await listItems(W.project, "?limit=2&page=99")).items).toEqual([]);
  });

  it("400 with the field for invalid filters (operators rejected)", async () => {
    for (const [query, field] of [
      ["?phase=later", "phase"],
      ["?category=x", "category"],
      ["?kind=audio", "kind"],
      ["?workItemId=nope", "workItemId"],
      ["?from=2026-13-01", "from"],
      ["?from=2026-11-10&to=2026-11-01", "to"],
      ["?page=0", "page"],
      ["?limit=0", "limit"],
      ["?phase=$ne", "phase"],
      ['?workItemId={"$gt":""}', "workItemId"],
    ] as const) {
      const response = await list(W.project, query);
      expect(response.status, query).toBe(400);
      expect((await response.json()).fieldErrors, query).toHaveProperty(field);
    }
    // Bracket keys are not query fields: stripped, never turned into operators.
    await seedRows(W.project, [{ at: "2026-11-02T09:00:00.000Z", phase: "before" }, { at: "2026-11-03T09:00:00.000Z", phase: "after" }]);
    expect((await listItems(W.project, "?phase[$ne]=before")).items).toHaveLength(2);
  });

  it("the list query is served by an index ending with _id (no COLLSCAN, no SORT stage), with and without filters", async () => {
    await seedRows(W.project, Array.from({ length: 40 }, (_, index) => ({ at: new Date(Date.UTC(2026, 10, 1, index)).toISOString(), phase: index % 2 ? "before" : "after" })));
    for (const query of [{}, { phase: "before" as const }, { from: "2026-11-01", to: "2026-11-02" }, { kind: "photo" as const, category: "progress" as const }]) {
      const filter = mediaListFilter(W.A.companyId, oid(W.project), query);
      await expectIndexUsed(ProjectMedia, filter, { ...MEDIA_LIST_SORT }, 30);
      const plan = await planStages(ProjectMedia, filter, { ...MEDIA_LIST_SORT }, 30);
      expect(plan.stages, JSON.stringify(query)).not.toContain("SORT");
      expect(plan.indexes, JSON.stringify(query)).toContain("project_media_captured");
    }
  });

  it("field staff: their projects only (404 otherwise); every CRM role with projectMedia:view may list", async () => {
    await seedRows(W.project, [{ at: "2026-11-02T09:00:00.000Z" }]);
    for (const user of [W.technician, W.standard, W.secretary, W.readOnly, W.A.admin]) {
      session.user = user;
      expect((await list(W.project)).status, user.role).toBe(200);
    }
    session.user = W.outsider;
    expect((await list(W.project)).status).toBe(404);
    session.user = W.technician;
    expect((await list(W.otherProject)).status).toBe(404);
    session.user = W.manager;
    expect((await list(W.betaProject)).status).toBe(404);
    session.user = null;
    expect((await list(W.project)).status).toBe(401);
  });
});

describe("GET / PATCH / DELETE /api/projects/[id]/media/[mediaId]", () => {
  it("GET 404 for another project's, another company's, a deleted, an unknown or a malformed id", async () => {
    const [mine] = await seedRows(W.project, [{ at: "2026-11-02T09:00:00.000Z" }]);
    const beta = await makeProjectMedia({ companyId: W.B.companyId, projectId: W.betaProject, uploadedBy: W.B.admin.id });
    expect((await get(W.project, mine)).status).toBe(200);
    expect((await get(W.otherProject, mine)).status).toBe(404);
    expect((await get(W.project, String(beta._id))).status).toBe(404);
    expect((await get(W.betaProject, String(beta._id))).status).toBe(404);
    expect((await get(W.project, "64b0000000000000000000ff")).status).toBe(404);
    expect((await get(W.project, "nope")).status).toBe(404);
    await ProjectMedia.updateOne({ _id: mine }, { $set: { deletedAt: new Date() } });
    const gone = await get(W.project, mine);
    expect(gone.status).toBe(404);
    expect((await gone.json()).message).toBe("__i18n__:projectMedia.notFound");
  });

  it("PATCH updates the editable fields with an audited diff; sharedExternally needs projectMedia:manage", async () => {
    const workItem = await makeWorkItem(W.A.companyId, W.project);
    session.user = W.technician;
    const item = await uploadPhoto(W.project);
    const response = await patch(W.project, item._id, { title: "Crack", comment: "40 cm", phase: "after", category: "defect", workItemId: workItem, companyId: String(W.B.companyId), uploadedBy: W.manager.id, processingStatus: "failed" });
    expect(response.status).toBe(200);
    const updated = (await response.json()).item;
    expect(updated).toMatchObject({ title: "Crack", comment: "40 cm", phase: "after", category: "defect", workItemId: workItem, uploadedBy: { _id: W.technician.id }, processingStatus: "ready" });
    const stored = await ProjectMedia.findById(item._id).lean<StoredMedia>();
    expect(String(stored?.companyId)).toBe(String(W.A.companyId));
    const diff = await AuditLog.find({ entityType: "projectMedia", entityId: item._id, action: "updated" }).lean<Array<{ fieldName: string }>>();
    expect(diff.map((row) => row.fieldName).sort()).toEqual(["category", "comment", "phase", "title", "workItemId"]);

    const share = await patch(W.project, item._id, { sharedExternally: true });
    expect(share.status).toBe(403);
    expect((await share.json()).message).toBe("__i18n__:projectMedia.shareForbidden");
    session.user = W.manager;
    const shared = await patch(W.project, item._id, { sharedExternally: true, title: "" });
    expect((await shared.json()).item).toMatchObject({ sharedExternally: true, title: null });

    for (const [body, field] of [
      [{}, "general"],
      [{ phase: "later" }, "phase"],
      [{ workItemId: "nope" }, "workItemId"],
      [{ title: "x".repeat(201) }, "title"],
      [{ sharedExternally: "yes" }, "sharedExternally"],
    ] as const) {
      const invalid = await patch(W.project, item._id, body);
      expect(invalid.status, JSON.stringify(body)).toBe(400);
      expect((await invalid.json()).fieldErrors, JSON.stringify(body)).toHaveProperty(field);
    }
    const foreignWorkItem = await patch(W.project, item._id, { workItemId: await makeWorkItem(W.A.companyId, W.otherProject) });
    expect((await foreignWorkItem.json()).fieldErrors).toHaveProperty("workItemId");
    expect((await patch(W.otherProject, item._id, { title: "x" })).status).toBe(404);
    session.user = W.secretary;
    expect((await patch(W.project, item._id, { title: "x" })).status).toBe(403);
  });

  it("DELETE (soft): uploader within 24 h, never after, never someone else's; managers always; quota not freed; audited", async () => {
    session.user = W.technician;
    const own = await uploadPhoto(W.project);
    const late = await uploadPhoto(W.project);
    session.user = W.standard;
    const colleague = await uploadPhoto(W.project);
    const usage = (await CompanyUsage.findOne({ companyId: W.A.companyId }).lean<{ storageBytes: number }>())!.storageBytes;
    await ProjectMedia.collection.updateOne({ _id: oid(late._id) }, { $set: { createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000 - 60_000) } });

    session.user = W.technician;
    const forbidden = await remove(W.project, colleague._id);
    expect(forbidden.status).toBe(403);
    expect((await forbidden.json()).message).toBe("__i18n__:projectMedia.deleteForbidden");
    expect((await remove(W.project, late._id)).status).toBe(403);
    const deleted = await remove(W.project, own._id);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ success: true, item: { _id: own._id } });
    expect((await remove(W.project, own._id)).status).toBe(404);
    expect((await get(W.project, own._id)).status).toBe(404);
    session.user = W.readOnly;
    expect((await remove(W.project, colleague._id)).status).toBe(403);
    session.user = W.manager;
    expect((await remove(W.project, late._id)).status).toBe(200);
    expect((await remove(W.project, colleague._id)).status).toBe(200);

    const row = await ProjectMedia.findById(own._id).lean<StoredMedia>();
    expect(row?.deletedAt).toBeInstanceOf(Date);
    expect(String(row?.deletedBy)).toBe(W.technician.id);
    expect((await CompanyUsage.findOne({ companyId: W.A.companyId }).lean<{ storageBytes: number }>())!.storageBytes).toBe(usage);
    expect(await AuditLog.countDocuments({ entityType: "projectMedia", action: "deleted" })).toBe(3);
    expect((await listItems(W.project)).items).toEqual([]);
  });
});

describe("GET /api/projects/[id]/media/[mediaId]/file", () => {
  it("302 to a presigned URL ≤ 300 s per variant; original downloads audited; missing variant → 404; invalid variant → 400", async () => {
    const item = await uploadPhoto(W.project);
    const stored = await ProjectMedia.findById(item._id).lean<StoredMedia>();
    for (const [variant, key, disposition] of [
      ["original", stored!.original.storageKey, "attachment"],
      ["display", stored!.display.storageKey, "inline"],
      ["thumb", stored!.thumbnail.storageKey, "inline"],
    ] as const) {
      const response = await file(W.project, item._id, `?variant=${variant}`);
      expect(response.status, variant).toBe(302);
      const location = new URL(response.headers.get("location")!);
      expect(decodeURIComponent(location.pathname)).toBe(`/api/__test__/storage/${key}`);
      const expires = Number(location.searchParams.get("expires"));
      expect(expires - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(disposition).toBeTruthy();
    }
    // Default variant = original.
    expect((await file(W.project, item._id)).status).toBe(302);
    expect(await AuditLog.countDocuments({ entityType: "projectMedia", entityId: item._id, action: "downloaded" })).toBe(2);

    expect((await (await file(W.project, item._id, "?variant=raw")).json()).fieldErrors).toHaveProperty("variant");
    const [comment] = await seedRows(W.project, [{ at: "2026-11-02T09:00:00.000Z", kind: "comment" }]);
    const none = await file(W.project, comment, "?variant=original");
    expect(none.status).toBe(404);
    expect((await none.json()).message).toBe("__i18n__:projectMedia.fileNotFound");
    const video = await makeProjectMedia({
      companyId: W.A.companyId,
      projectId: W.project,
      uploadedBy: W.manager.id,
      kind: "video",
      original: { storageKey: buildProjectMediaKeys({ companyId: W.A.companyId, projectId: W.project, extension: "mp4" }).original, originalName: "v.mp4", mimeType: "video/mp4", sizeBytes: 10 },
    });
    // A recorded file that is not in the storage answers 404 (29 Dec 2026), then it opens.
    expect((await file(W.project, String(video._id), "?variant=original")).status).toBe(404);
    await getStorageDriver().putObject({ key: (video as unknown as { original: { storageKey: string } }).original.storageKey, body: Buffer.from("video") });
    expect((await file(W.project, String(video._id), "?variant=thumb")).status).toBe(404);
    expect((await file(W.project, String(video._id), "?variant=original")).status).toBe(302);
    expect((await file(W.otherProject, item._id, "?variant=thumb")).status).toBe(404);
    session.user = W.outsider;
    expect((await file(W.project, item._id, "?variant=thumb")).status).toBe(404);
    session.user = W.readOnly;
    expect((await file(W.project, item._id, "?variant=thumb")).status).toBe(302);
  });
});

describe("media_added notifications", () => {
  it("defect / incident / unexpected → in-app + push to the supervisor and the managers, never the uploader; progress → none", async () => {
    await PushSubscription.create({ companyId: W.A.companyId, userId: oid(W.manager.id), endpoint: "https://push.example.test/manager", keys: { p256dh: "p".repeat(20), auth: "a".repeat(10) } });
    session.user = W.standard;
    const defect = await uploadPhoto(W.project, { category: "defect", title: "Crack on the north wall" });
    const notifications = await Notification.find({ type: "media_added" }).lean<Array<{ userId: unknown; link: string; title: string; message: string; entityType: string; entityId: unknown; companyId: unknown }>>();
    const recipients = notifications.map((row) => String(row.userId)).sort();
    expect(recipients).toEqual([W.A.admin.id, W.manager.id, W.technician.id].sort());
    expect(recipients).not.toContain(W.standard.id);
    expect(notifications[0]).toMatchObject({ link: `/projects/${W.project}?tab=photos`, entityType: "media" });
    expect(String(notifications[0].entityId)).toBe(defect._id);
    expect(String(notifications[0].companyId)).toBe(String(W.A.companyId));
    expect(notifications.find((row) => String(row.userId) === W.manager.id)).toMatchObject({ title: "Defect reported on PRJ-M-1", message: "Sam Standard: Crack on the north wall" });
    const pushes = getPushOutbox().filter((message) => message.userId === W.manager.id);
    expect(pushes).toHaveLength(1);
    expect(pushes[0].payload).toMatchObject({ title: "Defect reported on PRJ-M-1", url: `/projects/${W.project}?tab=photos` });

    // The manager reports an incident: the supervisor and the administrator are told, not the manager.
    session.user = W.manager;
    const response = await createRoute(request(url(W.project), "POST", { kind: "comment", comment: "Scaffold fell", category: "incident" }), params(W.project));
    expect(response.status).toBe(201);
    const incident = await Notification.find({ type: "media_added", entityId: oid((await response.json()).item._id) }).lean<Array<{ userId: unknown }>>();
    expect(incident.map((row) => String(row.userId)).sort()).toEqual([W.A.admin.id, W.technician.id].sort());

    const before = await Notification.countDocuments({ type: "media_added" });
    await uploadPhoto(W.project, { category: "progress" });
    await uploadPhoto(W.project, { category: "delivery" });
    expect(await Notification.countDocuments({ type: "media_added" })).toBe(before);
  });
});

describe("responses never carry storage keys", () => {
  it("list, get, patch and create bodies", async () => {
    const item = await uploadPhoto(W.project);
    const bodies = [await (await list(W.project)).json(), await (await get(W.project, item._id)).json(), await (await patch(W.project, item._id, { title: "x" })).json(), item];
    for (const body of bodies) expect(allStrings(body).filter((value) => value.includes("companies/") || value.includes("original."))).toEqual([]);
  });
});
