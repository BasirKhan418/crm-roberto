/**
 * Support button (ROBYGEST feedback system): POST /api/feedback/upload-presign + POST /api/feedback. The request is
 * stored for the caller's company and emailed to FEEDBACK_NOTIFY_EMAILS with the screenshots attached and a reply-to
 * of the user; a screenshot key of another company is refused.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as presignRoute } from "@/app/api/feedback/upload-presign/route";
import { POST as feedbackRoute } from "@/app/api/feedback/route";
import Admin from "@/db/models/Admin";
import Feedback from "@/db/models/Feedback";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
const previous = process.env.FEEDBACK_NOTIFY_EMAILS;

beforeAll(startMongo);
afterAll(async () => {
  if (previous === undefined) delete process.env.FEEDBACK_NOTIFY_EMAILS;
  else process.env.FEEDBACK_NOTIFY_EMAILS = previous;
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  process.env.FEEDBACK_NOTIFY_EMAILS = "support@roby.test; product@roby.test";
  A = await seedTenant("Alpha Support");
  B = await seedTenant("Beta Support");
  session.user = A.technician;
});

const post = (route: (req: never) => Promise<Response>, url: string, body: unknown) => route(request(url, "POST", body) as never);

describe("POST /api/feedback/upload-presign", () => {
  it("gives an upload URL under the caller's company for an image, refuses other files", async () => {
    const response = await post(presignRoute, "/api/feedback/upload-presign", { fileName: "screen.png", mimeType: "image/png", sizeBytes: 2048 });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { key: string; uploadUrl: string };
    expect(body.key.startsWith(`companies/${String(A.companyId)}/feedback/`)).toBe(true);
    expect(body.uploadUrl).toBeTruthy();
    expect((await post(presignRoute, "/api/feedback/upload-presign", { fileName: "a.pdf", mimeType: "application/pdf", sizeBytes: 10 })).status).toBe(415);
    expect((await post(presignRoute, "/api/feedback/upload-presign", { fileName: "big.png", mimeType: "image/png", sizeBytes: 11 * 1024 * 1024 })).status).toBe(400);
  });

  it("answers 401 without a session", async () => {
    session.user = null;
    expect((await post(presignRoute, "/api/feedback/upload-presign", { fileName: "a.png", mimeType: "image/png", sizeBytes: 1 })).status).toBe(401);
  });
});

describe("POST /api/feedback", () => {
  it("stores the request and emails it to the support inboxes with the screenshot and a reply-to of the user", async () => {
    const key = buildCompanyStorageKey({ companyId: A.companyId, area: "feedback", fileName: "screen.png" });
    await getStorageDriver().putObject({ key, body: Buffer.from("fake-png"), contentType: "image/png" });
    const response = await post(feedbackRoute, "/api/feedback", {
      feedbackType: "blocking_issue",
      message: "The calendar popup has no close button.\nAndroid, Chrome.",
      modulePath: "/calendar?view=week",
      screenshots: [{ originalName: "screen.png", mimeType: "image/png", sizeBytes: 8, storageKey: key }],
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ success: true, emailSent: true });

    const stored = await Feedback.findOne({ companyId: A.companyId }).lean<Record<string, unknown>>();
    expect(stored).toMatchObject({ feedbackType: "blocking_issue", moduleName: "Agenda", modulePath: "/calendar?view=week", userEmail: A.technician.email.toLowerCase(), emailSent: true });

    const [mail] = getOutbox();
    expect(mail.to).toEqual(["support@roby.test", "product@roby.test"]);
    expect(mail.subject).toContain("Problème bloquant");
    expect(mail.text).toContain("The calendar popup has no close button.");
    expect(mail.text).toContain(A.technician.email);
    // 18 Dec 2026 (I16): the platform logo travels inline with the e-mail, next to the screenshot.
    expect(mail.attachments.filter((file) => !file.cid)).toEqual([expect.objectContaining({ filename: "screen.png", contentType: "image/png", size: 8 })]);
    expect(mail.attachments.filter((file) => file.cid)).toEqual([expect.objectContaining({ cid: "platform-logo", contentType: "image/png" })]);
  });

  it("refuses a screenshot of another company and an invalid request", async () => {
    const foreign = buildCompanyStorageKey({ companyId: B.companyId, area: "feedback", fileName: "x.png" });
    const response = await post(feedbackRoute, "/api/feedback", {
      feedbackType: "bug",
      message: "x",
      modulePath: "/dashboard",
      screenshots: [{ originalName: "x.png", mimeType: "image/png", sizeBytes: 1, storageKey: foreign }],
    });
    expect(response.status).toBe(400);
    expect((await post(feedbackRoute, "/api/feedback", { feedbackType: "bug", message: "  ", modulePath: "/dashboard" })).status).toBe(400);
    expect(await Feedback.countDocuments({})).toBe(0);
  });

  it("without FEEDBACK_NOTIFY_EMAILS, writes to the Super Admins; with no address at all, keeps the request", async () => {
    process.env.FEEDBACK_NOTIFY_EMAILS = "";
    await Admin.create({ name: "Super", email: "super@roby.test", password: "argon2-placeholder-hash" } as never);
    expect((await post(feedbackRoute, "/api/feedback", { feedbackType: "bug", message: "Logo upload fails", modulePath: "/profile" })).status).toBe(201);
    expect(getOutbox()[0].to).toEqual(["super@roby.test"]);
    clearOutbox();
    await Admin.deleteMany({});
    const response = await post(feedbackRoute, "/api/feedback", { feedbackType: "question", message: "How do I export?", modulePath: "/exports" });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ emailSent: false });
    expect(await Feedback.countDocuments({ companyId: new mongoose.Types.ObjectId(String(A.companyId)) })).toBe(2);
    expect(getOutbox()).toHaveLength(0);
  });
});
