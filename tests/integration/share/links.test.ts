/**
 * M03/B5: share links through the real route handlers: create per resource type (permissions, visibility, foreign
 * resources 404), token returned once and stored hashed only, public metadata, expiry (fake Date), revoke, the
 * maxDownloads race (20 parallel downloads, max 5 → exactly 5), quote/invoice PDF streaming, email (FR, one message
 * per recipient, token checked), audit of every access, rate limit.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import ShareLink from "@/db/models/ShareLink";
import { DELETE as revokeRoute } from "@/app/api/share-links/[id]/route";
import { POST as emailRoute } from "@/app/api/share-links/[id]/email/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/share-links/route";
import { GET as publicRoute } from "@/app/api/share/[token]/route";
import { GET as downloadRoute } from "@/app/api/share/[token]/download/route";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { hashShareToken } from "@/lib/share/token";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient, makeCompanyProfile, makeDocument, makeInvoice, makeProject, makeQuote, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let secretary: SessionUser;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
const ctx: Record<string, string> = {};

const tokenParams = (token: string) => ({ params: Promise.resolve({ token }) });
const publicRequest = (url: string, ip = "203.0.113.7") =>
  new NextRequest(new URL(url, "http://localhost"), { headers: { "x-forwarded-for": ip, "user-agent": "vitest-agent" } });

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { item?: Record<string, unknown>; items?: Array<Record<string, unknown>> };
}

async function share(body: Record<string, unknown>) {
  return createRoute(request("http://localhost/api/share-links", "POST", body));
}

/** Creates a link as the current session user and returns { id, token }. */
async function newLink(body: Record<string, unknown>): Promise<{ id: string; token: string; url: string }> {
  const response = await share(body);
  expect(response.status).toBe(201);
  const item = (await json(response)).item as { _id: string; url: string };
  return { id: String(item._id), url: item.url, token: item.url.split("/share/")[1] };
}

async function addUser(tenant: Tenant, role: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as "secretary", locale: "fr" });
  tenant.scope.companyUserIds.push(user._id as mongoose.Types.ObjectId);
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId), locale: "fr" };
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-share-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

afterEach(() => vi.useRealTimers());

beforeEach(async () => {
  await clearDb();
  resetMemoryRateLimits();
  clearOutbox();
  A = await seedTenant("Alpha Share");
  B = await seedTenant("Beta Share");
  secretary = await addUser(A, "secretary");
  await makeCompanyProfile({ ownerUserId: A.admin.id, companyId: A.companyId, companyName: "Alpha Share" });
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Share Client" });
  const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "sent", sequence: 1 });
  const invoice = await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, sequence: 1 });
  const hiddenProject = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-S-1" });
  const key = `companies/${String(A.companyId)}/documents/2026/12/share-test-plan.pdf`;
  await getStorageDriver().putObject({ key, body: Buffer.from("%PDF-1.4\n% shared\n%%EOF\n"), contentType: "application/pdf" });
  const document = await makeDocument({ companyId: A.companyId, createdBy: A.admin.id, name: "Plan", versions: [{ storageKey: key, fileName: "plan.pdf", size: 25 }] });
  const hiddenDocument = await makeDocument({ companyId: A.companyId, createdBy: A.admin.id, name: "Hidden", projectId: hiddenProject._id });
  const bClient = await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta Client" });
  const bQuote = await makeQuote({ userId: B.admin.id, companyId: B.companyId, client: bClient, status: "sent", sequence: 1 });
  Object.assign(ctx, {
    quote: String(quote._id),
    invoice: String(invoice._id),
    document: String(document._id),
    version: String((document.versions as Array<{ _id: unknown }>)[0]._id),
    hiddenDocument: String(hiddenDocument._id),
    hiddenVersion: String((hiddenDocument.versions as Array<{ _id: unknown }>)[0]._id),
    bQuote: String(bQuote._id),
  });
  session.user = A.admin;
});

