/**
 * M07/B6 (T2/T4): remote acceptance of a completion report through the real route handlers.
 * send-remote (manager only, token 32 bytes emailed + returned once, only its SHA-256 stored, expiry from the billing
 * settings, content frozen, resend replaces the link), the public routes with NO session (the mocked session is set to
 * ANOTHER company's administrator to prove it is never read): GET (report data + preview PDF URL ≤ 300 s, no ids,
 * emails, storage keys or internal fields; no money when hideAmountsOnCompletion), sign (customer reservations
 * appended and marked, archives, copy email), refuse (one-time, managers notified), 409 reuse after a decision,
 * 410 expired / replaced, 404 unknown / suspended / construction off, 400 invalid signature, 429 rate limits,
 * concurrent remote + on-site signatures (one wins), mass assignment ignored.
 */
import { createHash } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as newVersionRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/new-version/route";
import { PATCH as patchRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/route";
import { POST as sendRemoteRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/send-remote/route";
import { POST as signOnsiteRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/sign-onsite/route";
import { POST as createRoute } from "@/app/api/projects/[id]/completion-reports/route";
import { POST as publicRefuseRoute } from "@/app/api/public/completion/[token]/refuse/route";
import { GET as publicPreviewRoute } from "@/app/api/public/completion/[token]/preview/route";
import { GET as publicGetRoute } from "@/app/api/public/completion/[token]/route";
import { POST as publicSignRoute } from "@/app/api/public/completion/[token]/sign/route";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompletionReport from "@/db/models/CompletionReport";
import DocumentModel from "@/db/models/Document";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import { completionFinalizeHooks } from "@/db/repository/completion-report";
import { createI18nKey } from "@/lib/i18n/messages";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { BLANK_SIGNATURE_DATA_URL, SIGNATURE_DATA_URL } from "@/tests/fixtures/signatures/signature";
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
const DAY_MS = 24 * 60 * 60 * 1000;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

const base = (tenant: CompletionTenant) => `http://localhost/api/projects/${tenant.projectId}/completion-reports`;
const pub = (token: string, rest = "") => `http://localhost/api/public/completion/${token}${rest}`;
const publicGet = (token: string) => publicGetRoute(request(pub(token)), ctxOf({ token }));
const publicPreview = (token: string) => publicPreviewRoute(request(pub(token, "/preview")), ctxOf({ token }));
const publicSign = (token: string, body: unknown, ip = "203.0.113.20") => publicSignRoute(request(pub(token, "/sign"), "POST", body, { "x-forwarded-for": ip, "user-agent": "CustomerPhone/1.0" }), ctxOf({ token }));
const publicRefuse = (token: string, body: unknown, ip = "203.0.113.21") => publicRefuseRoute(request(pub(token, "/refuse"), "POST", body, { "x-forwarded-for": ip }), ctxOf({ token }));
const sendRemote = (tenant: CompletionTenant, reportId: string, body: unknown = {}) => sendRemoteRoute(request(`${base(tenant)}/${reportId}/send-remote`, "POST", body), ctxOf({ id: tenant.projectId, reportId }));
const patch = (tenant: CompletionTenant, reportId: string, body: unknown) => patchRoute(request(`${base(tenant)}/${reportId}`, "PATCH", body), ctxOf({ id: tenant.projectId, reportId }));
const newVersion = (tenant: CompletionTenant, reportId: string) => newVersionRoute(request(`${base(tenant)}/${reportId}/new-version`, "POST"), ctxOf({ id: tenant.projectId, reportId }));
const signOnsite = (tenant: CompletionTenant, reportId: string) =>
  signOnsiteRoute(request(`${base(tenant)}/${reportId}/sign-onsite`, "POST", { signerName: "On site", signatureDataUrl: SIGNATURE_DATA_URL }), ctxOf({ id: tenant.projectId, reportId }));

const signBody = (extra: Record<string, unknown> = {}) => ({ signerName: "Paul Client", signatureDataUrl: SIGNATURE_DATA_URL, ...extra });
const tokenOf = (link: string) => link.split("/completion/")[1];

/** A draft of A (with one company reservation), sent: returns the report id and the raw token from the email. */
async function sentReport(tenant: CompletionTenant = A, body: unknown = {}) {
  session.user = tenant.users.manager;
  const created = await createRoute(request(base(tenant), "POST", {}), ctxOf({ id: tenant.projectId }));
  const reportId = String((await json(created)).item!._id);
  await patch(tenant, reportId, { reservations: [{ description: "Plinthe à fixer" }], customerComments: "Prévu" });
  const response = await sendRemote(tenant, reportId, body);
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  const result = await json(response);
  const mail = getOutbox().at(-1)!;
  const token = tokenOf(String(result.link));
  expect(mail.text).toContain(`/completion/${token}`);
  // The public routes never read the session: point it at ANOTHER company's administrator.
  session.user = (tenant === A ? B : A).users.administrator;
  return { reportId, token, result };
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-completion-remote-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
  await Promise.all([CompletionReport.init(), DocumentModel.init()]);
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
  resetMemoryRateLimits();
  A = await seedCompletionTenant("Alpha");
  B = await seedCompletionTenant("Beta");
  session.user = A.users.manager;
});

afterEach(() => {
  completionFinalizeHooks.beforeClaim = null;
  vi.useRealTimers();
});

describe("send-remote", () => {
  it("sends: status sent, token emailed to the client and returned once, only its SHA-256 stored, expiry = completionLinkValidityDays, preview PDF stored, audited", async () => {
    await setBilling(A.companyId, { completionLinkValidityDays: 5 });
    const before = Date.now();
    const { reportId, token, result } = await sentReport(A, { message: "Merci de signer", status: "signed", signature: { tokenHash: "x" } });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.emailSent).toBe(true);
    expect(result.item).toMatchObject({ status: "sent", sentTo: [A.clientEmail] });
    expect(deepKeys(result.item)).not.toContain("tokenHash");
    const stored = await CompletionReport.findOne({ _id: reportId }).lean<{ status: string; signature: { tokenHash: string; tokenExpiresAt: Date }; sentAt: Date }>();
    expect(stored!.signature.tokenHash).toBe(sha(token));
    const expiry = stored!.signature.tokenExpiresAt.getTime();
    expect(expiry).toBeGreaterThanOrEqual(before + 5 * DAY_MS - 1000);
    expect(expiry).toBeLessThanOrEqual(Date.now() + 5 * DAY_MS);
    const mail = getOutbox().find((message) => message.to.includes(A.clientEmail))!;
    expect(mail.text).toContain("Merci de signer");
    expect(mail.attachments).toEqual([]);
    const preview = await readStored(`companies/${String(A.companyId)}/completion/${A.projectId}/${reportId}/preview.pdf`);
    expect((await extractPdfText(preview)).join("\n")).toContain("PREVIEW – not signed");
    expect(await AuditLog.countDocuments({ entityType: "completionReport", entityId: reportId, action: "emailed" })).toBe(1);
  });

  it("content is frozen once sent (PATCH 409); only managers send (technician 403); no client email and no recipients → 400; resend replaces the link", async () => {
    const { reportId, token } = await sentReport(A, { recipients: ["Boss@Customer.test", "boss@customer.test"] });
    session.user = A.users.manager;
    expect((await patch(A, reportId, { summary: "late change" })).status).toBe(409);
    session.user = A.users.technician;
    expect((await sendRemote(A, reportId)).status).toBe(403);
    session.user = A.users.manager;
    const resend = await sendRemote(A, reportId, { recipients: ["other@customer.test"] });
    expect(resend.status).toBe(200);
    const newToken = tokenOf(String((await json(resend)).link));
    expect(newToken).not.toBe(token);
    expect((await publicGet(token)).status).toBe(404);
    expect((await publicGet(newToken)).status).toBe(200);

    // A client without email and no recipients → 400 completion.noRecipient.
    const { default: Client } = await import("@/db/models/Client");
    await Client.updateOne({ _id: B.clientId }, { $set: { email: "" } });
    session.user = B.users.manager;
    const created = await createRoute(request(base(B), "POST", {}), ctxOf({ id: B.projectId }));
    const noRecipient = await sendRemote(B, String((await json(created)).item!._id));
    expect(noRecipient.status).toBe(400);
    expect((await json(noRecipient)).message).toBe(createI18nKey("completion.noRecipient"));
  });
});

describe("public GET", () => {
  it("returns the report for the customer: preview URL (≤ 300 s), amounts, reservations — no ids, emails, keys or internal fields; no-store headers", async () => {
    const { token } = await sentReport();
    const response = await publicGet(token);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    const item = (await json(response)).item!;
    expect(item).toMatchObject({ company: { name: "Alpha" }, client: { name: "Alpha Client" }, status: "sent", version: 1, showAmounts: true, customerComments: "Prévu", reservations: [{ description: "Plinthe à fixer", dueDate: null, addedBy: "company" }] });
    expect(item.amendments).toEqual([{ number: "AVN-2026-001", title: "Extra sockets", netExclTax: 120000 }]);
    expect(item.previewPdfUrl).toBe(`/api/public/completion/${token}/preview`);
    const preview = await publicPreview(token);
    expect(preview.status).toBe(302);
    const location = new URL(String(preview.headers.get("location")));
    expect(location.pathname).toContain("/preview.pdf");
    expect(Number(location.searchParams.get("expires")) * 1000 - Date.now()).toBeLessThanOrEqual(300_000);
    const keys = deepKeys(item);
    for (const forbidden of ["_id", "companyId", "projectId", "clientId", "workItemId", "amendmentId", "tokenHash", "pdfStorageKey", "signatureStorageKey", "createdBy", "sentTo", "email", "ip"]) expect(keys, forbidden).not.toContain(forbidden);
    const text = JSON.stringify(item);
    expect(text).not.toContain(A.clientEmail);
    expect(text).not.toContain(A.users.manager.email);
    expect(text).not.toContain(String(A.companyId));
  });

  it("hideAmountsOnCompletion → no money keys at all", async () => {
    await setBilling(A.companyId, { hideAmountsOnCompletion: true });
    const { token } = await sentReport();
    const item = (await json(await publicGet(token))).item!;
    expect(item.showAmounts).toBe(false);
    expect(deepKeys(item)).not.toContain("netExclTax");
    expect(deepKeys(item)).not.toContain("contractAmountExclTax");
  });

  it("404 unknown / malformed token, company suspended, construction off, project deleted; 410 expired", async () => {
    const { token, reportId } = await sentReport();
    expect((await publicGet("A".repeat(43))).status).toBe(404);
    expect((await publicGet("short")).status).toBe(404);
    await Company.updateOne({ _id: A.companyId }, { $set: { status: "suspended" } });
    expect((await publicGet(token)).status).toBe(404);
    await Company.updateOne({ _id: A.companyId }, { $set: { status: "active" } });
    await setFlags(A.companyId, { construction: false });
    expect((await publicGet(token)).status).toBe(404);
    expect((await publicSign(token, signBody())).status).toBe(404);
    await setFlags(A.companyId, { construction: true });
    await Project.updateOne({ _id: A.projectId }, { $set: { deletedAt: new Date() } });
    expect((await publicGet(token)).status).toBe(404);
    await Project.updateOne({ _id: A.projectId }, { $set: { deletedAt: null } });
    await CompletionReport.updateOne({ _id: reportId }, { $set: { "signature.tokenExpiresAt": new Date(Date.now() - 1000) } });
    const expired = await publicGet(token);
    expect(expired.status).toBe(410);
    expect((await publicPreview(token)).status).toBe(410);
    expect((await json(expired)).message).toBe(createI18nKey("completion.public.expired"));
    expect((await publicSign(token, signBody())).status).toBe(410);
    expect((await publicRefuse(token, { reason: "late" })).status).toBe(410);
  });
});

describe("public sign / refuse", () => {
  it("signs remotely: status signed, customer reservations appended and marked in the PDF, archives, copy email to the recipients, notification; reuse → 409", async () => {
    const { token, reportId } = await sentReport();
    const response = await publicSign(token, signBody({ customerComments: "Très bien", reservations: [{ description: "Trace de peinture" }], status: "draft", companyId: String(B.companyId), pdfSha256: "0".repeat(64), signature: { method: "onsite" } }));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect((await json(response)).item).toMatchObject({ status: "signed", signedAt: expect.any(String) });
    const stored = await CompletionReport.findOne({ _id: reportId }).lean<{ status: string; companyId: unknown; customerComments: string; reservations: Array<{ description: string; addedBy: string }>; signature: { method: string; signerName: string; usedAt: Date; ip: string; userAgent: string }; pdfStorageKey: string; pdfSha256: string; archivedDocumentIds: { project: unknown; client: unknown } }>();
    expect(stored).toMatchObject({ status: "signed", customerComments: "Prévu\n\nTrès bien", signature: { method: "remote", signerName: "Paul Client", ip: "203.0.113.20", userAgent: "CustomerPhone/1.0" } });
    expect(String(stored!.companyId)).toBe(String(A.companyId));
    expect(stored!.signature.usedAt).toBeInstanceOf(Date);
    expect(stored!.reservations.map((row) => [row.description, row.addedBy])).toEqual([
      ["Plinthe à fixer", "company"],
      ["Trace de peinture", "customer"],
    ]);
    const bytes = await readStored(stored!.pdfStorageKey);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(stored!.pdfSha256);
    const text = (await extractPdfText(bytes)).join("\n");
    for (const expected of ["Trace de peinture", "added by the customer", "Signed remotely (secure link)", "Signed by Paul Client", "203.0.113.20"]) expect(text).toContain(expected);
    expect(stored!.archivedDocumentIds.project).toBeTruthy();
    expect(await DocumentModel.countDocuments({ companyId: A.companyId, immutable: true })).toBe(1); // M07-D17: one archive
    const copy = getOutbox().find((message) => message.to.includes(A.clientEmail) && message.attachments.length === 1);
    expect(copy?.attachments[0]).toMatchObject({ contentType: "application/pdf" });
    expect(await Notification.countDocuments({ type: "completion_signed", entityId: reportId })).toBeGreaterThan(0);

    const again = await publicSign(token, signBody());
    expect(again.status).toBe(409);
    expect((await json(again)).message).toBe(createI18nKey("completion.public.alreadyDecided"));
    const get = await publicGet(token);
    expect(get.status).toBe(409);
    expect((await json(get)).state).toBe("signed");
    expect((await publicRefuse(token, { reason: "changed my mind" })).status).toBe(409);
  });

  it("400 invalid signature (blank, JPEG, oversize, missing) and missing signer name; nothing signed", async () => {
    const { token, reportId } = await sentReport();
    for (const signatureDataUrl of [BLANK_SIGNATURE_DATA_URL, "data:image/jpeg;base64,/9j/4AAQ", `data:image/png;base64,${"A".repeat(500_000)}`, undefined]) {
      const response = await publicSign(token, signBody({ signatureDataUrl }));
      expect(response.status).toBe(400);
    }
    expect((await publicSign(token, { signatureDataUrl: SIGNATURE_DATA_URL })).status).toBe(400);
    expect((await CompletionReport.findOne({ _id: reportId }).lean<{ status: string }>())?.status).toBe("sent");
  });

  it("refuses: status refused with the reason, the token is used (one-time), managers notified, work untouched; sign afterwards → 409", async () => {
    const { token, reportId } = await sentReport();
    expect((await publicRefuse(token, { reason: "" })).status).toBe(400);
    const response = await publicRefuse(token, { reason: "La terrasse n'est pas finie", status: "signed" });
    expect(response.status).toBe(200);
    const stored = await CompletionReport.findOne({ _id: reportId }).lean<{ status: string; pdfSha256: string | null; signature: { refusalReason: string; usedAt: Date } }>();
    expect(stored).toMatchObject({ status: "refused", pdfSha256: null, signature: { refusalReason: "La terrasse n'est pas finie" } });
    expect(stored!.signature.usedAt).toBeInstanceOf(Date);
    const notified = await Notification.find({ type: "completion_refused", entityId: reportId }).lean<Array<{ userId: unknown }>>();
    expect(notified.map((row) => String(row.userId))).toEqual(expect.arrayContaining([A.users.manager.id, A.users.administrator.id, A.users.supervisor.id]));
    expect(await AuditLog.countDocuments({ entityType: "completionReport", entityId: reportId, action: "rejected" })).toBe(1);
    expect((await publicSign(token, signBody())).status).toBe(409);
    expect(await DocumentModel.countDocuments({ companyId: A.companyId, immutable: true })).toBe(0);
  });

  it("refused → new version: the old one becomes superseded (its link → 410); the new draft is sent with a new link", async () => {
    const { token, reportId } = await sentReport();
    await publicRefuse(token, { reason: "Incomplete" });
    session.user = A.users.manager;
    const next = await newVersion(A, reportId);
    expect(next.status).toBe(201);
    const v2 = (await json(next)).item!;
    expect(v2).toMatchObject({ version: 2, status: "draft", supersedesId: reportId });
    expect((await CompletionReport.findOne({ _id: reportId }).lean<{ status: string }>())?.status).toBe("superseded");
    expect((await publicGet(token)).status).toBe(410);

    const sent = await sendRemote(A, String(v2._id));
    const newToken = tokenOf(String((await json(sent)).link));
    // A sent v2 replaced by v3 → its link answers 410.
    const v3 = await newVersion(A, String(v2._id));
    expect(v3.status).toBe(201);
    expect((await CompletionReport.findOne({ _id: v2._id }).lean<{ status: string }>())?.status).toBe("superseded");
    expect((await publicGet(newToken)).status).toBe(410);
    expect((await publicSign(newToken, signBody())).status).toBe(410);
  });

  it("concurrent remote + on-site signatures of the same sent report → one 200, one 409 (barrier)", async () => {
    const { token, reportId } = await sentReport();
    let arrived = 0;
    let release: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => (release = resolve));
    completionFinalizeHooks.beforeClaim = async () => {
      arrived += 1;
      if (arrived === 2) release();
      await barrier;
    };
    session.user = A.users.manager;
    const [remote, onsite] = await Promise.all([publicSign(token, signBody()), signOnsite(A, reportId)]);
    expect([remote.status, onsite.status].sort()).toEqual([200, 409]);
    expect(await DocumentModel.countDocuments({ companyId: A.companyId, immutable: true })).toBe(1); // M07-D17: one archive
  });

  it("token isolation: B's token only ever reaches B's report", async () => {
    const a = await sentReport(A);
    const b = await sentReport(B);
    expect((await json(await publicGet(a.token))).item!.company).toEqual({ name: "Alpha" });
    expect((await json(await publicGet(b.token))).item!.company).toEqual({ name: "Beta" });
    expect((await publicSign(b.token, signBody())).status).toBe(200);
    expect((await CompletionReport.findOne({ _id: a.reportId }).lean<{ status: string }>())?.status).toBe("sent");
    expect((await CompletionReport.findOne({ _id: b.reportId }).lean<{ status: string }>())?.status).toBe("signed");
  });
});

describe("rate limits", () => {
  it("20 requests / minute per token (unknown tokens included) → 429 with Retry-After", async () => {
    const token = "Z".repeat(43);
    for (let index = 0; index < 20; index += 1) expect((await publicGet(token)).status).toBe(404);
    const limited = await publicGet(token);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await json(limited)).message).toBe(createI18nKey("completion.public.tooManyRequests"));
  });

  it("30 sign / refuse posts / minute per IP across tokens → 429", async () => {
    for (let index = 0; index < 30; index += 1) {
      const token = `T${String(index).padStart(42, "0")}`;
      expect((await publicRefuse(token, { reason: "x" }, "203.0.113.99")).status).toBe(404);
    }
    expect((await publicSign("Y".repeat(43), signBody(), "203.0.113.99")).status).toBe(429);
    expect((await publicSign("Y".repeat(43), signBody(), "203.0.113.100")).status).toBe(404);
  });
});
