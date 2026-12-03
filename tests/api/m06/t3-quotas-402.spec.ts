/**
 * M06/T3: 402 quota answers at the API level (M06-D9), set through the Super Admin quotas route
 * (/api/admin/companies/[id]/quotas), on a company this spec creates for itself.
 *
 * Why its own company (decision, M06/T3 agent B): the quota routes change company-wide state. Alpha's storage quota is
 * used by every spec that uploads (media, chat, documents…) and Alpha's voiceMessages / videoMessages flags are
 * asserted OFF by chat-threads.spec.ts, m06-chat-security.spec.ts and the M06 E2E specs, which run in parallel
 * workers (CI runs every Playwright project in one invocation). Beta has construction OFF (m02-feature-flags.spec.ts).
 * A fresh workspace (POST /api/workspace-setup with the test bootstrap code), construction switched on by the Super
 * Admin, isolates every toggle; it is suspended in afterAll.
 *
 * - media presign: storage quota 0 → 402 {metric storageBytes}; a large video (paid option) with videoGbPerMonth 0 →
 *   402 {metric videoBytes}; the same video without videoMessages → 400 sizeBytes;
 * - media finalisation: presigned while allowed, quota lowered before POST /media → 402, nothing created, usage
 *   unchanged; quota restored → the same key + draft token → 201 (the 402 left no trace);
 * - chat voice: voiceMessages on + voiceMinutesPerMonth 0 → presign 402 {voiceSeconds}, message 402; 1 minute →
 *   30 s + 30 s accepted (exactly at the limit), the next second → 402 {quota 60, used 60}; nothing created by a 402;
 *   voiceMessages off again → 403 usage.featureDisabled before any quota;
 * - chat video: videoMessages on + videoGbPerMonth 0 → presign 402 {videoBytes}.
 * Serial; api project only.
 */
