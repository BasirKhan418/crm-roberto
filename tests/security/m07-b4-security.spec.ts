/**
 * M07/B4 (T4): security of the amendment public link and of the amendment routes, against the real test server.
 *  - Beta's seeded sent amendment (construction OFF) answers 404 and is never consumed (only read here).
 *  - The company comes ONLY from the token's record: Alpha's link stays Alpha's whatever the caller's cookie or body
 *    (companyId in the body ignored); Beta's users cannot reach Alpha's amendments, Alpha's cannot reach Beta's.
 *  - A token is unusable after a decision (409), after a cancel (410, invalidated at once); unknown / malformed → 404.
 *  - Rate limit: 10 requests / minute per token (also for unknown tokens) → 429 with Retry-After.
 *  - Mass assignment of status / number / totals / signing / contract snapshots / appliedAt / companyId / projectId on
 *    PATCH is ignored; the field report never takes prices.
 *  - Signature limits: PNG data URL only, ≤ 300 KB decoded, not blank, ≤ 420 000 characters → 400, nothing consumed.
 *  - Responses are no-store and never carry storage keys, token hashes or internal people.
 * Expiry (validity passed → 410, expiry pass idempotent) needs a clock: tests/integration/construction/b4-amendments.test.ts.
 */
import { randomBytes } from "crypto";

import { expect, test } from "@playwright/test";
import sharp from "sharp";

import { alpha, as, beta, send } from "../api/helpers";
import { amendmentTokenFor, createOwnProject, deleteOwnProject, signaturePng, uniqueEmail, type OwnProject } from "../api/m07/b34-fixtures";

const ADD = { action: "add", description: "Évacuation EP", unit: "u", quantityDelta: 2, unitPriceExclTax: 5000, vatRate: 17 };
let own: OwnProject | null = null;
let signature = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  own = await createOwnProject(request, "M07 B4 security");
  signature = await signaturePng();
});

test.afterAll(async ({ request }) => {
  await deleteOwnProject(request, own);
});

async function sentAmendment(request: Parameters<typeof send>[0], title: string): Promise<{ id: string; token: string }> {
  const created = await send(request, "POST", `/api/projects/${own!.projectId}/amendments`, as(alpha, "manager"), { title, lines: [ADD] });
  expect(created.status(), await created.text()).toBe(201);
  const id = (await created.json()).item._id as string;
  const recipient = uniqueEmail("security");
  const sent = await send(request, "POST", `/api/projects/${own!.projectId}/amendments/${id}/send`, as(alpha, "manager"), { recipients: [recipient] });
  expect(sent.status(), await sent.text()).toBe(200);
  return { id, token: await amendmentTokenFor(request, recipient) };
}

test("Beta's seeded link (construction OFF) → 404, read only; unknown / malformed tokens → 404", async ({ request }) => {
  const response = await send(request, "GET", `/api/public/amendment/${beta.m07.sentAmendmentToken}`);
  expect(response.status()).toBe(404);
  const body = await response.json();
  expect(body).toMatchObject({ success: false, error: "not_found", message: "__i18n__:amendments.public.notFound" });
  expect(JSON.stringify(body)).not.toContain(beta.m07.sentAmendment);
  for (const token of ["A".repeat(43), "short", "%2E%2E%2Fadmin", "x".repeat(300)]) {
    expect((await send(request, "GET", `/api/public/amendment/${token}`)).status(), token).toBe(404);
    expect((await send(request, "POST", `/api/public/amendment/${token}/refuse`, {}, { reason: "x" })).status(), token).toBe(404);
  }
});

