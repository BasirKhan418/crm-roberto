/**
 * M06/T4 (B6): project chat + external portal security checks not already covered by the generic suites (auth
 * baseline, tenant-isolation matrix over id-params / ID_BODIES with Beta roles, findById scan):
 * - every B6 route is classified as declared; company handlers use authorizeCompanyRoute(projectChat, construction);
 *   public-token handlers never read a session and go through externalGuard; every id route resolves to seed ids;
 * - Alpha (construction ON) never reaches Beta's threads, messages, attachments or participants: 404, no Beta data;
 * - external tokens: an Alpha token never reads Beta's threads / media and a Beta token never reads Alpha's (Beta has
 *   construction OFF: every route 404); an internal thread id → 404; revoked / expired seeded tokens → 404 on every
 *   external route; renew invalidates the old token at once; tokens are 32 random bytes and only their SHA-256 is
 *   stored (never listed); non-shared media → 404;
 * - rate limits: 60 req/min per token and 20 posts/min per IP → 429 (own participants, own IP header);
 * - voice with voiceMessages off → 403 (the 402 quota matrix is in tests/integration/chat/messages.test.ts: Super Admin
 *   flag routes are shared state); another company's storage key → 400; presigned URLs ≤ 300 s; mass assignment.
 * Alpha only for created data (its own draft project, deleted afterwards); the seeded participants are only read.
 */
import { readFileSync } from "fs";
import path from "path";
import { randomInt, randomUUID } from "crypto";

import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";

import { alpha, as, beta, expectStatus, expectValidationError, send } from "../api/helpers";
import { fillWithSeedIds, paramNames } from "./id-params";
import { ROUTE_CLASSIFICATION } from "./route-classification";
import { ROUTES } from "./route-manifest";

// ── classification ───────────────────────────────────────────────────────────

const B6_ROUTES: Record<string, "company" | "public-token"> = {
  "/api/projects/[id]/threads": "company",
  "/api/projects/[id]/threads/[threadId]": "company",
  "/api/projects/[id]/threads/[threadId]/messages": "company",
  "/api/projects/[id]/threads/[threadId]/messages/[messageId]": "company",
  "/api/projects/[id]/threads/[threadId]/messages/[messageId]/attachments/[index]": "company",
  "/api/projects/[id]/threads/[threadId]/read": "company",
  "/api/projects/[id]/threads/[threadId]/upload-presign": "company",
  "/api/projects/[id]/external-participants": "company",
  "/api/projects/[id]/external-participants/[participantId]": "company",
  "/api/projects/[id]/external-participants/[participantId]/revoke": "company",
  "/api/projects/[id]/external-participants/[participantId]/renew": "company",
  "/api/external/[token]": "public-token",
  "/api/external/[token]/threads/[threadId]/messages": "public-token",
  "/api/external/[token]/threads/[threadId]/upload-presign": "public-token",
  "/api/external/[token]/files/[messageId]/[index]": "public-token",
  "/api/external/[token]/media/[mediaId]": "public-token",
};

test.describe("classification", () => {
  test("every B6 route is classified as declared and its handlers use the matching guard", () => {
    const discovered = ROUTES.filter((route) => route.url.startsWith("/api/external/") || route.url === "/api/external" || /^\/api\/projects\/\[id\]\/(threads|external-participants)(\/|$)/.test(route.url));
    expect(discovered.map((route) => route.url).sort()).toEqual(Object.keys(B6_ROUTES).sort());
    for (const route of discovered) {
      const expected = B6_ROUTES[route.url];
      expect(ROUTE_CLASSIFICATION[route.url], route.url).toBe(expected);
      const source = readFileSync(path.join(process.cwd(), route.file), "utf8");
      const handlers = route.methods.length;
      if (expected === "company") {
        const guards = [...source.matchAll(/authorizeCompanyRoute\(([^)]*)\)/g)];
        expect(guards.length, `${route.url}: one authorizeCompanyRoute per handler`).toBe(handlers);
        for (const guard of guards) {
          expect(guard[1], route.url).toContain('feature: "construction"');
          expect(guard[1], route.url).toContain("moduleKey: CHAT_MODULE");
        }
      } else {
        expect((source.match(/externalGuard\(request, token/g) ?? []).length, `${route.url}: one externalGuard per handler`).toBe(handlers);
        for (const forbidden of ["getMe", "useMe", "authorizeCompanyRoute", "authorizeSelfRoute", "cookies("]) expect(source, `${route.url} must not read a session`).not.toContain(forbidden);
        expect(source, route.url).not.toMatch(/companyId:\s*(body|parsed|input|request|searchParams)/);
      }
    }
    expect(readFileSync(path.join(process.cwd(), "lib/chat/http.ts"), "utf8")).toContain('export const CHAT_MODULE = "projectChat" as const;');
  });

  test("every B6 company id route resolves to seeded ids of both companies", () => {
    for (const url of Object.keys(B6_ROUTES).filter((url) => B6_ROUTES[url] === "company" && paramNames(url).length > 0)) {
      for (const company of [alpha, beta]) expect(fillWithSeedIds(url, company), `${url} ${company.key}`).not.toMatch(/\[|\]/);
    }
  });
});

