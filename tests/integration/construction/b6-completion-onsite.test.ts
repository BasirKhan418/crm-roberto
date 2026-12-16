/**
 * M07/B6 (T2): completion reports through the real route handlers — create (snapshots + suggested photos), draft
 * editing (photos of THIS project only, ≤ 60), on-site signature (who may sign, signed PDF written once with sha256,
 * one immutable Document archive shown on the project AND the client (M07-D17), copy email with the PDF, notification, audit),
 * concurrent double signature (one wins, deterministic barrier), immutability (report 409 + document routes 409),
 * download sha256 check (tamper → 500 + security event), new-version chain, reservation resolution, money stripping,
 * and the hot queries' index usage.
 */
import { createHash } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DELETE as deleteDocumentRoute, PATCH as patchDocumentRoute } from "@/app/api/documents/[id]/route";
import { POST as addVersionRoute } from "@/app/api/documents/[id]/versions/route";
import { POST as newVersionRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/new-version/route";
import { GET as pdfRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/pdf/route";
import { DELETE as reopenRoute, PATCH as resolveRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve/route";
import { GET as getRoute, PATCH as patchRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/route";
import { POST as signOnsiteRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/sign-onsite/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/projects/[id]/completion-reports/route";
import Amendment from "@/db/models/Amendment";
import AuditLog from "@/db/models/AuditLog";
import CompletionReport from "@/db/models/CompletionReport";
import DocumentModel from "@/db/models/Document";
import Notification from "@/db/models/Notification";
import ProjectMedia from "@/db/models/ProjectMedia";
import RoleMatrix from "@/db/models/RoleMatrix";
import WorkItem from "@/db/models/WorkItem";
import { completionFinalizeHooks } from "@/db/repository/completion-report";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { BLANK_SIGNATURE_DATA_URL, SIGNATURE_DATA_URL } from "@/tests/fixtures/signatures/signature";
import { makeAssignment } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { extractPdfText } from "@/tests/setup/pdf-text";

import { ctxOf, deepKeys, json, readStored, request, seedCompletionTenant, session, setBilling, setFlags, type CompletionTenant } from "./b6-helpers";

vi.mock("@/utils/middlewares/useMe", async () => {
  const { session: current } = await import("./b6-helpers");
  const getMe = async () => (current.user ? { success: true, message: "ok", user: current.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: CompletionTenant;
let B: CompletionTenant;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

const base = (tenant: CompletionTenant, projectId = tenant.projectId) => `http://localhost/api/projects/${projectId}/completion-reports`;
const create = (tenant: CompletionTenant, body: unknown = {}, projectId = tenant.projectId) => createRoute(request(base(tenant, projectId), "POST", body), ctxOf({ id: projectId }));
const list = (tenant: CompletionTenant, projectId = tenant.projectId) => listRoute(request(base(tenant, projectId)), ctxOf({ id: projectId }));
const get = (tenant: CompletionTenant, reportId: string, projectId = tenant.projectId) => getRoute(request(`${base(tenant, projectId)}/${reportId}`), ctxOf({ id: projectId, reportId }));
const patch = (tenant: CompletionTenant, reportId: string, body: unknown) => patchRoute(request(`${base(tenant)}/${reportId}`, "PATCH", body), ctxOf({ id: tenant.projectId, reportId }));
const sign = (tenant: CompletionTenant, reportId: string, body: unknown, headers: Record<string, string> = {}) =>
  signOnsiteRoute(request(`${base(tenant)}/${reportId}/sign-onsite`, "POST", body, { "x-forwarded-for": "198.51.100.7", ...headers }), ctxOf({ id: tenant.projectId, reportId }));
const newVersion = (tenant: CompletionTenant, reportId: string) => newVersionRoute(request(`${base(tenant)}/${reportId}/new-version`, "POST"), ctxOf({ id: tenant.projectId, reportId }));
const pdf = (tenant: CompletionTenant, reportId: string) => pdfRoute(request(`${base(tenant)}/${reportId}/pdf`), ctxOf({ id: tenant.projectId, reportId }));
const resolve = (tenant: CompletionTenant, reportId: string, reservationId: string) =>
  resolveRoute(request(`${base(tenant)}/${reportId}/reservations/${reservationId}/resolve`, "PATCH"), ctxOf({ id: tenant.projectId, reportId, reservationId }));

const reopen = (tenant: CompletionTenant, reportId: string, reservationId: string) =>
  reopenRoute(request(`${base(tenant)}/${reportId}/reservations/${reservationId}/resolve`, "DELETE"), ctxOf({ id: tenant.projectId, reportId, reservationId }));

const signBody = (extra: Record<string, unknown> = {}) => ({ signerName: "Marie Client", signerEmail: "Marie@Customer.test", signatureDataUrl: SIGNATURE_DATA_URL, ...extra });

async function createDraft(tenant: CompletionTenant, body: unknown = {}) {
  session.user = tenant.users.manager;
  const response = await create(tenant, body);
  expect(response.status).toBe(201);
  return (await json(response)).item as Record<string, unknown> & { _id: string };
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-completion-onsite-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
  await Promise.all([CompletionReport.init(), DocumentModel.init(), WorkItem.init(), ProjectMedia.init(), Amendment.init()]);
});

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  clearOutbox();
  A = await seedCompletionTenant("Alpha");
  B = await seedCompletionTenant("Beta");
  session.user = A.users.manager;
});

afterEach(() => {
  completionFinalizeHooks.beforeClaim = null;
  vi.useRealTimers();
});

describe("create / list / get", () => {
  it("creates version 1 as a draft with the work snapshot (items only, removed excluded), accepted amendments and 6 before + 6 during + 12 after suggested photos", async () => {
    const response = await create(A, { completionDate: "2026-11-30", summary: "Travaux terminés", status: "signed", companyId: String(B.companyId), pdfSha256: "x".repeat(64), workSnapshot: [] });
    expect(response.status).toBe(201);
    const item = (await json(response)).item!;
    expect(item).toMatchObject({ version: 1, status: "draft", completionDate: "2026-11-30", summary: "Travaux terminés", supersedesId: null, pdfSha256: null, pdfUrl: null, clientId: A.clientId, projectId: A.projectId });
    const work = item.workSnapshot as Array<Record<string, unknown>>;
    expect(work.map((line) => line.number)).toEqual(["1.1", "1.2"]);
    expect(work[1]).toMatchObject({ workItemId: A.workItemIds[2], description: "Peinture", unit: "m²", contractQuantity: 50, completedQuantity: 25, completedPercent: 50, contractAmountExclTax: 100000 });
    expect(item.amendmentSnapshot).toEqual([{ amendmentId: A.amendmentId, number: "AVN-2026-001", title: "Extra sockets", netExclTax: 120000 }]);
    // Seed: 8 before (latest 6), 2 during, 3 after; the video and the other project's photo are never suggested.
    const media = item.mediaIds as string[];
    expect(media).toHaveLength(6 + 2 + 3);
    expect(media).toEqual(expect.arrayContaining([...A.media.before.slice(2), ...A.media.during, ...A.media.after]));
    expect(media).not.toContain(A.media.before[0]);
    expect(media).not.toContain(A.media.video);
    const stored = await CompletionReport.findOne({ _id: item._id }).lean<{ companyId: unknown; status: string }>();
    expect(String(stored?.companyId)).toBe(String(A.companyId));
    expect(stored?.status).toBe("draft");
    expect(await AuditLog.countDocuments({ entityType: "completionReport", entityId: item._id, action: "created" })).toBe(1);
  });

  it("a second POST → 409 completion.alreadyExists (later reports are versions); concurrent creations → one 201", async () => {
    const [first, second] = await Promise.all([create(A), create(A)]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const third = await create(A);
    expect(third.status).toBe(409);
    expect((await json(third)).message).toBe("__i18n__:completion.alreadyExists");
  });

  it("lists newest version first; GET of another company's report / project → 404", async () => {
    const draft = await createDraft(A);
    const items = (await json(await list(A))).items!;
    expect(items.map((row) => row._id)).toEqual([draft._id]);
    session.user = B.users.manager;
    expect((await get(B, draft._id)).status).toBe(404);
    expect((await get(A, draft._id)).status).toBe(404);
    expect((await list(A)).status).toBe(404);
  });

  it("technician: own project → allowed; not assigned → 404; a recent assignment opens it", async () => {
    session.user = A.users.technician;
    expect((await create(A)).status).toBe(201);
    session.user = A.users.technicianOff;
    expect((await list(A)).status).toBe(404);
    await makeAssignment({ companyId: A.companyId, projectId: A.projectId, userId: A.users.technicianOff.id, createdBy: A.users.manager.id, startDate: "2026-12-01", endDate: "2099-12-31" });
    expect((await list(A)).status).toBe(200);
  });

  it("read_only can list but not create; without projectFinancials:view the money keys are absent", async () => {
    const draft = await createDraft(A);
    session.user = A.users.read_only;
    expect((await create(A)).status).toBe(403);
    session.user = A.users.technician;
    const item = (await json(await get(A, draft._id))).item!;
    expect(deepKeys(item)).not.toContain("contractAmountExclTax");
    expect(deepKeys(item)).not.toContain("netExclTax");
    expect(deepKeys(item)).not.toEqual(expect.arrayContaining(["tokenHash", "pdfStorageKey", "signatureStorageKey"]));
  });
});

describe("draft editing", () => {
  it("PATCH sets date, summary, photos (this project only, ≤ 60, photos only), reservations and comments; protected fields are ignored", async () => {
    const draft = await createDraft(A);
    const response = await patch(A, draft._id, {
      completionDate: "2026-12-01",
      summary: "Résumé",
      mediaIds: [A.media.after[0], A.media.before[0]],
      reservations: [{ description: "Fissure au plafond", mediaIds: [A.media.after[1]], dueDate: "2026-12-20" }],
      customerComments: "RAS",
      status: "signed",
      version: 9,
      pdfSha256: "f".repeat(64),
      signature: { method: "onsite" },
      companyId: String(B.companyId),
      workSnapshot: [],
    });
    expect(response.status).toBe(200);
    const item = (await json(response)).item!;
    expect(item).toMatchObject({ status: "draft", version: 1, completionDate: "2026-12-01", summary: "Résumé", customerComments: "RAS", mediaIds: [A.media.after[0], A.media.before[0]], pdfSha256: null });
    expect((item.workSnapshot as unknown[]).length).toBe(2);
    expect(item.reservations).toEqual([expect.objectContaining({ description: "Fissure au plafond", mediaIds: [A.media.after[1]], dueDate: "2026-12-20", addedBy: "company", resolvedAt: null })]);
    expect((item.signature as Record<string, unknown>).method).toBeNull();

    for (const mediaIds of [[A.media.otherProject], [A.media.video], [String(new mongoose.Types.ObjectId())], [String(B.media.after[0])]]) {
      const bad = await patch(A, draft._id, { mediaIds });
      expect(bad.status).toBe(400);
      expect((await json(bad)).message).toBe("__i18n__:completion.validation.invalidMedia");
    }
    const tooMany = await patch(A, draft._id, { mediaIds: Array.from({ length: 61 }, () => String(new mongoose.Types.ObjectId())) });
    expect(tooMany.status).toBe(400);
  });

  it("refreshSnapshot re-reads the work items and accepted amendments", async () => {
    const draft = await createDraft(A);
    await WorkItem.updateOne({ _id: A.workItemIds[2] }, { $set: { completedQuantity: 50, completedPercent: 100 } });
    const kept = await patch(A, draft._id, { summary: "x" });
    expect(((await json(kept)).item!.workSnapshot as Array<Record<string, unknown>>)[1].completedPercent).toBe(50);
    const refreshed = await patch(A, draft._id, { refreshSnapshot: true });
    expect(((await json(refreshed)).item!.workSnapshot as Array<Record<string, unknown>>)[1].completedPercent).toBe(100);
  });
});

describe("on-site signature", () => {
  it("signs: PDF written once with its sha256, signature PNG stored, one immutable archive (project + client), copy email with the PDF, notification, audit", async () => {
    const draft = await createDraft(A);
    await patch(A, draft._id, { reservations: [{ description: "Joint silicone à reprendre" }], customerComments: "Bon travail", mediaIds: [A.media.before[7], A.media.after[0]] });
    session.user = A.users.supervisor;
    const response = await sign(A, draft._id, signBody({ reservations: [{ description: "Rayure sur la porte" }], customerComments: "Merci", geo: { lat: 49.6, lng: 6.1 }, status: "draft", pdfSha256: "0".repeat(64) }));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const item = (await json(response)).item!;
    expect(item.status).toBe("signed");
    expect(item.signature).toMatchObject({ method: "onsite", signerName: "Marie Client", signerEmail: "marie@customer.test", ip: "198.51.100.7", userAgent: "Vitest/B6", geo: null });
    expect(item.reservations).toEqual([expect.objectContaining({ description: "Joint silicone à reprendre", addedBy: "company" }), expect.objectContaining({ description: "Rayure sur la porte", addedBy: "customer" })]);
    expect(item.customerComments).toBe("Bon travail\n\nMerci");
    expect(item.pdfUrl).toBe(`/api/projects/${A.projectId}/completion-reports/${draft._id}/pdf`);

    const stored = await CompletionReport.findOne({ _id: draft._id }).lean<{ pdfStorageKey: string; pdfSha256: string; signature: { signatureStorageKey: string; signedAt: Date }; archivedDocumentIds: { project: unknown; client: unknown } }>();
    expect(stored!.pdfStorageKey).toBe(`companies/${String(A.companyId)}/completion/${A.projectId}/${draft._id}/report.pdf`);
    const bytes = await readStored(stored!.pdfStorageKey);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(stored!.pdfSha256);
    expect(item.pdfSha256).toBe(stored!.pdfSha256);
    expect((await readStored(stored!.signature.signatureStorageKey)).subarray(1, 4).toString()).toBe("PNG");

    const text = (await extractPdfText(bytes)).join("\n");
    for (const expected of ["Completion report", "Alpha Construction SA", "PRJ-ALP-1", "Alpha Client", "Chape béton", "Peinture", "Extra sockets", "Joint silicone à reprendre", "Rayure sur la porte", "added by the customer", "Signed by Marie Client", "Signed on site", "198.51.100.7", "Vitest/B6", "Page 1 /", "1 200,00 €"]) {
      expect(text, expected).toContain(expected);
    }
    // Client report 16 Dec 2026: the reception statement and both signature blocks.
    expect(text).toContain("Acceptance pronounced WITH reservations");
    for (const expected of ["FOR THE CONTRACTOR", "FOR THE PROJECT OWNER"]) expect(text.toUpperCase(), expected).toContain(expected);

    const documents = await DocumentModel.find({ companyId: A.companyId, category: "report" }).lean<Array<{ _id: unknown; projectId: unknown; clientId: unknown; immutable: boolean; versions: Array<{ storageKey: string; sha256: string; size: number }> }>>();
    // M07-D17: one archive carrying both the project and the client.
    expect(documents).toHaveLength(1);
    expect(documents.every((doc) => doc.immutable === true && doc.versions[0].storageKey === stored!.pdfStorageKey && doc.versions[0].sha256 === stored!.pdfSha256 && doc.versions[0].size === bytes.length)).toBe(true);
    const projectDoc = documents.find((doc) => String(doc.projectId) === A.projectId);
    const clientDoc = documents.find((doc) => String(doc.clientId) === A.clientId);
    expect(projectDoc && clientDoc && projectDoc === clientDoc).toBe(true);
    expect(String(stored!.archivedDocumentIds.project)).toBe(String(projectDoc!._id));
    expect(String(stored!.archivedDocumentIds.client)).toBe(String(clientDoc!._id));

    const mail = getOutbox().find((message) => message.to.includes("marie@customer.test"));
    expect(mail?.subject).toContain("signed completion report");
    expect(mail?.attachments).toEqual([expect.objectContaining({ filename: "completion-report-v1.pdf", contentType: "application/pdf" })]);

    const notified = await Notification.find({ type: "completion_signed" }).lean<Array<{ userId: unknown; link?: string; entityType?: string; entityId?: unknown }>>();
    expect(notified.length).toBeGreaterThan(0);
    expect(notified.every((row) => row.link === `/projects/${A.projectId}?tab=completion` && row.entityType === "completionReport" && String(row.entityId) === draft._id)).toBe(true);
    expect(notified.map((row) => String(row.userId))).not.toContain(A.users.supervisor.id);
    expect(await AuditLog.countDocuments({ entityType: "completionReport", entityId: draft._id, action: "approved", fieldName: "sign_onsite" })).toBe(1);
  });

  it("keeps the GPS position only when the company keeps GPS", async () => {
    await (await import("@/db/models/CompanySettings")).default.updateOne({ companyId: A.companyId }, { $set: { "media.keepGps": true } }, { upsert: true });
    const draft = await createDraft(A);
    const item = (await json(await sign(A, draft._id, signBody({ geo: { lat: 49.6, lng: 6.1 } })))).item!;
    expect((item.signature as Record<string, unknown>).geo).toEqual({ lat: 49.6, lng: 6.1 });
  });

  it("hideAmountsOnCompletion: no amount in the PDF; the client email falls back when no signer email", async () => {
    await setBilling(A.companyId, { hideAmountsOnCompletion: true });
    const draft = await createDraft(A);
    const response = await sign(A, draft._id, signBody({ signerEmail: "" }));
    expect(response.status).toBe(200);
    const stored = await CompletionReport.findOne({ _id: draft._id }).lean<{ pdfStorageKey: string }>();
    const text = (await extractPdfText(await readStored(stored!.pdfStorageKey))).join("\n");
    expect(text).toContain("Extra sockets");
    expect(text).not.toContain("€");
    expect(text).not.toContain("Amount excl. VAT");
    expect(getOutbox().some((message) => message.to.includes(A.clientEmail))).toBe(true);
  });

  it("who may sign on site: supervisor, team member, manager → yes; unassigned technician → 404; secretary with an edit override but not on the team → 403", async () => {
    let reportId = (await createDraft(A))._id;
    for (const user of [A.users.supervisor, A.users.technician, A.users.manager]) {
      session.user = user;
      const response = await sign(A, reportId, signBody());
      expect(response.status, user.name).toBe(200);
      session.user = A.users.manager;
      const next = await newVersion(A, reportId);
      expect(next.status).toBe(201);
      reportId = String((await json(next)).item!._id);
    }
    session.user = A.users.technicianOff;
    expect((await sign(A, reportId, signBody())).status).toBe(404);
    await setFlags(A.companyId, { advancedRoles: true });
    await RoleMatrix.findOneAndUpdate(
      { companyId: A.companyId, role: "secretary", moduleKey: "completion" },
      { $set: { permissions: { canView: true, canCreate: true, canEdit: true, canDelete: false, canExport: false, canManage: false }, updatedBy: new mongoose.Types.ObjectId(A.users.administrator.id) } },
      { upsert: true }
    );
    session.user = A.users.secretary;
    const refused = await sign(A, reportId, signBody());
    expect(refused.status).toBe(403);
    expect((await json(refused)).message).toBe("__i18n__:completion.signNotAllowed");
    await makeAssignment({ companyId: A.companyId, projectId: A.projectId, userId: A.users.secretary.id, createdBy: A.users.manager.id, startDate: "2026-12-01", endDate: "2099-12-31" });
    expect((await sign(A, reportId, signBody())).status).toBe(200);
  });

  it("invalid signature → 400 (blank canvas, JPEG, not a data URL); nothing is signed", async () => {
    const draft = await createDraft(A);
    for (const signatureDataUrl of [BLANK_SIGNATURE_DATA_URL, "data:image/jpeg;base64,/9j/4AAQ", "hello", 42]) {
      const response = await sign(A, draft._id, signBody({ signatureDataUrl }));
      expect(response.status).toBe(400);
    }
    expect((await CompletionReport.findOne({ _id: draft._id }).lean<{ status: string }>())?.status).toBe("draft");
  });

  it("concurrent double signature → exactly one 200, the other 409; one PDF, one archive (barrier, no timing)", async () => {
    const draft = await createDraft(A);
    let arrived = 0;
    let release: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => (release = resolve));
    completionFinalizeHooks.beforeClaim = async () => {
      arrived += 1;
      if (arrived === 2) release();
      await barrier;
    };
    const [first, second] = await Promise.all([sign(A, draft._id, signBody({ signerName: "First" })), sign(A, draft._id, signBody({ signerName: "Second" }))]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(arrived).toBe(2);
    const stored = await CompletionReport.findOne({ _id: draft._id }).lean<{ pdfStorageKey: string; pdfSha256: string }>();
    expect(createHash("sha256").update(await readStored(stored!.pdfStorageKey)).digest("hex")).toBe(stored!.pdfSha256);
    expect(await DocumentModel.countDocuments({ companyId: A.companyId, category: "report" })).toBe(1); // M07-D17: one archive
  });
});

describe("immutability", () => {
  async function signed() {
    const draft = await createDraft(A);
    await patch(A, draft._id, { reservations: [{ description: "Peinture à reprendre" }] });
    expect((await sign(A, draft._id, signBody())).status).toBe(200);
    return draft._id;
  }

  it("a signed report: PATCH → 409 completion.immutable, sign again → 409; the stored record is unchanged", async () => {
    const id = await signed();
    const before = await CompletionReport.findOne({ _id: id }).lean();
    const response = await patch(A, id, { summary: "changed" });
    expect(response.status).toBe(409);
    expect((await json(response)).message).toBe("__i18n__:completion.immutable");
    expect((await sign(A, id, signBody())).status).toBe(409);
    expect(await CompletionReport.findOne({ _id: id }).lean()).toEqual(before);
  });

  it("archived documents: new version, rename, delete → 409 completion.documentImmutable; other documents unchanged", async () => {
    await signed();
    const archived = await DocumentModel.find({ companyId: A.companyId, immutable: true }).lean<Array<{ _id: unknown }>>();
    expect(archived).toHaveLength(1);
    session.user = A.users.administrator;
    for (const doc of archived) {
      const id = String(doc._id);
      const rename = await patchDocumentRoute(request(`http://localhost/api/documents/${id}`, "PATCH", { name: "Renamed" }), ctxOf({ id }));
      expect(rename.status).toBe(409);
      expect((await json(rename)).message).toBe("__i18n__:completion.documentImmutable");
      const version = await addVersionRoute(
        request(`http://localhost/api/documents/${id}/versions`, "POST", { storageKey: `companies/${String(A.companyId)}/documents/2026/12/00000000-0000-4000-8000-000000000000-x.pdf`, fileName: "x.pdf", mimeType: "application/pdf" }),
        ctxOf({ id })
      );
      expect(version.status).toBe(409);
      const removed = await deleteDocumentRoute(request(`http://localhost/api/documents/${id}`, "DELETE"), ctxOf({ id }));
      expect(removed.status).toBe(409);
    }
    const docs = await DocumentModel.find({ companyId: A.companyId, immutable: true }).lean<Array<{ name: string; deletedAt: Date | null; versions: unknown[] }>>();
    expect(docs.every((doc) => doc.deletedAt === null && doc.versions.length === 1 && !doc.name.includes("Renamed"))).toBe(true);

    // A normal document keeps its behaviour.
    const normal = await DocumentModel.create({ companyId: A.companyId, name: "Plan", category: "plan", versions: [{ version: 1, storageKey: `companies/${String(A.companyId)}/documents/x.pdf`, fileName: "x.pdf", mimeType: "application/pdf", size: 1, uploadedBy: A.users.administrator.id, uploadedAt: new Date() }], createdBy: A.users.administrator.id });
    const rename = await patchDocumentRoute(request(`http://localhost/api/documents/${String(normal._id)}`, "PATCH", { name: "Plan v2" }), ctxOf({ id: String(normal._id) }));
    expect(rename.status).toBe(200);
  });

  it("download: 302 to a presigned URL while the sha256 matches; a tampered PDF → 500 + security event", async () => {
    const id = await signed();
    const ok = await pdf(A, id);
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toContain("report.pdf");
    expect(await AuditLog.countDocuments({ entityType: "completionReport", entityId: id, action: "downloaded" })).toBe(1);

    const stored = await CompletionReport.findOne({ _id: id }).lean<{ pdfStorageKey: string }>();
    await getStorageDriver().putObject({ key: stored!.pdfStorageKey, body: Buffer.from("%PDF-1.4 tampered"), contentType: "application/pdf" });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const tampered = await pdf(A, id);
    expect(tampered.status).toBe(500);
    expect((await json(tampered)).message).toBe("__i18n__:completion.pdfIntegrity");
    expect(errors.mock.calls.some((call) => call[0] === "[SecurityEvent]")).toBe(true);
    errors.mockRestore();
    expect(await AuditLog.countDocuments({ entityType: "completionReport", entityId: id, fieldName: "security:pdf_hash_mismatch" })).toBe(1);
  });

  it("download of a draft → 409 completion.notSigned; another company → 404", async () => {
    const draft = await createDraft(A);
    const response = await pdf(A, draft._id);
    expect(response.status).toBe(409);
    session.user = B.users.administrator;
    expect((await pdf(A, draft._id)).status).toBe(404);
  });
});

describe("versions and reservations", () => {
  it("new version of a SIGNED report: the signed one is untouched, v2 draft references it; v1 cannot get another version", async () => {
    const draft = await createDraft(A);
    await patch(A, draft._id, { reservations: [{ description: "R1" }] });
    await sign(A, draft._id, signBody());
    const before = await CompletionReport.findOne({ _id: draft._id }).lean();
    const response = await newVersion(A, draft._id);
    expect(response.status).toBe(201);
    const v2 = (await json(response)).item!;
    expect(v2).toMatchObject({ version: 2, status: "draft", supersedesId: draft._id, pdfSha256: null, customerComments: null });
    expect((v2.reservations as Array<Record<string, unknown>>)[0]).toMatchObject({ description: "R1", resolvedAt: null });
    expect(await CompletionReport.findOne({ _id: draft._id }).lean()).toEqual(before);
    expect((await newVersion(A, draft._id)).status).toBe(409);
    expect((await newVersion(A, String(v2._id))).status).toBe(409); // a draft is edited, not versioned
    // v2 signs with its own PDF; the PDF says which version it replaces.
    expect((await sign(A, String(v2._id), signBody())).status).toBe(200);
    const stored = await CompletionReport.findOne({ _id: v2._id }).lean<{ pdfStorageKey: string }>();
    expect((await extractPdfText(await readStored(stored!.pdfStorageKey))).join("\n")).toContain("Replaces version 1");
    const items = (await json(await list(A))).items!;
    expect(items.map((row) => [row.version, row.status])).toEqual([
      [2, "signed"],
      [1, "signed"],
    ]);
  });

  it("concurrent new versions → one 201, one 409 (unique version index)", async () => {
    const draft = await createDraft(A);
    await sign(A, draft._id, signBody());
    const [first, second] = await Promise.all([newVersion(A, draft._id), newVersion(A, draft._id)]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
  });

  it("resolve a reservation of a signed report (managers): resolvedAt/By set, PDF hash unchanged; twice → 409; draft → 409; technician → 403", async () => {
    const draft = await createDraft(A);
    await patch(A, draft._id, { reservations: [{ description: "R1" }] });
    const reservationId = String(((await json(await get(A, draft._id))).item!.reservations as Array<Record<string, unknown>>)[0]._id);
    expect((await resolve(A, draft._id, reservationId)).status).toBe(409);
    await sign(A, draft._id, signBody());
    const hashBefore = (await CompletionReport.findOne({ _id: draft._id }).lean<{ pdfSha256: string }>())!.pdfSha256;
    session.user = A.users.technician;
    expect((await resolve(A, draft._id, reservationId)).status).toBe(403);
    session.user = A.users.manager;
    const response = await resolve(A, draft._id, reservationId);
    expect(response.status).toBe(200);
    const reservation = ((await json(response)).item!.reservations as Array<Record<string, unknown>>)[0];
    expect(reservation.resolvedBy).toBe(A.users.manager.id);
    expect(reservation.resolvedAt).toEqual(expect.any(String));
    expect((await CompletionReport.findOne({ _id: draft._id }).lean<{ pdfSha256: string }>())!.pdfSha256).toBe(hashBefore);
    expect((await resolve(A, draft._id, reservationId)).status).toBe(409);
    expect((await resolve(A, draft._id, String(new mongoose.Types.ObjectId()))).status).toBe(404);
  });

  it("client report 16 Dec 2026: « Annuler la levée » reopens a lifted reservation (audited); not lifted → 409; technician → 403", async () => {
    const draft = await createDraft(A);
    await patch(A, draft._id, { reservations: [{ description: "R1" }] });
    const reservationId = String(((await json(await get(A, draft._id))).item!.reservations as Array<Record<string, unknown>>)[0]._id);
    await sign(A, draft._id, signBody());
    session.user = A.users.manager;
    expect((await reopen(A, draft._id, reservationId)).status).toBe(409);
    expect((await resolve(A, draft._id, reservationId)).status).toBe(200);
    session.user = A.users.technician;
    expect((await reopen(A, draft._id, reservationId)).status).toBe(403);
    session.user = A.users.manager;
    const response = await reopen(A, draft._id, reservationId);
    expect(response.status).toBe(200);
    expect(((await json(response)).item!.reservations as Array<Record<string, unknown>>)[0]).toMatchObject({ resolvedAt: null, resolvedBy: null });
    expect(await AuditLog.countDocuments({ entityType: "completionReport", entityId: draft._id, fieldName: `reservation:${reservationId}` })).toBe(2);
    // It can be lifted again.
    expect((await resolve(A, draft._id, reservationId)).status).toBe(200);
    expect((await reopen(A, draft._id, String(new mongoose.Types.ObjectId()))).status).toBe(404);
  });
});

describe("index usage of the hot queries", () => {
  it("report list / latest version, token lookup, suggested photos, work snapshot and accepted amendments use indexes without SORT", async () => {
    const companyId = A.companyId;
    const projectId = new mongoose.Types.ObjectId(A.projectId);
    await expectIndexUsed(CompletionReport, { companyId, projectId }, { version: -1 });
    await expectIndexUsed(CompletionReport, { "signature.tokenHash": { $eq: "a".repeat(64), $type: "string" } });
    await expectIndexUsed(Amendment, { companyId, projectId, status: "accepted", deletedAt: null }, { createdAt: -1, _id: -1 });
    const explainNoSort = async (query: { explain: (verbosity: string) => Promise<unknown> }) => {
      const explained = (await query.explain("queryPlanner")) as { queryPlanner: { winningPlan: unknown } };
      const stages = JSON.stringify(explained.queryPlanner.winningPlan);
      expect(stages).not.toContain("COLLSCAN");
      expect(stages).not.toContain('"SORT"');
    };
    await explainNoSort(ProjectMedia.find({ companyId, projectId, phase: "after", kind: "photo", deletedAt: null }).sort({ capturedAt: -1, _id: -1 }).hint("project_media_captured").limit(12));
    await explainNoSort(WorkItem.find({ companyId, projectId, kind: "item", status: { $ne: "removed" }, deletedAt: null }).sort({ order: 1 }).hint({ companyId: 1, projectId: 1, order: 1 }));
    await explainNoSort(CompletionReport.find({ companyId, projectId }).sort({ version: -1 }).limit(1));
  });
});
