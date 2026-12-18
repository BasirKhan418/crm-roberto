/**
 * M07/B6 (T4): completion reports — security (01-TESTING-STRATEGY §4.4).
 * - Registration: every completion route is classified as declared; company handlers go through
 *   authorizeCompanyRoute(moduleKey "completion", feature "construction") + the project gate; public handlers read
 *   no session and go through completionPublicGuard (rate limit + token → report → company).
 * - Token isolation: each token reaches only its own report; unknown / malformed tokens → 404; Beta has no access.
 * - One-time decision: reuse after signing → 409; expired → 410 (the expiry of a report THIS spec created is moved
 *   into the past directly in the test database, the only way to reach it without waiting days).
 * - Technician not on the project → 404; rate limit → 429; signature size / type limits → 400;
 *   mass assignment of status / signature / pdf fields / companyId / version ignored.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext } from "@playwright/test";
import mongoose from "mongoose";

import { SIGNATURE_DATA_URL } from "../fixtures/signatures/signature";
import { alpha, as, beta, send } from "../api/helpers";
import { ROUTE_CLASSIFICATION } from "./route-classification";
import { ROUTES } from "./route-manifest";
import { removeOwnProject } from "../api/m07/m07-cleanup";

test.describe.configure({ mode: "serial" });

const B6_ROUTES: Record<string, "company" | "public-token"> = {
  "/api/projects/[id]/completion-reports": "company",
  "/api/projects/[id]/completion-reports/[reportId]": "company",
  "/api/projects/[id]/completion-reports/[reportId]/sign-onsite": "company",
  "/api/projects/[id]/completion-reports/[reportId]/send-remote": "company",
  "/api/projects/[id]/completion-reports/[reportId]/new-version": "company",
  "/api/projects/[id]/completion-reports/[reportId]/pdf": "company",
  "/api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve": "company",
  "/api/public/completion/[token]": "public-token",
  "/api/public/completion/[token]/preview": "public-token",
  "/api/public/completion/[token]/sign": "public-token",
  "/api/public/completion/[token]/refuse": "public-token",
};

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

test.describe("registration", () => {
  test("every completion route is classified as declared and uses the matching guard", () => {
    const discovered = ROUTES.filter((route) => route.url.startsWith("/api/projects/[id]/completion-reports") || route.url.startsWith("/api/public/completion"));
    expect(discovered.map((route) => route.url).sort()).toEqual(Object.keys(B6_ROUTES).sort());
    for (const route of discovered) {
      const expected = B6_ROUTES[route.url];
      expect(ROUTE_CLASSIFICATION[route.url], route.url).toBe(expected);
      const source = read(route.file);
      expect(source, route.url).not.toMatch(/companyId:\s*(body|parsed\.data|input|request|searchParams)/);
      if (expected === "company") {
        const guards = [...source.matchAll(/authorizeCompanyRoute\(\{ moduleKey: COMPLETION_MODULE, action: "(view|create|edit|manage)", feature: "construction" \}\)/g)];
        expect(guards.length, `${route.url}: one completion guard per handler`).toBe(route.methods.length);
        expect(source, route.url).toMatch(/completionGate\(auth, id[,)]/); // I4 (18 Dec): `{ write: … }` options after the id
      } else {
        expect(source, route.url).not.toMatch(/authorizeCompanyRoute|useMe|getMe|cookies\(/);
        expect([...source.matchAll(/completionPublicGuard\(request, token/g)].length, route.url).toBe(route.methods.length);
      }
    }
  });
});

let projectA = "";
let projectB = "";
let reportA = "";
let reportB = "";
let tokenA = "";
let tokenB = "";

/** Projects this spec creates, soft-deleted at the end (m07-cleanup: the seeded /projects page 1 stays as it was). */
const ownProjects: string[] = [];

test.afterAll(async ({ request }) => {
  for (const id of ownProjects) await removeOwnProject(request, id);
});

async function project(request: APIRequestContext, name: string, extra: Record<string, unknown> = {}) {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name, clientId: alpha.clients[0], ...extra });
  expect(response.status(), await response.text()).toBe(201);
  const id = String((await response.json()).item._id);
  ownProjects.push(id);
  return id;
}

async function sentReport(request: APIRequestContext, projectId: string, summary: string) {
  const created = await send(request, "POST", `/api/projects/${projectId}/completion-reports`, as(alpha, "manager"), { summary });
  expect(created.status(), await created.text()).toBe(201);
  const reportId = String((await created.json()).item._id);
  const sent = await send(request, "POST", `/api/projects/${projectId}/completion-reports/${reportId}/send-remote`, as(alpha, "manager"), { recipients: ["b6-security@client.test"] });
  expect(sent.status(), await sent.text()).toBe(200);
  return { reportId, token: String((await sent.json()).link).split("/completion/")[1] };
}

