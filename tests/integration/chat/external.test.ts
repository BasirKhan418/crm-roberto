/**
 * M06/B6 (T2/T4): external participants and the public portal through the real route handlers.
 * Internal: invite (raw token only in the email + returned once, SHA-256 stored, clientId/supplierId of the company),
 * list (never tokenHash), PATCH permissions, revoke (409 twice), renew (old token 404 at once, revoked re-enabled).
 * Public (NO session: the mocked session is set to another company's admin to prove it is never read): only external,
 * non-archived member threads; internal / other project / other company threads → 404; display names only (no
 * internal email, phone or user id); canPost / canUpload; voice/video refused; attachments and shared media
 * (sharedExternally + canSeeSharedMedia + referenced) → 302; revoked / expired / suspended / construction off → 404;
 * 60 req/min per token and 20 posts/min per IP → 429; lastSeenAt at most once per 5 minutes.
 */
import { createHash } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as filesRoute } from "@/app/api/external/[token]/files/[messageId]/[index]/route";
import { GET as mediaRoute } from "@/app/api/external/[token]/media/[mediaId]/route";
import { GET as portalRoute } from "@/app/api/external/[token]/route";
import { GET as externalListRoute, POST as externalPostRoute } from "@/app/api/external/[token]/threads/[threadId]/messages/route";
import { POST as externalPresignRoute } from "@/app/api/external/[token]/threads/[threadId]/upload-presign/route";
import { POST as renewRoute } from "@/app/api/projects/[id]/external-participants/[participantId]/renew/route";
import { POST as revokeRoute } from "@/app/api/projects/[id]/external-participants/[participantId]/revoke/route";
import { PATCH as patchParticipantRoute } from "@/app/api/projects/[id]/external-participants/[participantId]/route";
import { GET as listParticipantsRoute, POST as inviteRoute } from "@/app/api/projects/[id]/external-participants/route";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import Notification from "@/db/models/Notification";
import ProjectThread from "@/db/models/ProjectThread";
import { sendExternalInviteEmail } from "@/lib/email";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { getOutbox } from "@/lib/testing/outbox";
import { makeProjectMedia, makeProjectMessage, makeSupplier } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { ctxOf, json, participant, request, seedChatTenant, session, setFlags, thread, uploadChat, type ChatTenant } from "./helpers";

// The real email function, wrapped so one test can make the invitation email fail.
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  return { ...actual, sendExternalInviteEmail: vi.fn(actual.sendExternalInviteEmail) };
});