import { randomBytes, randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { expectStatus, expectValidationError, send, superAdmin } from "../helpers";

const quotaBody = z
  .object({ success: z.literal(false), message: z.literal("__i18n__:usage.quotaExceeded"), metric: z.enum(["storageBytes", "voiceSeconds", "videoBytes", "transcriptionSeconds"]), quota: z.number().int().min(0), used: z.number().int().min(0) })
  .strict();
const usageSchema = z
  .object({
    success: z.literal(true),
    item: z.object({ companyId: z.string(), usage: z.object({ storageBytes: z.number(), voiceSeconds: z.number(), videoBytes: z.number(), transcriptionSeconds: z.number() }).passthrough() }).passthrough(),
  })
  .passthrough();
const GB = 1024 * 1024 * 1024;

let cookie: Record<string, string> = {};
let companyId = "";
let projectId = "";
let threadId = "";

async function expectQuota(response: Awaited<ReturnType<typeof send>>, metric: string, quota: number, used?: number) {
  const text = await response.text();
  expect(response.status(), text).toBe(402);
  const body = quotaBody.parse(JSON.parse(text));
  expect(body).toMatchObject({ metric, quota, ...(used === undefined ? {} : { used }) });
  return body;
}

async function setQuotas(request: APIRequestContext, body: { quotas?: Record<string, number>; featureFlags?: Record<string, boolean> }) {
  const response = await send(request, "PATCH", `/api/admin/companies/${companyId}/quotas`, superAdmin(), body);
  expect(response.status(), await response.text()).toBe(200);
}

async function usage(request: APIRequestContext) {
  const response = await send(request, "GET", "/api/settings/usage", cookie);
  expect(response.status(), await response.text()).toBe(200);
  return usageSchema.parse(await response.json()).item.usage;
}

async function voicePresign(request: APIRequestContext) {
  return send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/upload-presign`, cookie, { fileName: "note.webm", mimeType: "audio/webm", size: 64 });
}

/** A voice note uploaded to the thread (presign → PUT); returns its storage key and stored size. */
async function uploadedVoiceNote(request: APIRequestContext): Promise<{ storageKey: string; size: number }> {
  const signed = await voicePresign(request);
  expect(signed.status(), await signed.text()).toBe(200);
  const { uploadUrl, storageKey } = (await signed.json()).item as { uploadUrl: string; storageKey: string };
  const bytes = randomBytes(64);
  expect((await request.put(uploadUrl, { data: bytes, headers: { "content-type": "audio/webm" } })).status()).toBeLessThan(300);
  return { storageKey, size: bytes.length };
}

const voiceMessage = (storageKey: string, durationSec: number) => ({ kind: "voice", body: "", attachments: [{ storageKey, originalName: "note.webm", mimeType: "audio/webm", durationSec }] });

async function messageCount(request: APIRequestContext): Promise<number> {
  const response = await send(request, "GET", `/api/projects/${projectId}/threads/${threadId}/messages?limit=100`, cookie);
  expect(response.status()).toBe(200);
  return ((await response.json()).items as unknown[]).length;
}

async function mediaTotal(request: APIRequestContext): Promise<number> {
  const response = await send(request, "GET", `/api/projects/${projectId}/media`, cookie);
  expect(response.status()).toBe(200);
  return (await response.json()).pagination.total as number;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, request }) => {
  // Own request context: the workspace-setup cookie must not land in a shared cookie jar.
  const context = await playwright.request.newContext();
  try {
    const email = `t3-quota-${randomUUID()}@quota.test`;
    const setup = await context.post("/api/workspace-setup", {
      data: { companyName: `T3 Quota ${randomUUID().slice(0, 8)}`, name: "Quota Owner", email, password: "Quota1234!", confirmPassword: "Quota1234!", bootstrapCode: "test-bootstrap-code" },
      failOnStatusCode: false,
    });
    expect(setup.status(), await setup.text()).toBe(200);
    const token = /(?:^|[;,\s])token=([^;]+)/.exec(setup.headers()["set-cookie"] ?? "")?.[1];
    expect(token, "workspace-setup set no session cookie").toBeTruthy();
    cookie = { cookie: `token=${token}` };
  } finally {
    await context.dispose();
  }
  const own = await send(request, "GET", "/api/settings/usage", cookie);
  expect(own.status(), await own.text()).toBe(200);
  companyId = usageSchema.parse(await own.json()).item.companyId;

  const detail = await send(request, "GET", `/api/admin/companies/${companyId}`, superAdmin());
  expect(detail.status()).toBe(200);
  const flags = (await detail.json()).data.company.featureFlags as Record<string, boolean>;
  const enabled = await send(request, "PATCH", `/api/admin/companies/${companyId}`, superAdmin(), { featureFlags: { ...flags, construction: true } });
  expect(enabled.status(), await enabled.text()).toBe(200);

  const client = await send(request, "POST", "/api/clients", cookie, { clientType: "company", companyName: "Quota Client", responsibleEmail: `client-${randomUUID()}@quota.test` });
  expect(client.status(), await client.text()).toBeLessThan(300);
  const clientJson = await client.json();
  const clientId = String((clientJson.data ?? clientJson.item ?? clientJson)._id);
  const project = await send(request, "POST", "/api/projects", cookie, { name: "Quota site", clientId });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).item._id;
  const thread = await send(request, "POST", `/api/projects/${projectId}/threads`, cookie, { title: "Quota thread", visibility: "internal" });
  expect(thread.status(), await thread.text()).toBe(201);
  threadId = (await thread.json()).item._id;
});

test.afterAll(async ({ request }) => {
  if (!companyId) return;
  const suspended = await send(request, "PATCH", `/api/admin/companies/${companyId}`, superAdmin(), { status: "suspended" });
  expect(suspended.status(), await suspended.text()).toBe(200);
});

test("media presign: storage quota 0 → 402 storageBytes; a large video needs videoMessages (400) and the video quota (402)", async ({ request }) => {
  const before = await usage(request);
  await setQuotas(request, { quotas: { storageGb: 0 } });
  const refused = await send(request, "POST", `/api/projects/${projectId}/media/presign`, cookie, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 1000, kind: "photo" });
  await expectQuota(refused, "storageBytes", 0, before.storageBytes);

  await setQuotas(request, { quotas: { storageGb: 10 } });
  const bigVideo = { fileName: "site.mp4", mimeType: "video/mp4", sizeBytes: 30 * 1024 * 1024, kind: "video" };
  await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/media/presign`, cookie, bigVideo), "sizeBytes");
  await setQuotas(request, { featureFlags: { videoMessages: true }, quotas: { videoGbPerMonth: 0 } });
  await expectQuota(await send(request, "POST", `/api/projects/${projectId}/media/presign`, cookie, bigVideo), "videoBytes", 0, 0);
  await setQuotas(request, { quotas: { videoGbPerMonth: 1 } });
  const allowed = await send(request, "POST", `/api/projects/${projectId}/media/presign`, cookie, bigVideo);
  expect(allowed.status(), await allowed.text()).toBe(200);
  await setQuotas(request, { featureFlags: { videoMessages: false }, quotas: { videoGbPerMonth: 0 } });
  expect(await usage(request)).toEqual(before);
});