// ── cross-company access with the feature on (Alpha → Beta ids) ──────────────

const BETA_MARKERS = [beta.id, beta.name, "beta.test", beta.chat.internalThread, beta.chat.externalThread, beta.chat.internalMessage, beta.chat.externalMessage, beta.chat.participant, "beta-client.test", "Beta Services Client Contact"];

async function expectNoBetaData(response: APIResponse, label: string) {
  expect(response.headers()["location"], `${label} redirected`).toBeUndefined();
  const text = await response.text();
  const leaked = BETA_MARKERS.filter((marker) => text.includes(marker));
  expect(leaked, `${label} leaked Beta data: ${text}`).toEqual([]);
}

test.describe("cross-company access with the feature on (Alpha → Beta ids)", () => {
  test("every B6 company id route answers 404 for Beta's records without Beta data", async ({ request }) => {
    const bProject = beta.projects.inProgress;
    const aProject = alpha.projects.inProgress;
    const bThread = beta.chat.internalThread;
    const bMessage = beta.chat.internalMessage;
    const calls: Array<[method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown]> = [];
    for (const project of [bProject, aProject]) {
      // Beta's project, then Beta's thread / message / participant under Alpha's own project.
      calls.push(
        ["GET", `/api/projects/${project}/threads/${bThread}`],
        ["PATCH", `/api/projects/${project}/threads/${bThread}`, { title: "Cross-company rename" }],
        ["GET", `/api/projects/${project}/threads/${bThread}/messages`],
        ["POST", `/api/projects/${project}/threads/${bThread}/messages`, { body: "Cross-company message" }],
        ["PATCH", `/api/projects/${project}/threads/${bThread}/messages/${bMessage}`, { body: "Cross-company edit" }],
        ["DELETE", `/api/projects/${project}/threads/${bThread}/messages/${bMessage}`],
        ["GET", `/api/projects/${project}/threads/${bThread}/messages/${bMessage}/attachments/0`],
        ["POST", `/api/projects/${project}/threads/${bThread}/read`],
        ["POST", `/api/projects/${project}/threads/${bThread}/upload-presign`, { fileName: "x.pdf", mimeType: "application/pdf", size: 10 }],
        ["PATCH", `/api/projects/${project}/external-participants/${beta.chat.participant}`, { permissions: { canPost: false } }],
        ["POST", `/api/projects/${project}/external-participants/${beta.chat.participant}/revoke`],
        ["POST", `/api/projects/${project}/external-participants/${beta.chat.participant}/renew`]
      );
    }
    calls.push(
      ["GET", `/api/projects/${bProject}/threads`],
      ["POST", `/api/projects/${bProject}/threads`, { title: "Cross-company thread", visibility: "internal" }],
      ["GET", `/api/projects/${bProject}/external-participants`],
      ["POST", `/api/projects/${bProject}/external-participants`, { role: "customer", name: "Cross", email: "cross@example.test" }],
      // Alpha's own message ids under Beta's thread.
      ["DELETE", `/api/projects/${aProject}/threads/${bThread}/messages/${alpha.chat.internalMessage}`]
    );
    for (const role of ["administrator", "manager"] as const) {
      for (const [method, url, body] of calls) {
        const response = await send(request, method, url, as(alpha, role), body);
        const label = `${role} ${method} ${url}`;
        expect(response.status(), label).toBe(404);
        await expectNoBetaData(response, label);
      }
    }
  });
});

// ── public tokens ────────────────────────────────────────────────────────────

const ext = (token: string, rest = "") => `/api/external/${token}${rest}`;
const ipHeader = () => ({ "x-forwarded-for": `198.19.${randomInt(0, 255)}.${randomInt(1, 254)}` });

/** Every external route + method with the given token (ids default to Alpha's seeded ones). */
function externalCalls(token: string, ids = { thread: alpha.chat.externalThread, message: alpha.chat.externalMessage, media: alpha.media.shared }) {
  return [
    ["GET", ext(token)],
    ["GET", ext(token, `/threads/${ids.thread}/messages`)],
    ["POST", ext(token, `/threads/${ids.thread}/messages`), { body: "x" }],
    ["POST", ext(token, `/threads/${ids.thread}/upload-presign`), { fileName: "a.pdf", mimeType: "application/pdf", size: 10 }],
    ["GET", ext(token, `/files/${ids.message}/0`)],
    ["GET", ext(token, `/media/${ids.media}`)],
  ] as Array<["GET" | "POST", string, unknown?]>;
}