vi.mock("@/utils/middlewares/useMe", async () => {
  const { session: current } = await import("./helpers");
  const getMe = async () => (current.user ? { success: true, message: "ok", user: current.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: ChatTenant;
let B: ChatTenant;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
const pdf = Buffer.from("%PDF-1.4\n% external\n%%EOF\n");

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const tokenOf = (inviteUrl: string) => inviteUrl.split("/external/")[1];
const extUrl = (token: string, rest = "") => `http://localhost/api/external/${token}${rest}`;

const portal = (token: string) => portalRoute(request(extUrl(token)), ctxOf({ token }));
const messages = (token: string, threadId: string, query = "") => externalListRoute(request(extUrl(token, `/threads/${threadId}/messages${query}`)), ctxOf({ token, threadId }));
const say = (token: string, threadId: string, body: unknown, ip = "203.0.113.10") => externalPostRoute(request(extUrl(token, `/threads/${threadId}/messages`), "POST", body, { "x-forwarded-for": ip }), ctxOf({ token, threadId }));
const presign = (token: string, threadId: string, body: unknown) => externalPresignRoute(request(extUrl(token, `/threads/${threadId}/upload-presign`), "POST", body), ctxOf({ token, threadId }));
const file = (token: string, messageId: string, index = "0") => filesRoute(request(extUrl(token, `/files/${messageId}/${index}`)), ctxOf({ token, messageId, index }));
const media = (token: string, mediaId: string, query = "") => mediaRoute(request(extUrl(token, `/media/${mediaId}${query}`)), ctxOf({ token, mediaId }));

const internalBase = (tenant: ChatTenant) => `http://localhost/api/projects/${tenant.projectId}/external-participants`;
const invite = (tenant: ChatTenant, body: unknown) => inviteRoute(request(internalBase(tenant), "POST", body), ctxOf({ id: tenant.projectId }));
const listParticipants = (tenant: ChatTenant) => listParticipantsRoute(request(internalBase(tenant)), ctxOf({ id: tenant.projectId }));
const patchParticipant = (tenant: ChatTenant, participantId: string, body: unknown) => patchParticipantRoute(request(`${internalBase(tenant)}/${participantId}`, "PATCH", body), ctxOf({ id: tenant.projectId, participantId }));
const revoke = (tenant: ChatTenant, participantId: string) => revokeRoute(request(`${internalBase(tenant)}/${participantId}/revoke`, "POST"), ctxOf({ id: tenant.projectId, participantId }));
const renew = (tenant: ChatTenant, participantId: string) => renewRoute(request(`${internalBase(tenant)}/${participantId}/renew`, "POST"), ctxOf({ id: tenant.projectId, participantId }));

function deepKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => deepKeys(item, out));
  else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) out.push(key, ...deepKeys(child));
  return out;
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-chat-external-"));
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
  resetMemoryRateLimits();
  A = await seedChatTenant("Alpha");
  B = await seedChatTenant("Beta");
  session.user = A.users.manager;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("internal: invite, list, permissions, revoke, renew", () => {
  it("invites: 201, the link is emailed and returned once, only the SHA-256 is stored, audited", async () => {
    const supplier = await makeSupplier({ userId: A.users.manager.id, companyId: A.companyId, fullName: "Supplier SA" });
    const response = await invite(A, { role: "supplier", name: "Jean Fournisseur", email: "Jean@Supplier.test", phone: "+352 621 000 000", supplierId: String(supplier._id), permissions: { canUpload: false }, tokenHash: "x", companyId: String(B.companyId) });
    expect(response.status).toBe(201);
    const body = await json(response);
    expect(body.emailSent).toBe(true);
    const inviteUrl = String(body.inviteUrl);
    const token = tokenOf(inviteUrl);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.item).toMatchObject({ role: "supplier", name: "Jean Fournisseur", email: "jean@supplier.test", supplierId: String(supplier._id), clientId: null, status: "active", revokedAt: null, permissions: { canPost: true, canUpload: false, canSeeSharedMedia: true } });
    expect(deepKeys(body.item)).not.toContain("tokenHash");
    const stored = await ExternalParticipant.findOne({ _id: body.item!._id }).lean<{ tokenHash: string; companyId: unknown; tokenExpiresAt: Date }>();
    expect(stored?.tokenHash).toBe(sha(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(String(stored?.companyId)).toBe(String(A.companyId));
    expect(stored!.tokenExpiresAt.getTime() - Date.now()).toBeGreaterThan(89 * 86_400_000);
    const mail = getOutbox().find((row) => row.to.includes("jean@supplier.test"))!;
    expect(mail.subject).toBe("Alpha invites you to follow the project Alpha Site");
    expect(mail.text).toContain(`/external/${token}`);
    expect(await AuditLog.countDocuments({ companyId: A.companyId, entityId: A.projectId, action: "created", fieldName: `externalParticipant:${String(body.item!._id)}` })).toBe(1);
  });

  it("a failed invitation email keeps the participant: emailSent false, the link is still returned once", async () => {
    vi.mocked(sendExternalInviteEmail).mockRejectedValueOnce(new Error("SMTP down"));
    const response = await invite(A, { role: "customer", name: "No Mail", email: "nomail@client.test" });
    expect(response.status).toBe(201);
    const body = await json(response);
    expect(body.emailSent).toBe(false);
    const token = tokenOf(String(body.inviteUrl));
    expect((await portal(token)).status).toBe(200);
    expect(getOutbox().filter((mail) => mail.to.includes("nomail@client.test"))).toHaveLength(0);
  });

  it("400: clientId / supplierId of another company, invalid role / email", async () => {
    const betaSupplier = await makeSupplier({ userId: B.users.manager.id, companyId: B.companyId });
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ role: "customer", name: "X", email: "x@x.test", clientId: B.clientId }, "clientId"],
      [{ role: "customer", name: "X", email: "x@x.test", supplierId: String(betaSupplier._id) }, "supplierId"],
      [{ role: "boss", name: "X", email: "x@x.test" }, "role"],
      [{ role: "customer", name: "X", email: "nope" }, "email"],
      [{ role: "customer", name: " ", email: "x@x.test" }, "name"],
    ];
    for (const [body, field] of cases) {
      const response = await invite(A, body);
      expect(response.status, field).toBe(400);
      expect((await json(response)).fieldErrors).toHaveProperty(field);
    }
    expect((await invite(A, { role: "customer", name: "Own client", email: "c@c.test", clientId: A.clientId })).status).toBe(201);
  });

  it("projectChat:manage only for invite / patch / revoke / renew; view roles may list", async () => {
    const guest = await participant(A);
    for (const role of ["standard_user", "secretary", "technician", "read_only"] as const) {
      session.user = A.users[role];
      expect((await invite(A, { role: "customer", name: "X", email: "x@x.test" })).status, role).toBe(403);
      expect((await patchParticipant(A, guest.id, { permissions: { canPost: false } })).status, role).toBe(403);
      expect((await revoke(A, guest.id)).status, role).toBe(403);
      expect((await renew(A, guest.id)).status, role).toBe(403);
    }
    session.user = A.users.secretary;
    const listed = await json(await listParticipants(A));
    expect(listed.items!.map((row) => row._id)).toEqual([guest.id]);
    expect(deepKeys(listed.items)).not.toContain("tokenHash");
    expect(listed.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
  });

  it("PATCH permissions; revoke (409 twice); renew → new token, old token 404 at once, revoked re-enabled", async () => {
    const created = await json(await invite(A, { role: "customer", name: "Client", email: "client@renew.test" }));
    const id = String(created.item!._id);
    const oldToken = tokenOf(String(created.inviteUrl));
    expect((await portal(oldToken)).status).toBe(200);

    const patched = await json(await patchParticipant(A, id, { permissions: { canPost: false } }));
    expect(patched.item!.permissions).toEqual({ canPost: false, canUpload: true, canSeeSharedMedia: true });

    expect((await revoke(A, id)).status).toBe(200);
    expect((await portal(oldToken)).status).toBe(404);
    expect((await revoke(A, id)).status).toBe(409);

    const renewed = await json(await renew(A, id));
    const newToken = tokenOf(String(renewed.inviteUrl));
    expect(newToken).not.toBe(oldToken);
    expect(renewed.item).toMatchObject({ status: "active", revokedAt: null });
    expect((await portal(oldToken)).status).toBe(404);
    expect((await portal(newToken)).status).toBe(200);
    expect(getOutbox().filter((mail) => mail.to.includes("client@renew.test"))).toHaveLength(2);
  });

  it("another company's participant or project → 404", async () => {
    const betaGuest = await participant(B);
    expect((await patchParticipant(A, betaGuest.id, { permissions: { canPost: false } })).status).toBe(404);
    expect((await revoke(A, betaGuest.id)).status).toBe(404);
    expect((await renew(A, betaGuest.id)).status).toBe(404);
    const otherProject = await participant(A, { projectId: A.otherProjectId });
    expect((await revoke(A, otherProject.id)).status).toBe(404);
    expect((await listParticipantsRoute(request(internalBase(B)), ctxOf({ id: B.projectId }))).status).toBe(404);
  });
});

describe("public portal", () => {
  async function portalSetup() {
    const guest = await participant(A);
    const external = await thread(A, "external", { title: "Client follow-up", externalParticipantIds: [guest.row._id] });
    const otherExternal = await thread(A, "external", { title: "Not mine" });
    const archived = await thread(A, "external", { title: "Archived", externalParticipantIds: [guest.row._id] });
    await ProjectThread.updateOne({ _id: archived._id }, { $set: { archivedAt: new Date() } });
    const internal = await thread(A, "internal", { title: "Team", externalParticipantIds: [] });
    // Even a (corrupted) internal thread listing the participant is never exposed.
    await ProjectThread.updateOne({ _id: internal._id }, { $set: { externalParticipantIds: [guest.row._id] } });
    return { guest, external: String(external._id), otherExternal: String(otherExternal._id), archived: String(archived._id), internal: String(internal._id) };
  }

  it("never reads the session: the company comes from the token only", async () => {
    session.user = B.users.administrator;
    const { guest } = await portalSetup();
    const body = await json(await portal(guest.token));
    expect(body.item!.company).toEqual({ name: "Alpha" });
  });

  it("lists only external, non-archived threads listing the participant; project name + city only", async () => {
    const { guest, external } = await portalSetup();
    const response = await portal(guest.token);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const item = (await json(response)).item!;
    expect(item.project).toEqual({ name: "Alpha Site", city: "Luxembourg" });
    expect(item.participant).toMatchObject({ name: guest.row.name, role: "customer", permissions: { canPost: true, canUpload: true, canSeeSharedMedia: true } });
    expect((item.threads as Array<{ _id: string; title: string }>).map((row) => [row._id, row.title])).toEqual([[external, "Client follow-up"]]);
  });

  it("internal, archived, someone else's, another project's and another company's threads → 404", async () => {
    const { guest, internal, archived, otherExternal } = await portalSetup();
    const betaThread = await thread(B, "external");
    const otherProjectThread = await thread(A, "external", { projectId: A.otherProjectId, externalParticipantIds: [guest.row._id] });
    for (const threadId of [internal, archived, otherExternal, String(betaThread._id), String(otherProjectThread._id), "nope"]) {
      expect((await messages(guest.token, threadId)).status, threadId).toBe(404);
      expect((await say(guest.token, threadId, { body: "x" })).status, threadId).toBe(404);
      expect((await presign(guest.token, threadId, { fileName: "a.pdf", mimeType: "application/pdf", size: 10 })).status, threadId).toBe(404);
    }
    const internalMessage = await makeProjectMessage({ companyId: A.companyId, projectId: A.projectId, threadId: internal, body: "secret", author: { type: "user", userId: A.users.manager.id, displayName: "M" }, attachments: [{ storageKey: "companies/x/chat/y/z.pdf", originalName: "z.pdf", mimeType: "application/pdf", sizeBytes: 1 }] });
    expect((await file(guest.token, String(internalMessage._id))).status).toBe(404);
  });

  it("messages show display names only (no internal email, phone or user id); posts notify internal members, no digest", async () => {
    const { guest, external } = await portalSetup();
    await makeProjectMessage({ companyId: A.companyId, projectId: A.projectId, threadId: external, body: "Hello from the team", author: { type: "user", userId: A.users.manager.id, displayName: A.users.manager.name } });
    const posted = await say(guest.token, external, { body: "Thanks!", author: { type: "user", userId: A.users.manager.id }, kind: "text" });
    expect(posted.status).toBe(201);
    expect((await json(posted)).item).toMatchObject({ body: "Thanks!", kind: "text", author: { type: "external", displayName: guest.row.name, isMe: true } });
    const page = await json(await messages(guest.token, external));
    expect(page.items!.map((row) => [(row.author as { displayName: string }).displayName, row.body])).toEqual([
      [A.users.manager.name, "Hello from the team"],
      [guest.row.name, "Thanks!"],
    ]);
    const text = JSON.stringify(page);
    expect(text).not.toContain(A.users.manager.email);
    expect(text).not.toContain(A.users.manager.id);
    expect(deepKeys(page)).not.toContain("userId");
    expect(deepKeys(page)).not.toContain("storageKey");
    const notified = await Notification.find({ companyId: A.companyId, type: "project_message" }).lean<Array<{ userId: unknown }>>();
    expect(notified.map((row) => String(row.userId))).toContain(A.users.manager.id);
    expect(getOutbox().filter((mail) => mail.to.includes(guest.row.email))).toHaveLength(0);
  });

  it("canPost=false → 403; voice / video kinds → 400; mediaIds ignored", async () => {
    const { guest, external } = await portalSetup();
    for (const kind of ["voice", "video"]) {
      const response = await say(guest.token, external, { kind, body: "x", attachments: [] });
      expect(response.status).toBe(400);
      expect((await json(response)).fieldErrors).toHaveProperty("kind");
    }
    const shared = await makeProjectMedia({ companyId: A.companyId, projectId: A.projectId, uploadedBy: A.users.manager.id, sharedExternally: true });
    const ignored = await json(await say(guest.token, external, { body: "with media", mediaIds: [String(shared._id)] }));
    expect(ignored.item!.media).toEqual([]);
    await ExternalParticipant.updateOne({ _id: guest.row._id }, { $set: { "permissions.canPost": false } });
    const refused = await say(guest.token, external, { body: "x" });
    expect(refused.status).toBe(403);
    expect((await json(refused)).message).toBe("__i18n__:external.postingDisabled");
  });

  it("uploads a file (canUpload) and downloads it; audio refused at presign; canUpload=false → 403", async () => {
    const { guest, external } = await portalSetup();
    const signed = await presign(guest.token, external, { fileName: "Plan.pdf", mimeType: "application/pdf", size: pdf.length });
    expect(signed.status).toBe(200);
    const storageKey = ((await json(signed)).item as { storageKey: string }).storageKey;
    expect(storageKey.startsWith(`companies/${String(A.companyId)}/chat/${external}/`)).toBe(true);
    const audio = await presign(guest.token, external, { fileName: "v.webm", mimeType: "audio/webm", size: 10 });
    expect(audio.status).toBe(400);
    expect((await json(audio)).fieldErrors).toHaveProperty("mimeType");
    const key = await uploadChat(A, external, "plan.pdf", pdf, "application/pdf");
    const posted = await say(guest.token, external, { kind: "file", body: "", attachments: [{ storageKey: key, originalName: "plan.pdf", mimeType: "application/pdf" }] });
    expect(posted.status).toBe(201);
    const messageId = String((await json(posted)).item!._id);
    const downloaded = await file(guest.token, messageId);
    expect(downloaded.status).toBe(302);
    expect((await file(guest.token, messageId, "1")).status).toBe(404);
    await ExternalParticipant.updateOne({ _id: guest.row._id }, { $set: { "permissions.canUpload": false } });
    expect((await presign(guest.token, external, { fileName: "a.pdf", mimeType: "application/pdf", size: 10 })).status).toBe(403);
    const second = await uploadChat(A, external, "b.pdf", pdf, "application/pdf");
    expect((await say(guest.token, external, { kind: "file", body: "", attachments: [{ storageKey: second, originalName: "b.pdf", mimeType: "application/pdf" }] })).status).toBe(403);
  });

  it("shared media: only sharedExternally + canSeeSharedMedia + referenced in their thread; processed copy, never the original", async () => {
    const { guest, external, otherExternal } = await portalSetup();
    const keys = (label: string) => ({ storageKey: `companies/${String(A.companyId)}/media/${A.projectId}/${label}/original.jpg` });
    const photo = (label: string, sharedExternally: boolean) =>
      makeProjectMedia({ companyId: A.companyId, projectId: A.projectId, uploadedBy: A.users.manager.id, sharedExternally, title: label, original: keys(label), display: { storageKey: `companies/${String(A.companyId)}/media/${A.projectId}/${label}/display.jpg` }, thumbnail: { storageKey: `companies/${String(A.companyId)}/media/${A.projectId}/${label}/thumb.jpg` } });
    const shared = await photo("shared", true);
    const notShared = await photo("private", false);
    const sharedElsewhere = await photo("elsewhere", true);
    const unreferenced = await photo("unreferenced", true);
    await makeProjectMessage({ companyId: A.companyId, projectId: A.projectId, threadId: external, body: "Photos", author: { type: "user", userId: A.users.manager.id, displayName: "M" }, mediaIds: [shared._id, notShared._id] });
    await makeProjectMessage({ companyId: A.companyId, projectId: A.projectId, threadId: otherExternal, body: "Other", author: { type: "user", userId: A.users.manager.id, displayName: "M" }, mediaIds: [sharedElsewhere._id] });

    const page = await json(await messages(guest.token, external));
    expect(page.items![0].media).toEqual([{ _id: String(shared._id), title: "shared", kind: "photo" }]);
    const ok = await media(guest.token, String(shared._id));
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toContain("/shared/display.jpg");
    expect((await media(guest.token, String(shared._id), "?variant=thumb")).headers.get("location")).toContain("/shared/thumb.jpg");
    for (const row of [notShared, sharedElsewhere, unreferenced]) expect((await media(guest.token, String(row._id))).status).toBe(404);
    const betaMedia = await makeProjectMedia({ companyId: B.companyId, projectId: B.projectId, uploadedBy: B.users.manager.id, sharedExternally: true });
    expect((await media(guest.token, String(betaMedia._id))).status).toBe(404);

    await ExternalParticipant.updateOne({ _id: guest.row._id }, { $set: { "permissions.canSeeSharedMedia": false } });
    expect((await media(guest.token, String(shared._id))).status).toBe(404);
    expect((await json(await messages(guest.token, external))).items![0].media).toEqual([]);
  });

  it("revoked, expired, unknown or malformed tokens, a suspended company and construction off → neutral 404 everywhere", async () => {
    const { guest, external } = await portalSetup();
    const revoked = await participant(A, { revokedAt: new Date(Date.now() - 1000) });
    const expired = await participant(A, { tokenExpiresAt: new Date(Date.now() - 1000) });
    await ProjectThread.updateOne({ _id: external }, { $addToSet: { externalParticipantIds: { $each: [revoked.row._id, expired.row._id] } } });
    const calls = (token: string) => [portal(token), messages(token, external), say(token, external, { body: "x" }), presign(token, external, { fileName: "a.pdf", mimeType: "application/pdf", size: 1 }), file(token, "64b0000000000000000000ff"), media(token, "64b0000000000000000000ff")];
    for (const token of [revoked.token, expired.token, "A".repeat(43), "short", '{"$gt":""}']) {
      for (const response of await Promise.all(calls(token))) {
        expect(response.status, token).toBe(404);
        expect((await json(response)).message).toBe("__i18n__:external.linkInvalid");
      }
    }
    await setFlags(A.companyId, { construction: false });
    expect((await portal(guest.token)).status).toBe(404);
    await setFlags(A.companyId, { construction: true });
    await Company.updateOne({ _id: A.companyId }, { $set: { status: "suspended" } });
    expect((await portal(guest.token)).status).toBe(404);
  });

  it("an Alpha token never reaches Beta and a Beta token never reaches Alpha", async () => {
    const alphaGuest = await participant(A);
    const betaGuest = await participant(B);
    const alphaThread = await thread(A, "external", { externalParticipantIds: [alphaGuest.row._id] });
    const betaThread = await thread(B, "external", { externalParticipantIds: [betaGuest.row._id] });
    expect((await messages(alphaGuest.token, String(betaThread._id))).status).toBe(404);
    expect((await messages(betaGuest.token, String(alphaThread._id))).status).toBe(404);
    expect((await messages(betaGuest.token, String(betaThread._id))).status).toBe(200);
  });
});

describe("rate limits + lastSeenAt", () => {
  it("60 requests / minute per token → the 61st is 429 with Retry-After; another token is unaffected", async () => {
    const guest = await participant(A);
    const other = await participant(A);
    for (let index = 0; index < 60; index += 1) expect((await portal(guest.token)).status).toBe(200);
    const limited = await portal(guest.token);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await json(limited)).message).toBe("__i18n__:external.tooManyRequests");
    expect((await portal(other.token)).status).toBe(200);
  });

  it("an unknown token is rate limited too (no free enumeration)", async () => {
    const unknown = "Z".repeat(43);
    for (let index = 0; index < 60; index += 1) expect((await portal(unknown)).status).toBe(404);
    expect((await portal(unknown)).status).toBe(429);
  });

  it("20 message posts / minute per IP across tokens → 429; another IP is unaffected", async () => {
    const first = await participant(A);
    const second = await participant(A);
    const shared = await thread(A, "external", { externalParticipantIds: [first.row._id, second.row._id] });
    for (let index = 0; index < 20; index += 1) {
      const token = index % 2 === 0 ? first.token : second.token;
      expect((await say(token, String(shared._id), { body: `m${index}` }, "198.51.100.7")).status).toBe(201);
    }
    expect((await say(first.token, String(shared._id), { body: "one too many" }, "198.51.100.7")).status).toBe(429);
    expect((await say(first.token, String(shared._id), { body: "other ip" }, "198.51.100.8")).status).toBe(201);
  });

  it("lastSeenAt is written at most once per 5 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T09:00:00.000Z"));
    const guest = await participant(A);
    const seen = async () => (await ExternalParticipant.findOne({ _id: guest.row._id }).lean<{ lastSeenAt: Date | null }>())?.lastSeenAt?.toISOString() ?? null;
    await portal(guest.token);
    expect(await seen()).toBe("2026-12-02T09:00:00.000Z");
    vi.setSystemTime(new Date("2026-12-02T09:04:59.000Z"));
    await portal(guest.token);
    expect(await seen()).toBe("2026-12-02T09:00:00.000Z");
    vi.setSystemTime(new Date("2026-12-02T09:05:00.000Z"));
    await portal(guest.token);
    expect(await seen()).toBe("2026-12-02T09:05:00.000Z");
  });
});