test("media finalisation: quota lowered after the presign → 402, nothing created; restored → the same upload is accepted", async ({ request }) => {
  const body = readFileSync(path.join(process.cwd(), "tests", "fixtures", "images", "sample.jpg"));
  const signed = await send(request, "POST", `/api/projects/${projectId}/media/presign`, cookie, { fileName: "wall.jpg", mimeType: "image/jpeg", sizeBytes: body.length, kind: "photo" });
  expect(signed.status(), await signed.text()).toBe(200);
  const { uploadUrl, storageKey, mediaDraftToken } = (await signed.json()).item as { uploadUrl: string; storageKey: string; mediaDraftToken: string };
  expect((await request.put(uploadUrl, { data: body, headers: { "content-type": "image/jpeg" } })).status()).toBeLessThan(300);
  const before = await usage(request);
  const finalise = { kind: "photo", storageKey, mediaDraftToken, title: "Quota wall" };

  await setQuotas(request, { quotas: { storageGb: 0 } });
  try {
    await expectQuota(await send(request, "POST", `/api/projects/${projectId}/media`, cookie, finalise), "storageBytes", 0, before.storageBytes);
    expect(await mediaTotal(request)).toBe(0);
    expect(await usage(request)).toEqual(before);
  } finally {
    await setQuotas(request, { quotas: { storageGb: 10 } });
  }
  const created = await send(request, "POST", `/api/projects/${projectId}/media`, cookie, finalise);
  expect(created.status(), await created.text()).toBe(201);
  expect(await mediaTotal(request)).toBe(1);
  expect((await usage(request)).storageBytes).toBe(before.storageBytes + body.length);
  // A key is attached once: the 402 did not consume it, the success did.
  await expectStatus(await send(request, "POST", `/api/projects/${projectId}/media`, cookie, finalise), 409, "__i18n__:projectMedia.storageKeyInUse");
});

test("chat voice: option on with 0 minutes → 402; 1 minute → 30 s + 30 s accepted, the next second 402; option off → 403", async ({ request }) => {
  await setQuotas(request, { featureFlags: { voiceMessages: true }, quotas: { voiceMinutesPerMonth: 0 } });
  await expectQuota(await voicePresign(request), "voiceSeconds", 0, 0);

  await setQuotas(request, { quotas: { voiceMinutesPerMonth: 1 } });
  const notes = [await uploadedVoiceNote(request), await uploadedVoiceNote(request), await uploadedVoiceNote(request)];
  const before = await usage(request);

  await setQuotas(request, { quotas: { voiceMinutesPerMonth: 0 } });
  await expectQuota(await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/messages`, cookie, voiceMessage(notes[0].storageKey, 5)), "voiceSeconds", 0, 0);
  expect(await messageCount(request)).toBe(0);
  expect(await usage(request)).toEqual(before);

  await setQuotas(request, { quotas: { voiceMinutesPerMonth: 1 } });
  await expectQuota(await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/messages`, cookie, voiceMessage(notes[0].storageKey, 61)), "voiceSeconds", 60, 0);
  for (const note of notes.slice(0, 2)) {
    const posted = await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/messages`, cookie, voiceMessage(note.storageKey, 30));
    expect(posted.status(), await posted.text()).toBe(201);
    expect((await posted.json()).item).toMatchObject({ kind: "voice", transcript: { status: "none" }, attachments: [{ durationSec: 30, sizeBytes: note.size }] });
  }
  const atLimit = await usage(request);
  expect(atLimit).toMatchObject({ voiceSeconds: 60, storageBytes: before.storageBytes + notes[0].size + notes[1].size });
  await expectQuota(await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/messages`, cookie, voiceMessage(notes[2].storageKey, 1)), "voiceSeconds", 60, 60);
  expect(await messageCount(request)).toBe(2);
  expect(await usage(request)).toEqual(atLimit);

  // The paid option is checked before any quota: off → 403 even with minutes left.
  await setQuotas(request, { featureFlags: { voiceMessages: false }, quotas: { voiceMinutesPerMonth: 10 } });
  await expectStatus(await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/messages`, cookie, voiceMessage(notes[2].storageKey, 1)), 403, "__i18n__:usage.featureDisabled");
  await expectStatus(await voicePresign(request), 403, "__i18n__:usage.featureDisabled");
  expect(await usage(request)).toEqual(atLimit);
});

test("chat video: option on with 0 GB → presign 402 videoBytes; a 1 GB quota lets the presign through", async ({ request }) => {
  const video = { fileName: "clip.mp4", mimeType: "video/mp4", size: 2048 };
  await setQuotas(request, { featureFlags: { videoMessages: true }, quotas: { videoGbPerMonth: 0 } });
  await expectQuota(await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/upload-presign`, cookie, video), "videoBytes", 0, 0);
  await setQuotas(request, { quotas: { videoGbPerMonth: 1 } });
  const allowed = await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/upload-presign`, cookie, video);
  expect(allowed.status(), await allowed.text()).toBe(200);
  expect((await allowed.json()).item.expiresIn).toBeLessThanOrEqual(300);
  // The video quota is per month in GB: 1 GB = 1 073 741 824 bytes.
  const overview = await (await send(request, "GET", `/api/admin/companies/${companyId}/quotas`, superAdmin())).json();
  expect(overview.item.limits.videoBytes).toBe(GB);
  await setQuotas(request, { featureFlags: { videoMessages: false }, quotas: { videoGbPerMonth: 0 } });
});