const pub = (token: string, rest = "") => `/api/public/completion/${token}${rest}`;

test.describe("tokens and decisions", () => {
  test.beforeAll(async ({ request }) => {
    projectA = await project(request, "B6 security A");
    projectB = await project(request, "B6 security B");
    ({ reportId: reportA, token: tokenA } = await sentReport(request, projectA, "Summary of report A"));
    ({ reportId: reportB, token: tokenB } = await sentReport(request, projectB, "Summary of report B"));
  });

  test("token isolation: each token reaches only its own report; unknown / malformed → 404; Beta cannot read Alpha's report", async ({ request }) => {
    const a = (await (await send(request, "GET", pub(tokenA))).json()).item;
    const b = (await (await send(request, "GET", pub(tokenB))).json()).item;
    expect(a.summary).toBe("Summary of report A");
    expect(b.summary).toBe("Summary of report B");
    expect(JSON.stringify(a)).not.toContain("report B");
    for (const bad of ["A".repeat(43), "short", `${tokenA.slice(0, -1)}x`]) expect((await send(request, "GET", pub(bad))).status(), bad).toBe(404);
    expect((await send(request, "GET", `/api/projects/${projectA}/completion-reports/${reportA}`, as(beta))).status()).toBe(403);
    expect((await send(request, "GET", `/api/projects/${projectA}/completion-reports/${reportA}`, as(alpha, "manager"))).status()).toBe(200);
    // A token is never accepted on another report's internal routes, and a report id never works as a token.
    expect((await send(request, "GET", pub(reportA))).status()).toBe(404);
  });

  test("signing with B's token never touches A; reuse after signing → 409", async ({ request }) => {
    const signed = await send(request, "POST", pub(tokenB, "/sign"), {}, { signerName: "Customer B", signatureDataUrl: SIGNATURE_DATA_URL, status: "draft", companyId: beta.id, pdfSha256: "0".repeat(64), version: 9 });
    expect(signed.status(), await signed.text()).toBe(200);
    const a = (await (await send(request, "GET", `/api/projects/${projectA}/completion-reports/${reportA}`, as(alpha))).json()).item;
    const b = (await (await send(request, "GET", `/api/projects/${projectB}/completion-reports/${reportB}`, as(alpha))).json()).item;
    expect(a.status).toBe("sent");
    expect(b.status).toBe("signed");
    expect(b.version).toBe(1);
    expect(b.pdfSha256).not.toBe("0".repeat(64));
    expect((await send(request, "POST", pub(tokenB, "/sign"), {}, { signerName: "Replay", signatureDataUrl: SIGNATURE_DATA_URL })).status()).toBe(409);
    expect((await send(request, "POST", pub(tokenB, "/refuse"), {}, { reason: "Replay" })).status()).toBe(409);
  });

  test("signature limits: oversize PNG, JPEG, SVG, non-string, blank → 400; nothing signed", async ({ request }) => {
    const oversize = `data:image/png;base64,iVBORw0KGgo${"A".repeat(420_000)}`;
    for (const signatureDataUrl of [oversize, "data:image/jpeg;base64,/9j/4AAQSkZJRg==", "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", 12345, { evil: true }]) {
      const response = await send(request, "POST", pub(tokenA, "/sign"), {}, { signerName: "Limits", signatureDataUrl });
      expect(response.status(), String(signatureDataUrl).slice(0, 30)).toBe(400);
    }
    expect((await (await send(request, "GET", pub(tokenA))).json()).item.status).toBe("sent");
  });

  test("expired link → 410 on GET, sign and refuse", async ({ request }) => {
    const env = read(".env.test.local");
    const uri = JSON.parse(env.match(/^MONGO_URI=(.*)$/m)![1]) as string;
    expect(uri).toMatch(/^mongodb:\/\/(127\.0\.0\.1|localhost)/);
    const connection = await mongoose.createConnection(uri).asPromise();
    try {
      const result = await connection.collection("completionreports").updateOne({ _id: new mongoose.Types.ObjectId(reportA) }, { $set: { "signature.tokenExpiresAt": new Date(Date.now() - 60_000) } });
      expect(result.modifiedCount).toBe(1);
    } finally {
      await connection.close();
    }
    for (const [method, url, body] of [
      ["GET", pub(tokenA), undefined],
      ["POST", pub(tokenA, "/sign"), { signerName: "Late", signatureDataUrl: SIGNATURE_DATA_URL }],
      ["POST", pub(tokenA, "/refuse"), { reason: "Late" }],
      ["GET", pub(tokenA, "/preview"), undefined],
    ] as const) {
      const response = await send(request, method, url, {}, body);
      expect(response.status(), url).toBe(410);
      expect((await response.json()).message).toBe("__i18n__:completion.public.expired");
    }
  });

  test("rate limit: 20 requests / minute per token, then 429 with Retry-After", async ({ request }) => {
    const token = `RateLimit${Date.now()}`.padEnd(43, "q");
    for (let index = 0; index < 20; index += 1) expect((await send(request, "GET", pub(token))).status()).toBe(404);
    const limited = await send(request, "GET", pub(token));
    expect(limited.status()).toBe(429);
    expect(Number(limited.headers()["retry-after"])).toBeGreaterThan(0);
  });
});

