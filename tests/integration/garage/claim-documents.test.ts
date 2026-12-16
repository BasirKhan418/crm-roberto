/**
 * Garage sector, phase 3 slice 2 (automotive requirements §9): claim documents through the REAL route handlers.
 * - upload-url signs a company documents key; adding the uploaded file creates a Document (claimId, customer, order)
 *   with the kind on the claim and a history entry; a key of another company is refused;
 * - a .eml import keeps the e-mail as correspondence, reads sender / subject / date and stores each attachment as a
 *   document (images as photos); a refused attachment type is skipped and reported; a .msg is kept, not parsed;
 * - repair-order photos can be attached; a photo of another order is refused;
 * - another company gets 404.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import DocumentModel from "@/db/models/Document";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Project from "@/db/models/Project";
import ProjectMedia from "@/db/models/ProjectMedia";
import ShareLink from "@/db/models/ShareLink";
import Vehicle from "@/db/models/Vehicle";
import { attachmentFileName } from "@/db/repository/insurance-claim-documents";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as uploadUrlRoute } from "@/app/api/claims/[id]/documents/upload-url/route";
import { GET as listDocsRoute, POST as addDocRoute } from "@/app/api/claims/[id]/documents/route";
import { POST as emailRoute } from "@/app/api/claims/[id]/emails/route";
import { POST as sendRoute } from "@/app/api/claims/[id]/send/route";
import { PUT as mediaRoute } from "@/app/api/claims/[id]/media/route";
import { POST as createRoute } from "@/app/api/claims/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";

let A: Tenant;
let B: Tenant;
let martin: string;
let clio: string;
let orderId: string;
let claimId: string;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

async function stored(tenant: Tenant, fileName: string, body: Buffer | string, contentType: string) {
  const key = buildCompanyStorageKey({ companyId: tenant.companyId, area: "documents", fileName });
  await getStorageDriver().putObject({ key, body: Buffer.from(body), contentType });
  return key;
}

const add = (id: string, body: unknown) => addDocRoute(request(`/api/claims/${id}/documents`, "POST", body), params(id));
const list = (id: string) => listDocsRoute(request(`/api/claims/${id}/documents`), params(id));
const importEmail = (id: string, body: unknown) => emailRoute(request(`/api/claims/${id}/emails`, "POST", body), params(id));
const setMedia = (id: string, mediaIds: string[]) => mediaRoute(request(`/api/claims/${id}/media`, "PUT", { mediaIds }), params(id));

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

function eml() {
  const boundary = "----roby-boundary";
  return [
    "From: AXA Sinistres <sinistres@axa.test>",
    "To: Garage Alpha <atelier@garage.test>",
    "Subject: Accord de prise en charge SIN-778",
    "Date: Tue, 15 Dec 2026 10:30:00 +0100",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Bonjour, veuillez trouver notre accord ci-joint.",
    `--${boundary}`,
    'Content-Type: application/pdf; name="accord.pdf"',
    'Content-Disposition: attachment; filename="accord.pdf"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("%PDF-1.4 accord").toString("base64"),
    `--${boundary}`,
    'Content-Type: image/png; name="choc.png"',
    'Content-Disposition: attachment; filename="choc.png"',
    "Content-Transfer-Encoding: base64",
    "",
    PNG.toString("base64"),
    `--${boundary}`,
    'Content-Type: application/x-msdownload; name="virus.exe"',
    'Content-Disposition: attachment; filename="virus.exe"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("MZ").toString("base64"),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

beforeAll(async () => {
  await startMongo();
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-claim-docs-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
});
afterAll(async () => {
  await stopMongo();
  await rm(storageDir, { recursive: true, force: true });
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  A = await seedGarageTenant("Garage Alpha");
  B = await seedGarageTenant("Garage Beta");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  clio = String(
    (await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", createdBy: new mongoose.Types.ObjectId(A.admin.id) }))._id
  );
  const order = await createProjectRoute(request("/api/projects", "POST", { name: "Carrosserie", clientId: martin, vehicleId: clio }));
  expect(order.status, JSON.stringify(await order.clone().json())).toBe(201);
  orderId = (await order.json()).item._id;
  const claim = await createRoute(request("/api/claims", "POST", { type: "accident", clientId: martin, vehicleId: clio, projectId: orderId }));
  expect(claim.status, JSON.stringify(await claim.clone().json())).toBe(201);
  claimId = (await claim.json()).item._id;
});

describe("claim documents", () => {
  it("signs an upload, adds the document with its kind and history; refuses a foreign key", async () => {
    const signed = await uploadUrlRoute(request(`/api/claims/${claimId}/documents/upload-url`, "POST", { fileName: "Constat.pdf", mimeType: "application/pdf", size: 1200 }), params(claimId));
    expect(signed.status).toBe(200);
    expect((await signed.json()).item.storageKey).toMatch(new RegExp(`^companies/${String(A.companyId)}/documents/`));

    const key = await stored(A, "constat.pdf", "%PDF-1.4 constat", "application/pdf");
    const added = await add(claimId, { storageKey: key, fileName: "constat.pdf", mimeType: "application/pdf", kind: "accident_report", name: "Constat amiable" });
    expect(added.status, JSON.stringify(await added.clone().json())).toBe(201);
    const item = (await added.json()).item;
    expect(item.documents).toEqual([expect.objectContaining({ kind: "accident_report", source: "upload" })]);
    expect(item.history[0]).toMatchObject({ kind: "document", note: "Constat amiable" });

    const document = await DocumentModel.findOne({ companyId: A.companyId, claimId }).lean<{ category: string; clientId: unknown; projectId: unknown; name: string }>();
    expect(document).toMatchObject({ category: "report", name: "Constat amiable" });
    expect(String(document!.clientId)).toBe(martin);
    expect(String(document!.projectId)).toBe(orderId);

    const listed = await (await list(claimId)).json();
    expect(listed.documents).toEqual([expect.objectContaining({ name: "Constat amiable", kind: "accident_report", downloadUrl: expect.stringMatching(/^\/api\/documents\/.+\/download$/) })]);

    const foreign = await stored(B, "other.pdf", "%PDF-1.4 other", "application/pdf");
    expect((await add(claimId, { storageKey: foreign, kind: "other" })).status).toBe(400);
    expect((await add(claimId, { storageKey: key, kind: "other" })).status).toBe(409);
  });

  it("imports a .eml: correspondence + attachments as documents, refused types skipped, metadata in the history", async () => {
    const key = await stored(A, "accord.eml", eml(), "message/rfc822");
    const response = await importEmail(claimId, { storageKey: key, fileName: "accord.eml" });
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    const body = await response.json();
    expect(body.imported).toEqual({ attachments: 2, skipped: 1 });
    expect(body.item.documents.map((ref: { kind: string; source: string }) => `${ref.kind}:${ref.source}`)).toEqual(["correspondence:email", "correspondence:email", "photo:email"]);
    expect(body.item.history[0]).toMatchObject({
      kind: "email_import",
      note: "Accord de prise en charge SIN-778",
      data: expect.objectContaining({ parsed: true, from: "AXA Sinistres <sinistres@axa.test>", attachments: ["accord.pdf", "choc.png"], skipped: 1 }),
    });
    const names = (await DocumentModel.find({ companyId: A.companyId, claimId }).lean<Array<{ name: string; category: string }>>()).map((doc) => `${doc.name}:${doc.category}`).sort();
    expect(names).toEqual(["accord.eml:admin", "accord.pdf:admin", "choc.png:photo"]);
  });

  it("keeps a .msg as is and refuses other files as e-mails", async () => {
    const msg = await stored(A, "mail.msg", Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), "application/vnd.ms-outlook");
    const kept = await importEmail(claimId, { storageKey: msg, fileName: "mail.msg" });
    expect(kept.status, JSON.stringify(await kept.clone().json())).toBe(201);
    expect((await kept.json()).imported).toEqual({ attachments: 0, skipped: 0 });
    const claim = await InsuranceClaim.findById(claimId).lean<{ history: Array<{ kind: string; data: { parsed: boolean } }> }>();
    expect(claim!.history.at(-1)).toMatchObject({ kind: "email_import", data: { parsed: false } });

    const pdf = await stored(A, "a.pdf", "%PDF", "application/pdf");
    expect((await importEmail(claimId, { storageKey: pdf, fileName: "a.pdf" })).status).toBe(400);
  });

  it("attaches photos of its repair order only; other companies get 404", async () => {
    const own = await ProjectMedia.collection.insertOne({ companyId: A.companyId, projectId: new mongoose.Types.ObjectId(orderId), kind: "photo", deletedAt: null });
    const otherOrder = await Project.create({ companyId: A.companyId, number: "OR-X", name: "x", clientId: martin, createdBy: new mongoose.Types.ObjectId(A.admin.id) });
    const foreign = await ProjectMedia.collection.insertOne({ companyId: A.companyId, projectId: otherOrder._id, kind: "photo", deletedAt: null });

    const ok = await setMedia(claimId, [String(own.insertedId)]);
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect((await ok.json()).item.mediaIds).toEqual([String(own.insertedId)]);
    expect((await setMedia(claimId, [String(foreign.insertedId)])).status).toBe(400);
    expect((await setMedia(claimId, [])).status).toBe(200);

    session.user = B.admin;
    expect((await list(claimId)).status).toBe(404);
    expect((await setMedia(claimId, [])).status).toBe(404);
  });
});

describe("sending to the insurer / expert", () => {
  const send = (id: string, body: unknown) => sendRoute(request(`/api/claims/${id}/send`, "POST", body), params(id));

  async function twoDocuments() {
    const ids: string[] = [];
    for (const [file, kind] of [["devis.pdf", "quotation"], ["photo.png", "photo"]] as const) {
      const key = await stored(A, file, file.endsWith(".png") ? PNG : "%PDF-1.4 devis", file.endsWith(".png") ? "image/png" : "application/pdf");
      const added = await add(claimId, { storageKey: key, fileName: file, mimeType: file.endsWith(".png") ? "image/png" : "application/pdf", kind });
      expect(added.status).toBe(201);
    }
    for (const doc of await DocumentModel.find({ companyId: A.companyId, claimId }).sort({ createdAt: 1 }).lean<Array<{ _id: unknown }>>()) ids.push(String(doc._id));
    return ids;
  }

  it("mails one secure link per document (+ attachments when asked), audited, recorded in the history", async () => {
    const ids = await twoDocuments();
    const response = await send(claimId, { recipient: "insurer", to: ["Sinistres@axa.test", "sinistres@axa.test"], documentIds: ids, message: "Merci pour votre accord.", attach: true, locale: "fr" });
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const body = await response.json();
    expect(body.sent).toEqual({ recipients: 1, documents: 2, attached: true });

    const outbox = getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toEqual(["sinistres@axa.test"]);
    expect(outbox[0].subject).toContain("sinistre");
    expect(outbox[0].text).toContain("Merci pour votre accord.");
    expect((outbox[0].text!.match(/\/share\//g) ?? []).length).toBe(2);
    expect(outbox[0].attachments.map((file) => file.filename).sort()).toEqual(["devis.pdf", "photo.png"]);

    const links = await ShareLink.find({ companyId: A.companyId }).lean<Array<{ resourceType: string; expiresAt: Date }>>();
    expect(links).toHaveLength(2);
    expect(links.every((link) => link.resourceType === "document_version")).toBe(true);
    expect(await AuditLog.countDocuments({ entityType: "shareLink", action: "shared" })).toBe(2);
    expect(body.item.history[0]).toMatchObject({ kind: "sent", note: "sinistres@axa.test", data: expect.objectContaining({ recipient: "insurer", attached: true, to: ["sinistres@axa.test"] }) });
  });

  it("sends links only without attach; refuses documents of another claim and bad addresses; 404 for another company", async () => {
    const ids = await twoDocuments();
    const linksOnly = await send(claimId, { recipient: "expert", to: ["expert@exp.test"], documentIds: [ids[0]], expiresInHours: 72 });
    expect(linksOnly.status).toBe(200);
    expect((await linksOnly.json()).sent.attached).toBe(false);
    expect(getOutbox()[0].attachments).toHaveLength(0);

    const other = await createRoute(request("/api/claims", "POST", { type: "glass", clientId: martin, vehicleId: clio }));
    const otherId = (await other.json()).item._id;
    expect((await send(otherId, { recipient: "other", to: ["x@y.test"], documentIds: [ids[0]] })).status).toBe(400);
    expect((await send(claimId, { recipient: "other", to: ["not-an-email"], documentIds: [ids[0]] })).status).toBe(400);
    expect((await send(claimId, { recipient: "other", to: ["x@y.test"], documentIds: [] })).status).toBe(400);

    session.user = B.admin;
    expect((await send(claimId, { recipient: "other", to: ["x@y.test"], documentIds: [ids[0]] })).status).toBe(404);
    expect(getOutbox()).toHaveLength(1);
  });
});

describe("attachmentFileName", () => {
  it("strips paths and control characters and names unnamed attachments", () => {
    expect(attachmentFileName("../../etc/passwd", "text/plain", 0)).toBe("passwd");
    expect(attachmentFileName("a\u0007b.pdf", "application/pdf", 0)).toBe("ab.pdf");
    expect(attachmentFileName(null, "image/jpeg", 2)).toBe("attachment-3.jpeg");
  });
});
