/**
 * M04/T3: the API contract cells the B-step specs did not cover (01-TESTING-STRATEGY §4.3 × every M04 route):
 * 401 / 403 role / 404 unknown and foreign id on every tender route and method, the retry happy path (a failed
 * extraction is queued again: 202), the delete response shape, `?download=1` on the original, and work items
 * without any money key for a standard_user team member (M04 §7 T3). Alpha only; every record created here is
 * deleted. Feature-off (Beta) is in m02-feature-flags.spec.ts.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, send, UNKNOWN_ID, type Role } from "../helpers";
import { removeOwnProject } from "../m07/m07-cleanup";
import { removeOwnQuote } from "../m07/m07-cleanup";

const MONEY_KEYS = ["unitPriceExcludingTax", "vatRate", "contractAmountExcludingTax"];
const retryResponse = z.object({ success: z.literal(true), tender: z.object({ id: z.string(), status: z.enum(["queued", "failed"]) }).strict() }).strict();
const deleteResponse = z.object({ success: z.literal(true), item: z.object({ _id: z.string() }).strict() }).strict();

const id = alpha.tenders.review;
const ROUTES: Array<[method: "GET" | "POST" | "DELETE", path: string, body?: unknown]> = [
  ["POST", "/api/tenders", { title: "x", storageKey: "x", fileName: "a.csv", mimeType: "text/csv", sizeBytes: 1 }],
  ["GET", `/api/tenders/${id}/status`],
  ["GET", `/api/tenders/${id}/original`],
  ["POST", `/api/tenders/${id}/retry`],
  ["DELETE", `/api/tenders/${id}`],
];

/** Uploads a CSV that holds only a header row: the extraction ends "failed" (no_rows), which retry accepts. */
async function failedTender(request: APIRequestContext): Promise<string> {
  const csv = `N°;Désignation;Unité;Quantité;${randomUUID()}\n`;
  const signed = await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName: "empty.csv", mimeType: "text/csv", sizeBytes: Buffer.byteLength(csv) });
  expect(signed.status(), await signed.text()).toBe(200);
  const { item } = await signed.json();
  expect((await request.put(item.uploadUrl, { data: Buffer.from(csv), headers: { "content-type": "text/csv" } })).status()).toBeLessThan(300);
  const created = await send(request, "POST", "/api/tenders", as(alpha), { title: `Empty ${randomUUID()}`, storageKey: item.storageKey, fileName: "empty.csv", mimeType: "text/csv", sizeBytes: Buffer.byteLength(csv) });
  expect(created.status(), await created.text()).toBe(202);
  const tenderId = (await created.json()).tender.id as string;
  await expect.poll(async () => (await (await send(request, "GET", `/api/tenders/${tenderId}/status`, as(alpha))).json()).item.status, { timeout: 30_000 }).toBe("failed");
  return tenderId;
}