async function expectNeutral404(response: APIResponse, label: string) {
  const text = await response.text();
  expect(response.status(), `${label}: ${text}`).toBe(404);
  expect(JSON.parse(text).message, label).toBe("__i18n__:external.linkInvalid");
  expect(response.headers()["location"], label).toBeUndefined();
}

test.describe("external tokens", () => {
  test("revoked and expired seeded tokens → neutral 404 on every external route", async ({ request }) => {
    for (const token of [alpha.chat.revokedToken, alpha.chat.expiredToken, "A".repeat(43), "x", "%7B%22%24gt%22%3A%22%22%7D"]) {
      for (const [method, url, body] of externalCalls(token)) await expectNeutral404(await send(request, method, url, ipHeader(), body), `${method} ${url}`);
    }
  });

  test("Alpha's token never reads Beta's threads / messages / media, Beta's token never reads Alpha's (Beta: construction off → 404)", async ({ request }) => {
    const alphaToken = alpha.chat.participantToken;
    const betaToken = beta.chat.participantToken;
    const betaIds = { thread: beta.chat.externalThread, message: beta.chat.externalMessage, media: beta.media.shared };
    for (const [method, url] of externalCalls(alphaToken, betaIds).filter(([method]) => method === "GET").slice(1)) {
      const response = await send(request, method, url);
      await expectNeutral404(response, `alpha token ${url}`);
      await expectNoBetaData(response, url);
    }
    for (const [method, url] of [...externalCalls(betaToken).filter(([method]) => method === "GET"), ...externalCalls(betaToken, betaIds).filter(([method]) => method === "GET")]) {
      await expectNeutral404(await send(request, method, url), `beta token ${url}`);
    }
  });

  test("an internal thread id with an external token → 404; non-shared media → 404; summary carries no internal data", async ({ request }) => {
    const token = alpha.chat.participantToken;
    await expectNeutral404(await send(request, "GET", ext(token, `/threads/${alpha.chat.internalThread}/messages`)), "internal thread");
    await expectNeutral404(await send(request, "GET", ext(token, `/files/${alpha.chat.internalMessage}/0`)), "internal message file");
    for (const media of [alpha.media.before, alpha.media.defect]) await expectNeutral404(await send(request, "GET", ext(token, `/media/${media}`)), `media ${media}`);
    const summary = await send(request, "GET", ext(token));
    expect(summary.status()).toBe(200);
    const text = await summary.text();
    for (const secret of [alpha.chat.internalThread, alpha.users.manager!.email, alpha.users.manager!.id, "tokenHash", "storageKey"]) expect(text, secret).not.toContain(secret);
  });
});

// ── own project: renew, rate limits, uploads, voice gate, storage keys ──────

