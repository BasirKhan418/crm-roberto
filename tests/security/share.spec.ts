/**
 * M03/B5: public share endpoints (/api/share/[token], /download; route class public-token): wrong, malformed,
 * expired and revoked tokens → 404 without data; metadata never carries ids or another company's data; downloads
 * respect maxDownloads; 30 requests / 10 minutes per IP + token → 429. Links are created for this spec (the seeded
 * active link is only read).
 */
import { expect, test, type APIRequestContext } from "@playwright/test";

import { alpha, as, beta, send } from "../api/helpers";

async function newLink(request: APIRequestContext, body: Record<string, unknown>): Promise<{ id: string; token: string }> {
  const response = await send(request, "POST", "/api/share-links", as(alpha), body);
  expect(response.status()).toBe(201);
  const item = (await response.json()).item as { _id: string; url: string };
  return { id: item._id, token: item.url.split("/share/")[1] };
}

test.describe("public share links", () => {
  test("wrong, malformed, expired and revoked tokens → 404 without data", async ({ request }) => {
    const wrong = `${alpha.share.activeToken.slice(0, -1)}1`;
    for (const token of [wrong, "short", "A".repeat(44), "%24where", alpha.share.expiredToken]) {
      for (const suffix of ["", "/download"]) {
        const response = await send(request, "GET", `/api/share/${token}${suffix}`);
        expect(response.status(), `${token}${suffix}`).toBe(404);
        expect(response.headers()["location"]).toBeUndefined();
        expect(await response.text()).not.toContain(alpha.name);
      }
    }
    const link = await newLink(request, { resourceType: "invoice_pdf", resourceId: alpha.invoices.issued });
    expect((await send(request, "GET", `/api/share/${link.token}`)).status()).toBe(200);
    expect((await send(request, "DELETE", `/api/share-links/${link.id}`, as(alpha))).status()).toBe(200);
    expect((await send(request, "GET", `/api/share/${link.token}`)).status()).toBe(404);
    expect((await send(request, "GET", `/api/share/${link.token}/download`)).status()).toBe(404);
  });

  test("metadata has only the file, the company name and the expiry (no ids, no other company)", async ({ request }) => {
    const response = await send(request, "GET", `/api/share/${alpha.share.activeToken}`);
    expect(response.status()).toBe(200);
    expect(response.headers()["x-robots-tag"]).toContain("noindex");
    const body = await response.json();
    expect(Object.keys(body.item).sort()).toEqual(["companyName", "downloadsRemaining", "expiresAt", "fileName", "mimeType", "size"]);
    const text = JSON.stringify(body);
    for (const marker of [alpha.id, alpha.documents.sitePlan, alpha.share.active, beta.name, beta.id]) expect(text).not.toContain(marker);
  });

  test("a max-2 link downloads twice, then 404 (PDF streamed)", async ({ request }) => {
    const link = await newLink(request, { resourceType: "quote_pdf", resourceId: alpha.quotes.sent, maxDownloads: 2 });
    try {
      for (let index = 0; index < 2; index += 1) {
        const download = await send(request, "GET", `/api/share/${link.token}/download`);
        expect(download.status()).toBe(200);
        expect(download.headers()["content-type"]).toBe("application/pdf");
        expect((await download.body()).subarray(0, 5).toString()).toBe("%PDF-");
      }
      expect((await send(request, "GET", `/api/share/${link.token}/download`)).status()).toBe(404);
      expect((await send(request, "GET", `/api/share/${link.token}`)).status()).toBe(404);
    } finally {
      await send(request, "DELETE", `/api/share-links/${link.id}`, as(alpha));
    }
  });

  test("rate limit: more than 30 requests in 10 minutes for one token → 429 with Retry-After", async ({ request }) => {
    const link = await newLink(request, { resourceType: "quote_pdf", resourceId: alpha.quotes.sent });
    try {
      const statuses: number[] = [];
      for (let index = 0; index < 31; index += 1) statuses.push((await send(request, "GET", `/api/share/${link.token}`)).status());
      expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
      const limited = await send(request, "GET", `/api/share/${link.token}`);
      expect(limited.status()).toBe(429);
      expect(Number(limited.headers()["retry-after"])).toBeGreaterThan(0);
    } finally {
      await send(request, "DELETE", `/api/share-links/${link.id}`, as(alpha));
    }
  });
});