test("the company comes from the token only: Beta's cookie and a companyId in the body change nothing; cross-company routes 403 / 404", async ({ request }) => {
  const { id, token } = await sentAmendment(request, "Cross-tenant");
  const withBetaCookie = await send(request, "GET", `/api/public/amendment/${token}`, as(beta));
  expect(withBetaCookie.status()).toBe(200);
  const text = await withBetaCookie.text();
  expect(text).not.toContain(beta.name);
  expect(JSON.parse(text).project.number).toBeTruthy();
  // Beta's users: construction is off for Beta → 403 before any lookup; Alpha's users never see Beta's amendments.
  expect((await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${id}`, as(beta))).status()).toBe(403);
  expect((await send(request, "GET", `/api/projects/${beta.m07.journeyProject}/amendments/${beta.m07.sentAmendment}`, as(alpha))).status()).toBe(404);
  expect((await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${beta.m07.sentAmendment}`, as(alpha))).status()).toBe(404);
  const accepted = await send(request, "POST", `/api/public/amendment/${token}/accept`, as(beta), { signerName: "Signer", signatureDataUrl: signature, companyId: beta.id, status: "refused" });
  expect(accepted.status(), await accepted.text()).toBe(200);
  const item = (await (await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${id}`, as(alpha, "manager"))).json()).item;
  expect(item).toMatchObject({ status: "accepted", projectId: own!.projectId });
  // Reuse after the decision → 409 on every action, the GET shows the decision.
  for (const [path, body] of [
    ["accept", { signerName: "Again", signatureDataUrl: signature }],
    ["refuse", { reason: "Too late" }],
  ] as const) {
    const again = await send(request, "POST", `/api/public/amendment/${token}/${path}`, {}, body);
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toBe("already_decided");
  }
  expect((await (await send(request, "GET", `/api/public/amendment/${token}`)).json()).state).toBe("accepted");
});

test("cancel invalidates the link at once (410 on every method)", async ({ request }) => {
  const { id, token } = await sentAmendment(request, "Cancel me");
  expect((await send(request, "POST", `/api/projects/${own!.projectId}/amendments/${id}/cancel`, as(alpha, "manager"), {})).status()).toBe(200);
  expect((await send(request, "GET", `/api/public/amendment/${token}`)).status()).toBe(410);
  expect((await send(request, "POST", `/api/public/amendment/${token}/accept`, {}, { signerName: "X", signatureDataUrl: signature })).status()).toBe(410);
  const refused = await send(request, "POST", `/api/public/amendment/${token}/refuse`, {}, { reason: "x" });
  expect(refused.status()).toBe(410);
  expect(await refused.json()).toMatchObject({ error: "cancelled" });
  expect((await (await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${id}`, as(alpha, "manager"))).json()).item.status).toBe("cancelled");
});