test.describe("own draft project", () => {
  test.describe.configure({ mode: "serial" });
  let projectId = "";
  const manager = () => as(alpha, "manager");

  async function guest(request: APIRequestContext) {
    const response = await send(request, "POST", `/api/projects/${projectId}/external-participants`, manager(), { role: "customer", name: "T4 guest", email: `t4-${randomUUID()}@guest.test` });
    expect(response.status(), await response.text()).toBe(201);
    const body = await response.json();
    return { id: body.item._id as string, token: String(body.inviteUrl).split("/external/")[1] };
  }

  async function thread(request: APIRequestContext, visibility: "internal" | "external", externalParticipantIds: string[] = []) {
    const response = await send(request, "POST", `/api/projects/${projectId}/threads`, manager(), { title: `T4 ${randomUUID().slice(0, 8)}`, visibility, externalParticipantIds, companyId: beta.id });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()).item._id as string;
  }

  test.beforeAll(async ({ request }) => {
    const response = await send(request, "POST", "/api/projects", as(alpha), { name: `T4 chat ${randomUUID()}`, clientId: alpha.clients[0] });
    expect(response.status(), await response.text()).toBe(201);
    projectId = (await response.json()).item._id;
  });

  test.afterAll(async ({ request }) => {
    expect((await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha))).status()).toBe(200);
  });

  test("tokens: 32 random bytes, never listed; renew invalidates the old token at once; revoke → 404 everywhere", async ({ request }) => {
    const first = await guest(request);
    expect(Buffer.from(first.token, "base64url")).toHaveLength(32);
    const listed = await (await send(request, "GET", `/api/projects/${projectId}/external-participants?limit=100`, manager())).text();
    expect(listed).not.toContain(first.token);
    expect(listed).not.toContain("tokenHash");
    const external = await thread(request, "external", [first.id]);
    await expectStatus(await send(request, "GET", ext(first.token, `/threads/${external}/messages`)), 200);

    const renewed = await (await send(request, "POST", `/api/projects/${projectId}/external-participants/${first.id}/renew`, manager())).json();
    const newToken = String(renewed.inviteUrl).split("/external/")[1];
    for (const [method, url, body] of externalCalls(first.token, { thread: external, message: alpha.chat.externalMessage, media: alpha.media.shared })) {
      await expectNeutral404(await send(request, method, url, ipHeader(), body), `old token ${method} ${url}`);
    }
    await expectStatus(await send(request, "GET", ext(newToken, `/threads/${external}/messages`)), 200);
    await expectStatus(await send(request, "POST", `/api/projects/${projectId}/external-participants/${first.id}/revoke`, manager()), 200);
    for (const [method, url, body] of externalCalls(newToken, { thread: external, message: alpha.chat.externalMessage, media: alpha.media.shared })) {
      await expectNeutral404(await send(request, method, url, ipHeader(), body), `revoked ${method} ${url}`);
    }
  });

  test("rate limit: the 61st request of a token within a minute → 429 (other tokens unaffected)", async ({ request }) => {
    const limited = await guest(request);
    const other = await guest(request);
    for (let index = 0; index < 60; index += 1) expect((await send(request, "GET", ext(limited.token))).status(), `request ${index + 1}`).toBe(200);
    const response = await send(request, "GET", ext(limited.token));
    expect(response.status()).toBe(429);
    expect(Number(response.headers()["retry-after"])).toBeGreaterThan(0);
    expect((await response.json()).message).toBe("__i18n__:external.tooManyRequests");
    expect((await send(request, "GET", ext(other.token))).status()).toBe(200);
  });

  test("rate limit: the 21st message post from one IP within a minute → 429 (another IP unaffected)", async ({ request }) => {
    const poster = await guest(request);
    const external = await thread(request, "external", [poster.id]);
    const ip = { "x-forwarded-for": `198.19.250.${randomInt(1, 254)}` };
    for (let index = 0; index < 20; index += 1) expect((await send(request, "POST", ext(poster.token, `/threads/${external}/messages`), ip, { body: `m${index}` })).status(), `post ${index + 1}`).toBe(201);
    expect((await send(request, "POST", ext(poster.token, `/threads/${external}/messages`), ip, { body: "one too many" })).status()).toBe(429);
    expect((await send(request, "POST", ext(poster.token, `/threads/${external}/messages`), { "x-forwarded-for": "198.19.251.1" }, { body: "another ip" })).status()).toBe(201);
  });

  test("voice with voiceMessages off → 403; another company's storage key → 400; presign ≤ 300 s; companyId in a body is ignored", async ({ request }) => {
    const internal = await thread(request, "internal");
    const base = `/api/projects/${projectId}/threads/${internal}`;
    const detail = await (await send(request, "GET", base, manager())).json();
    expect(detail.item.projectId).toBe(projectId);
    const voice = { kind: "voice", body: "", attachments: [{ storageKey: `companies/${alpha.id}/chat/${internal}/0f8fad5b-d9cb-469f-a165-70867728950e-v.webm`, originalName: "v.webm", mimeType: "audio/webm", durationSec: 4 }] };
    await expectStatus(await send(request, "POST", `${base}/messages`, as(alpha, "technician"), voice), 404);
    await expectStatus(await send(request, "POST", `${base}/messages`, manager(), voice), 403, "__i18n__:usage.featureDisabled");
    const foreignKey = `companies/${beta.id}/chat/${internal}/0f8fad5b-d9cb-469f-a165-70867728950e-x.pdf`;
    await expectValidationError(await send(request, "POST", `${base}/messages`, manager(), { kind: "file", body: "", attachments: [{ storageKey: foreignKey, originalName: "x.pdf", mimeType: "application/pdf" }] }), "attachments.0.storageKey");
    const signed = await (await send(request, "POST", `${base}/upload-presign`, manager(), { fileName: "a.pdf", mimeType: "application/pdf", size: 10, companyId: beta.id })).json();
    expect(signed.item.expiresIn).toBeLessThanOrEqual(300);
    expect(String(signed.item.storageKey).startsWith(`companies/${alpha.id}/chat/${internal}/`)).toBe(true);
    const posted = await (await send(request, "POST", `${base}/messages`, manager(), { body: "Mass assignment", companyId: beta.id, author: { type: "external", userId: beta.users.manager!.id }, deletedAt: new Date().toISOString() })).json();
    expect(posted.item.author).toMatchObject({ type: "user", userId: alpha.users.manager!.id });
    const page = await (await send(request, "GET", `${base}/messages`, manager())).json();
    expect(page.items.map((row: { body: string }) => row.body)).toContain("Mass assignment");
  });
});