describe("create + list", () => {
  it("returns the URL once, stores only the SHA-256 of the token, audits 'shared'", async () => {
    const { id, token, url } = await newLink({ resourceType: "document_version", resourceId: ctx.document, documentVersionId: ctx.version, maxDownloads: 3, companyId: String(B.companyId), downloadCount: 99 });
    expect(url).toMatch(/\/share\/[A-Za-z0-9_-]{43}$/);
    const raw = await ShareLink.findOne({ _id: id }).lean<Record<string, unknown>>();
    expect(raw?.tokenHash).toBe(hashShareToken(token));
    expect(JSON.stringify(raw)).not.toContain(token);
    expect(String(raw?.companyId)).toBe(String(A.companyId));
    expect(raw?.downloadCount).toBe(0);
    expect(new Date(raw?.expiresAt as Date).getTime() - Date.now()).toBeGreaterThan(167 * 3600_000);
    expect(await AuditLog.countDocuments({ entityType: "shareLink", entityId: id, action: "shared" })).toBe(1);

    const list = await json(await listRoute(request(`http://localhost/api/share-links?resourceType=document_version&resourceId=${ctx.document}`)));
    expect(list.items).toHaveLength(1);
    expect(list.items![0]).toMatchObject({ _id: id, status: "active", maxDownloads: 3, createdByName: A.admin.name });
    expect(JSON.stringify(list)).not.toMatch(/tokenHash|[A-Za-z0-9_-]{43}"/);
  });

  it("checks the resource: another company's quote, an invisible project's document and a missing version → 404", async () => {
    expect((await share({ resourceType: "quote_pdf", resourceId: ctx.bQuote })).status).toBe(404);
    expect((await share({ resourceType: "document_version", resourceId: ctx.document, documentVersionId: String(new mongoose.Types.ObjectId()) })).status).toBe(404);
    const missingVersion = await share({ resourceType: "document_version", resourceId: ctx.document });
    expect(missingVersion.status).toBe(400);
    expect((await json(missingVersion)).fieldErrors).toHaveProperty("documentVersionId");
    expect((await share({ resourceType: "quote_pdf", resourceId: ctx.quote, expiresInHours: 721 })).status).toBe(400);
    session.user = A.technician; // documents:view only → cannot share a document version
    expect((await share({ resourceType: "document_version", resourceId: ctx.document, documentVersionId: ctx.version })).status).toBe(403);
    expect((await share({ resourceType: "invoice_pdf", resourceId: ctx.invoice })).status).toBe(403); // no invoices:view
    session.user = { ...A.technician, role: "standard_user" };
    expect((await share({ resourceType: "document_version", resourceId: ctx.hiddenDocument, documentVersionId: ctx.hiddenVersion })).status).toBe(404);
    expect(await ShareLink.countDocuments({})).toBe(0);
  });
});

describe("public access", () => {
  it("metadata without login: file name, size, company, expiry, remaining downloads; audited with IP and user agent", async () => {
    const { id, token } = await newLink({ resourceType: "document_version", resourceId: ctx.document, documentVersionId: ctx.version, maxDownloads: 2 });
    session.user = null;
    const response = await publicRoute(publicRequest(`http://localhost/api/share/${token}`), tokenParams(token));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const item = (await json(response)).item!;
    expect(item).toEqual({ fileName: "plan.pdf", size: 25, mimeType: "application/pdf", companyName: "Alpha Share", expiresAt: expect.any(String), downloadsRemaining: 2 });
    const audit = await AuditLog.findOne({ entityType: "shareLink", entityId: id, action: "accessed" }).lean<{ ipAddress: string; newValue: { userAgent: string }; source: string }>();
    expect(audit).toMatchObject({ ipAddress: "203.0.113.7", source: "system", newValue: { event: "metadata", userAgent: "vitest-agent" } });
  });

  it("expires: valid at 59 min, 404 after the hour (fake Date)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T10:00:00.000Z"));
    const { token } = await newLink({ resourceType: "quote_pdf", resourceId: ctx.quote, expiresInHours: 1 });
    vi.setSystemTime(new Date("2026-12-01T10:59:00.000Z"));
    expect((await publicRoute(publicRequest(`http://localhost/api/share/${token}`), tokenParams(token))).status).toBe(200);
    vi.setSystemTime(new Date("2026-12-01T11:00:01.000Z"));
    expect((await publicRoute(publicRequest(`http://localhost/api/share/${token}`), tokenParams(token))).status).toBe(404);
    expect((await downloadRoute(publicRequest(`http://localhost/api/share/${token}/download`), tokenParams(token))).status).toBe(404);
  });

  it("revoke works immediately (audited, idempotent); wrong and malformed tokens → 404", async () => {
    const { id, token } = await newLink({ resourceType: "invoice_pdf", resourceId: ctx.invoice });
    expect((await revokeRoute(request("x", "DELETE"), params(id))).status).toBe(200);
    expect((await revokeRoute(request("x", "DELETE"), params(id))).status).toBe(200);
    expect(await AuditLog.countDocuments({ entityType: "shareLink", entityId: id, action: "revoked" })).toBe(1);
    expect((await publicRoute(publicRequest("x"), tokenParams(token))).status).toBe(404);
    for (const bad of [`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, "short", "%24where"]) {
      expect((await publicRoute(publicRequest("x"), tokenParams(bad))).status).toBe(404);
    }
    session.user = B.admin;
    expect((await revokeRoute(request("x", "DELETE"), params(id))).status).toBe(404);
  });

  it("maxDownloads race: 20 parallel downloads of a max-5 link → exactly 5 succeed", async () => {
    const { id, token } = await newLink({ resourceType: "document_version", resourceId: ctx.document, documentVersionId: ctx.version, maxDownloads: 5 });
    const statuses = await Promise.all(
      Array.from({ length: 20 }, (_, index) => downloadRoute(publicRequest("x", `198.51.100.${index + 1}`), tokenParams(token)).then((response) => response.status))
    );
    expect(statuses.filter((status) => status === 302)).toHaveLength(5);
    expect(statuses.filter((status) => status === 404)).toHaveLength(15);
    const raw = await ShareLink.findOne({ _id: id }).lean<{ downloadCount: number }>();
    expect(raw?.downloadCount).toBe(5);
    expect(await AuditLog.countDocuments({ entityType: "shareLink", entityId: id, action: "accessed", "newValue.event": "download" })).toBe(5);
    expect((await publicRoute(publicRequest("x"), tokenParams(token))).status).toBe(404);
  });

  it("document download → 302 to a ≤ 300 s presigned URL; quote and invoice links stream a generated PDF", async () => {
    const doc = await newLink({ resourceType: "document_version", resourceId: ctx.document, documentVersionId: ctx.version });
    const before = Math.floor(Date.now() / 1000);
    const redirect = await downloadRoute(publicRequest("x"), tokenParams(doc.token));
    expect(redirect.status).toBe(302);
    expect(Number(new URL(redirect.headers.get("location")!).searchParams.get("expires")) - before).toBeLessThanOrEqual(301);

    for (const body of [{ resourceType: "quote_pdf", resourceId: ctx.quote }, { resourceType: "invoice_pdf", resourceId: ctx.invoice }]) {
      const link = await newLink(body);
      const pdf = await downloadRoute(publicRequest("x"), tokenParams(link.token));
      expect(pdf.status).toBe(200);
      expect(pdf.headers.get("content-type")).toBe("application/pdf");
      expect(pdf.headers.get("content-disposition")).toMatch(/^attachment; filename=".+\.pdf"/);
      expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  it("a deleted document or a suspended company → 404", async () => {
    const { token } = await newLink({ resourceType: "document_version", resourceId: ctx.document, documentVersionId: ctx.version });
    await mongoose.model("Document").updateOne({ _id: ctx.document }, { $set: { deletedAt: new Date() } });
    expect((await publicRoute(publicRequest("x"), tokenParams(token))).status).toBe(404);
    const quoteLink = await newLink({ resourceType: "quote_pdf", resourceId: ctx.quote });
    await mongoose.model("Company").updateOne({ _id: A.companyId }, { $set: { status: "suspended" } });
    expect((await publicRoute(publicRequest("x"), tokenParams(quoteLink.token))).status).toBe(404);
  });

  it("rate limit: the 31st request from one IP within 10 minutes → 429; another IP is not limited", async () => {
    const { token } = await newLink({ resourceType: "quote_pdf", resourceId: ctx.quote });
    for (let index = 0; index < 30; index += 1) {
      expect((await publicRoute(publicRequest("x", "192.0.2.10"), tokenParams(token))).status).toBe(200);
    }
    const limited = await publicRoute(publicRequest("x", "192.0.2.10"), tokenParams(token));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await downloadRoute(publicRequest("x", "192.0.2.10"), tokenParams(token))).status).toBe(429);
    expect((await publicRoute(publicRequest("x", "192.0.2.11"), tokenParams(token))).status).toBe(200);
  });
});

describe("email", () => {
  it("sends one FR email per recipient with the link (audited); a wrong token → 400; an inactive link → 409", async () => {
    session.user = secretary;
    const { id, token, url } = await newLink({ resourceType: "quote_pdf", resourceId: ctx.quote });
    const sent = await emailRoute(request("x", "POST", { to: ["a@example.test", "B@example.test", "a@example.test"], message: "Voici le devis.", token }), params(id));
    expect(sent.status).toBe(200);
    expect((await json(sent)).item).toEqual({ sent: 2 });
    const outbox = getOutbox();
    expect(outbox.map((message) => message.to).sort()).toEqual([["a@example.test"], ["b@example.test"]]);
    expect(outbox[0].subject).toMatch(/a partagé/);
    expect(outbox[0].text).toContain(url);
    expect(outbox[0].text).toContain("Voici le devis.");
    const audit = await AuditLog.findOne({ entityType: "shareLink", entityId: id, action: "emailed" }).lean<{ newValue: { recipients: string[] } }>();
    expect(audit?.newValue.recipients).toEqual(["a@example.test", "b@example.test"]);

    const other = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    const wrong = await emailRoute(request("x", "POST", { to: ["c@example.test"], token: other }), params(id));
    expect(wrong.status).toBe(400);
    await revokeRoute(request("x", "DELETE"), params(id));
    expect((await emailRoute(request("x", "POST", { to: ["c@example.test"], token }), params(id))).status).toBe(409);
    const tooMany = await emailRoute(request("x", "POST", { to: Array.from({ length: 11 }, (_, i) => `r${i}@example.test`), token }), params(id));
    expect((await json(tooMany)).fieldErrors).toHaveProperty("to");
    expect(getOutbox()).toHaveLength(2);
  });
});