test.describe("M04 API contract gaps", () => {
  test("401 without a session on every tender route not covered by the B-step specs", async ({ request }) => {
    for (const [method, path, body] of ROUTES) {
      expect((await send(request, method, path, {}, body)).status(), `${method} ${path}`).toBe(401);
    }
  });

  test("403 by role: technician and standard_user have no tenders access; secretary / read_only cannot create, retry or delete", async ({ request }) => {
    const denied: Array<[Role, (typeof ROUTES)[number]]> = [
      ...(["technician", "standard_user"] as const).flatMap((role) => ROUTES.map((route) => [role, route] as [Role, (typeof ROUTES)[number]])),
      ...(["secretary", "read_only"] as const).flatMap((role) => ROUTES.filter(([method]) => method !== "GET").map((route) => [role, route] as [Role, (typeof ROUTES)[number]])),
    ];
    for (const [role, [method, path, body]] of denied) {
      expect((await send(request, method, path, as(alpha, role), body)).status(), `${role} ${method} ${path}`).toBe(403);
    }
    // View roles read the status and the original.
    for (const role of ["secretary", "read_only"] as const) {
      await expectStatus(await send(request, "GET", `/api/tenders/${id}/status`, as(alpha, role)), 200);
      await expectStatus(await send(request, "GET", `/api/tenders/${id}/original`, as(alpha, role)), 302);
    }
  });

  test("404 for an unknown, a malformed and another company's id on DELETE and retry (no Beta data)", async ({ request }) => {
    for (const tenderId of [UNKNOWN_ID, "not-an-id", beta.tenders.review]) {
      for (const [method, path] of [
        ["DELETE", `/api/tenders/${tenderId}`],
        ["POST", `/api/tenders/${tenderId}/retry`],
        ["GET", `/api/tenders/${tenderId}/status`],
      ] as const) {
        const response = await send(request, method, path, as(alpha));
        expect(response.status(), `${method} ${path}`).toBe(404);
        expect(await response.text()).not.toContain(beta.tenders.review);
      }
    }
  });

  test("retry: a failed extraction is queued again (202) and the failed tender can be deleted ({_id})", async ({ request }) => {
    const tenderId = await failedTender(request);
    try {
      const status = (await (await send(request, "GET", `/api/tenders/${tenderId}/status`, as(alpha))).json()).item;
      expect(status.error).toBe("__i18n__:tenders.errors.no_rows");
      const retried = await send(request, "POST", `/api/tenders/${tenderId}/retry`, as(alpha, "manager"));
      expect(retried.status(), await retried.text()).toBe(202);
      expect(retryResponse.parse(await retried.json()).tender).toEqual({ id: tenderId, status: "queued" });
      // The same header-only file fails again: retry stays available (409 only while not failed).
      await expect.poll(async () => (await (await send(request, "GET", `/api/tenders/${tenderId}/status`, as(alpha))).json()).item.status, { timeout: 30_000 }).toBe("failed");
    } finally {
      const deleted = await send(request, "DELETE", `/api/tenders/${tenderId}`, as(alpha));
      expect(deleted.status()).toBe(200);
      expect(deleteResponse.parse(await deleted.json()).item._id).toBe(tenderId);
    }
    await expectStatus(await send(request, "POST", `/api/tenders/${tenderId}/retry`, as(alpha)), 404);
  });

  // The disposition itself (inline vs attachment) is asserted in tests/integration/tenders/original-route.test.ts:
  // the local test storage driver does not set Content-Disposition (only S3 does).
  test("original: ?download=1 redirects to a presigned URL (≤ 300 s) serving the uploaded bytes", async ({ request }) => {
    const response = await send(request, "GET", `/api/tenders/${id}/original?download=1`, as(alpha));
    expect(response.status()).toBe(302);
    const location = new URL(response.headers()["location"]);
    expect(Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
    const file = await request.get(location.toString());
    expect(file.status()).toBe(200);
    expect(await file.text()).toContain("Décapage de la terre végétale");
  });

  test("work items: a standard_user team member gets them WITHOUT any money key", async ({ request }) => {
    const created = await send(request, "POST", "/api/quotes", as(alpha), {
      clientId: alpha.clients[0],
      subject: `Standard user work items ${randomUUID()}`,
      lineItems: [{ kind: "item", number: "1", level: 0, unit: "u", name: "Pose", quantity: 2, unitPriceExcludingTax: 5000, vatRate: 17 }],
    });
    expect(created.status(), await created.text()).toBe(201);
    const quoteId = (await created.json()).data._id as string;
    let projectId: string | null = null;
    try {
      for (const to of ["sent", "accepted"]) await expectStatus(await send(request, "PATCH", `/api/quotes/${quoteId}/status`, as(alpha), { to }), 200);
      const response = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, as(alpha), { status: "planned", teamUserIds: [alpha.users.standard_user!.id] });
      expect(response.status(), await response.text()).toBe(201);
      projectId = (await response.json()).project._id as string;
      const list = await send(request, "GET", `/api/projects/${projectId}/work-items`, as(alpha, "standard_user"));
      expect(list.status()).toBe(200);
      const text = await list.text();
      expect(JSON.parse(text).items).toHaveLength(1);
      for (const key of MONEY_KEYS) expect(text).not.toContain(key);
      // A money key in the PATCH body is not writable without projectFinancials (M03-D66): the stored price is unchanged.
      const itemId = JSON.parse(text).items[0]._id as string;
      const patched = await send(request, "PATCH", `/api/work-items/${itemId}`, as(alpha, "standard_user"), { status: "in_progress", unitPriceExcludingTax: 1 });
      expect(patched.status(), await patched.text()).toBe(200);
      const patchedText = await patched.text();
      expect(JSON.parse(patchedText).item.status).toBe("in_progress");
      for (const key of MONEY_KEYS) expect(patchedText).not.toContain(key);
      const manager = await (await send(request, "GET", `/api/projects/${projectId}/work-items`, as(alpha, "manager"))).json();
      expect(manager.items[0]).toMatchObject({ status: "in_progress", unitPriceExcludingTax: 5000, contractAmountExcludingTax: 10000 });
    } finally {
      // A planned project is cancelled before its soft delete (canDeleteProject: draft or cancelled only).
      await removeOwnProject(request, projectId);
      await removeOwnQuote(request, quoteId);
    }
  });
});