test.describe("internal routes", () => {
  test("technician not on the project → 404 on every completion route; supervisor technician → allowed", async ({ request }) => {
    const technician = alpha.users.technician!;
    const open = await project(request, "B6 security (no team)");
    const mine = await project(request, "B6 security (technician supervises)", { supervisorId: technician.id });
    const created = await send(request, "POST", `/api/projects/${open}/completion-reports`, as(alpha, "manager"), {});
    const reportId = String((await created.json()).item._id);
    for (const [method, url] of [
      ["GET", `/api/projects/${open}/completion-reports`],
      ["POST", `/api/projects/${open}/completion-reports`],
      ["GET", `/api/projects/${open}/completion-reports/${reportId}`],
      ["PATCH", `/api/projects/${open}/completion-reports/${reportId}`],
      ["POST", `/api/projects/${open}/completion-reports/${reportId}/sign-onsite`],
      ["GET", `/api/projects/${open}/completion-reports/${reportId}/pdf`],
    ] as const) {
      expect((await send(request, method, url, as(alpha, "technician"), method === "GET" ? undefined : { signerName: "x", signatureDataUrl: SIGNATURE_DATA_URL })).status(), `${method} ${url}`).toBe(404);
    }
    expect((await send(request, "POST", `/api/projects/${mine}/completion-reports`, as(alpha, "technician"), {})).status()).toBe(201);
  });

  test("mass assignment: status / signature / pdf / snapshot / version / companyId in bodies are ignored", async ({ request }) => {
    const projectId = await project(request, "B6 security mass assignment");
    const created = await send(request, "POST", `/api/projects/${projectId}/completion-reports`, as(alpha, "manager"), {
      status: "signed",
      version: 5,
      supersedesId: reportA,
      companyId: beta.id,
      clientId: beta.clients[0],
      pdfStorageKey: `companies/${beta.id}/x.pdf`,
      pdfSha256: "c".repeat(64),
      signature: { method: "remote", tokenHash: "d".repeat(64) },
      archivedDocumentIds: { project: reportA },
      workSnapshot: [{ workItemId: reportA, description: "Injected", contractQuantity: 1 }],
    });
    expect(created.status(), await created.text()).toBe(201);
    const item = (await created.json()).item;
    expect(item).toMatchObject({ status: "draft", version: 1, supersedesId: null, clientId: alpha.clients[0], pdfSha256: null, signature: { method: null }, archivedDocumentIds: { project: null, client: null }, workSnapshot: [] });
    const patched = await send(request, "PATCH", `/api/projects/${projectId}/completion-reports/${item._id}`, as(alpha, "manager"), { status: "signed", signature: { signerName: "Injected" }, pdfSha256: "e".repeat(64), companyId: beta.id, version: 3, sentTo: ["x@evil.test"] });
    expect(patched.status()).toBe(200);
    expect((await patched.json()).item).toMatchObject({ status: "draft", version: 1, pdfSha256: null, sentTo: [], signature: { signerName: null } });
    const signed = await send(request, "POST", `/api/projects/${projectId}/completion-reports/${item._id}/sign-onsite`, as(alpha, "manager"), { signerName: "Real", signatureDataUrl: SIGNATURE_DATA_URL, companyId: beta.id, status: "refused", pdfSha256: "f".repeat(64), signature: { method: "remote" } });
    expect(signed.status(), await signed.text()).toBe(200);
    const result = (await signed.json()).item;
    expect(result).toMatchObject({ status: "signed", signature: { method: "onsite", signerName: "Real" } });
    expect(result.pdfSha256).not.toBe("f".repeat(64));
  });
});