test("signature limits: type, data URL, blank, > 300 KB decoded, > 420 000 characters → 400; nothing consumed", async ({ request }) => {
  const { id, token } = await sentAmendment(request, "Signature limits");
  const jpeg = `data:image/jpeg;base64,${(await sharp({ create: { width: 20, height: 20, channels: 3, background: "red" } }).jpeg().toBuffer()).toString("base64")}`;
  const noise = await sharp(randomBytes(320 * 320 * 3), { raw: { width: 320, height: 320, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  expect(noise.length).toBeGreaterThan(300 * 1024);
  const cases = [jpeg, "javascript:alert(1)", await signaturePng({ blank: true }), `data:image/png;base64,${noise.toString("base64")}`, `data:image/png;base64,${"A".repeat(430_000)}`];
  for (const signatureDataUrl of cases) {
    const response = await send(request, "POST", `/api/public/amendment/${token}/accept`, {}, { signerName: "Signer", signatureDataUrl });
    expect(response.status(), signatureDataUrl.slice(0, 30)).toBe(400);
  }
  expect((await send(request, "POST", `/api/public/amendment/${token}/accept`, {}, { signerName: "", signatureDataUrl: signature })).status()).toBe(400);
  expect((await (await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${id}`, as(alpha, "manager"))).json()).item.status).toBe("sent");
});

test("rate limit: 10 requests / minute per token (also unknown tokens) → 429 with Retry-After", async ({ request }) => {
  const { token } = await sentAmendment(request, "Rate limit");
  const statuses: number[] = [];
  for (let index = 0; index < 11; index += 1) statuses.push((await send(request, "GET", `/api/public/amendment/${token}`)).status());
  expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
  const limited = await send(request, "POST", `/api/public/amendment/${token}/refuse`, {}, { reason: "x" });
  expect(limited.status()).toBe(429);
  expect(Number(limited.headers()["retry-after"])).toBeGreaterThan(0);
  const unknown = randomBytes(32).toString("base64url");
  const unknownStatuses: number[] = [];
  for (let index = 0; index < 11; index += 1) unknownStatuses.push((await send(request, "GET", `/api/public/amendment/${unknown}`)).status());
  expect(unknownStatuses.slice(0, 10)).toEqual(Array(10).fill(404));
  expect(unknownStatuses[10]).toBe(429);
});

test("mass assignment ignored on PATCH and on the field report; responses never carry keys, hashes or people's emails", async ({ request }) => {
  const created = await send(request, "POST", `/api/projects/${own!.projectId}/amendments`, as(alpha, "manager"), { title: "Mass assignment", lines: [ADD], status: "accepted", number: "AVN-1999-001", companyId: beta.id });
  const item = (await created.json()).item;
  expect(item).toMatchObject({ status: "draft", number: null });
  const patched = await send(request, "PATCH", `/api/projects/${own!.projectId}/amendments/${item._id}`, as(alpha, "manager"), {
    status: "accepted",
    number: "AVN-1999-002",
    totals: { netExclTax: 1, vat: 0, netInclTax: 1 },
    contractTotalsBefore: { exclTax: 1, inclTax: 1 },
    contractTotalsAfter: { exclTax: 2, inclTax: 2 },
    signing: { tokenHash: "f".repeat(64), decision: "accepted", usedAt: new Date().toISOString() },
    appliedAt: new Date().toISOString(),
    companyId: beta.id,
    projectId: beta.m07.journeyProject,
    deletedAt: new Date().toISOString(),
    lines: [{ ...ADD, totalExclTax: 1, vatAmount: 1, totalInclTax: 2 }],
  });
  expect(patched.status(), await patched.text()).toBe(200);
  const after = (await patched.json()).item;
  expect(after).toMatchObject({ status: "draft", number: null, projectId: own!.projectId, appliedAt: null, totals: { netExclTax: 10000, vat: 1700, netInclTax: 11700 }, contractTotalsBefore: { exclTax: null }, signing: { decision: null } });
  expect(after.lines[0]).toMatchObject({ totalExclTax: 10000, vatAmount: 1700, totalInclTax: 11700 });
  expect((await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${item._id}`, as(alpha))).status()).toBe(200);

  const reported = await send(request, "POST", `/api/projects/${own!.projectId}/amendments/report`, as(alpha, "technician"), { title: "Report", lines: [ADD], suggestedLines: [{ description: "x", unitPriceExclTax: 1 }], status: "draft" });
  expect((await reported.json()).item).toMatchObject({ status: "reported", lines: [] });

  const { id, token } = await sentAmendment(request, "No keys");
  for (const response of [await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${id}`, as(alpha, "manager")), await send(request, "GET", `/api/public/amendment/${token}`)]) {
    const text = await response.text();
    expect(text).not.toContain("tokenHash");
    expect(text).not.toContain("StorageKey");
    expect(text).not.toContain(alpha.users.manager!.email);
  }
  const publicResponse = await send(request, "GET", `/api/public/amendment/${token}`);
  expect(publicResponse.headers()["cache-control"]).toBe("no-store");
  expect(publicResponse.headers()["x-robots-tag"]).toContain("noindex");
  const publicBody = await publicResponse.json();
  expect(JSON.stringify({ ...publicBody, pdfUrl: null })).not.toContain("companies/");
});
