/**
 * M03/B4: document files (01-TESTING-STRATEGY §4.4 item 5): another company's version → 404 without a URL; the
 * presigned URL lives ≤ 300 s and a tampered or expired one is refused by storage; a deleted document → 404;
 * a storageKey with another company's prefix (or a traversal) is refused on create and on new versions.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";

import { alpha, as, beta, send } from "../api/helpers";

const downloadPath = (company: typeof alpha, versionId = company.documents.sitePlanV1) =>
  `/api/documents/${company.documents.sitePlan}/versions/${versionId}/download`;

async function upload(request: APIRequestContext, body: string): Promise<string> {
  const signed = await send(request, "POST", "/api/documents/upload-url", as(alpha), { fileName: "sec.pdf", mimeType: "application/pdf", size: body.length });
  const { uploadUrl, storageKey } = (await signed.json()).item as { uploadUrl: string; storageKey: string };
  expect((await request.put(uploadUrl, { data: Buffer.from(body), headers: { "content-type": "application/pdf" } })).status()).toBeLessThan(300);
  return storageKey;
}

test.describe("document files", () => {
  test("another company's document version → 404 for every Beta role, never a redirect", async ({ request }) => {
    for (const role of ["administrator", "manager", "standard_user", "technician", "read_only"] as const) {
      const response = await send(request, "GET", downloadPath(alpha), as(beta, role));
      expect(response.status(), role).toBe(404);
      expect(response.headers()["location"]).toBeUndefined();
      expect(await response.text()).not.toContain(alpha.id);
    }
  });

  test("presigned URL ≤ 300 s; tampered signature and wrong key refused by storage", async ({ request }) => {
    const before = Math.floor(Date.now() / 1000);
    const response = await send(request, "GET", downloadPath(alpha, alpha.documents.sitePlanV2), as(alpha, "technician"));
    expect(response.status()).toBe(302);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const location = new URL(response.headers()["location"]);
    const expires = Number(location.searchParams.get("expires"));
    expect(expires - before).toBeGreaterThan(0);
    expect(expires - before).toBeLessThanOrEqual(301);
    expect(location.pathname).toContain(`/companies/${alpha.id}/documents/`);
    expect((await request.get(location.toString())).status()).toBe(200);

    const tampered = new URL(location.toString());
    tampered.searchParams.set("sig", "0".repeat(64));
    expect((await request.get(tampered.toString())).status()).toBe(403);
    const otherKey = new URL(location.toString().replace(alpha.id, beta.id));
    expect((await request.get(otherKey.toString())).status()).toBe(403);
  });

  test("a deleted document's versions → 404", async ({ request }) => {
    const created = await send(request, "POST", "/api/documents", as(alpha), { storageKey: await upload(request, "%PDF-1.4\n% deleted\n"), name: "Security deleted doc" });
    expect(created.status()).toBe(201);
    const doc = (await created.json()).item as { _id: string; versions: Array<{ _id: string }> };
    expect((await send(request, "DELETE", `/api/documents/${doc._id}`, as(alpha))).status()).toBe(200);
    const response = await send(request, "GET", `/api/documents/${doc._id}/versions/${doc.versions[0]._id}/download`, as(alpha));
    expect(response.status()).toBe(404);
    expect(response.headers()["location"]).toBeUndefined();
  });

  test("storage keys of another company, outside the documents area or with traversal are refused", async ({ request }) => {
    const keys = [
      `companies/${beta.id}/documents/2026/11/seed-site-plan-v1-site-plan.pdf`,
      `companies/${alpha.id}/client-attachments/2026/11/x-a.pdf`,
      `companies/${alpha.id}/documents/../../${beta.id}/documents/2026/11/seed-site-plan-v1-site-plan.pdf`,
      `/etc/passwd`,
    ];
    for (const storageKey of keys) {
      const create = await send(request, "POST", "/api/documents", as(alpha), { storageKey, name: "Foreign key" });
      expect(create.status(), storageKey).toBe(400);
      const version = await send(request, "POST", `/api/documents/${alpha.documents.sitePlan}/versions`, as(alpha), { storageKey });
      expect(version.status(), storageKey).toBe(400);
    }
    // A key already used by a version cannot be attached again (no second record pointing at the same object).
    const reused = await send(request, "POST", "/api/documents", as(alpha), { storageKey: `companies/${alpha.id}/documents/2026/11/seed-site-plan-v1-site-plan.pdf`, name: "Reuse" });
    expect(reused.status()).toBe(409);
  });
});
