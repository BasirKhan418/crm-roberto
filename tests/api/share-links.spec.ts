/**
 * M03/B5: API contract of /api/share-links* (01-TESTING-STRATEGY §4.3). Alpha only; links created here are revoked;
 * the seeded active link is never revoked. Email lands in the test outbox. Feature-off checks live in
 * m02-feature-flags.spec.ts; public-endpoint attacks in tests/security/share.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "./helpers";

const linkSchema = z
  .object({
    _id: z.string(),
    companyId: z.string(),
    resourceType: z.enum(["document_version", "quote_pdf", "invoice_pdf"]),
    resourceId: z.string(),
    expiresAt: z.string(),
    downloadCount: z.number(),
    status: z.enum(["active", "expired", "revoked", "exhausted"]),
    createdBy: z.string(),
  })
  .passthrough();
const created = z.object({ success: z.literal(true), item: linkSchema.extend({ url: z.string().regex(/\/share\/[A-Za-z0-9_-]{43}$/) }) }).strict();
const listSchema = z.object({ success: z.literal(true), items: z.array(linkSchema), pagination: z.object({ total: z.number() }).passthrough() }).strict();

test.describe("/api/share-links", () => {
  test("401 / 403 per resource module / 400 / 404", async ({ request }) => {
    const quoteBody = { resourceType: "quote_pdf", resourceId: alpha.quotes.sent };
    await expectStatus(await send(request, "POST", "/api/share-links", {}, quoteBody), 401);
    expect([401, 403]).toContain((await send(request, "POST", "/api/share-links", as(alpha, "external_accountant"), quoteBody)).status());
    // Technician: documents:view only → cannot share a document version nor a quote (no quotes:view).
    await expectStatus(await send(request, "POST", "/api/share-links", as(alpha, "technician"), { resourceType: "document_version", resourceId: alpha.documents.sitePlan, documentVersionId: alpha.documents.sitePlanV2 }), 403);
    await expectStatus(await send(request, "POST", "/api/share-links", as(alpha, "technician"), quoteBody), 403);
    await expectValidationError(await send(request, "POST", "/api/share-links", as(alpha), { ...quoteBody, expiresInHours: 0 }), "expiresInHours");
    await expectValidationError(await send(request, "POST", "/api/share-links", as(alpha), { ...quoteBody, maxDownloads: 101 }), "maxDownloads");
    await expectValidationError(await send(request, "POST", "/api/share-links", as(alpha), { resourceType: "document_version", resourceId: alpha.documents.sitePlan }), "documentVersionId");
    await expectStatus(await send(request, "POST", "/api/share-links", as(alpha), { resourceType: "quote_pdf", resourceId: beta.quotes.sent }), 404);
    await expectStatus(await send(request, "POST", "/api/share-links", as(alpha), { resourceType: "invoice_pdf", resourceId: UNKNOWN_ID }), 404);
    await expectStatus(await send(request, "DELETE", `/api/share-links/${UNKNOWN_ID}`, as(alpha)), 404);
    await expectStatus(await send(request, "DELETE", `/api/share-links/${beta.share.active}`, as(alpha)), 404);
  });

  test("create (URL once) → list (no token) → public metadata → email → revoke → public 404", async ({ request }) => {
    const admin = as(alpha);
    const response = await send(request, "POST", "/api/share-links", as(alpha, "secretary"), { resourceType: "quote_pdf", resourceId: alpha.quotes.sent, expiresInHours: 24, maxDownloads: 3, companyId: beta.id });
    expect(response.status()).toBe(201);
    const link = created.parse(await response.json()).item;
    const token = link.url.split("/share/")[1];
    try {
      expect(link).toMatchObject({ companyId: alpha.id, status: "active", downloadCount: 0, maxDownloads: 3 });
      const hours = (new Date(link.expiresAt).getTime() - Date.now()) / 3600_000;
      expect(hours).toBeGreaterThan(23.9);
      expect(hours).toBeLessThanOrEqual(24);

      const list = listSchema.parse(await (await send(request, "GET", `/api/share-links?resourceType=quote_pdf&resourceId=${alpha.quotes.sent}`, admin)).json());
      expect(list.items.map((item) => item._id)).toContain(link._id);
      expect(JSON.stringify(list)).not.toContain(token);
      expect(JSON.stringify(list)).not.toContain("tokenHash");

      const metadata = await send(request, "GET", new URL(link.url).pathname.replace("/share/", "/api/share/"));
      expect(metadata.status()).toBe(200);
      expect((await metadata.json()).item).toMatchObject({ companyName: alpha.name, mimeType: "application/pdf", downloadsRemaining: 3 });

      const emailed = await send(request, "POST", `/api/share-links/${link._id}/email`, as(alpha, "secretary"), { to: ["client@example.test"], message: "Here is the quote.", token, locale: "en" });
      expect(emailed.status()).toBe(200);
      const outbox = (await (await send(request, "GET", "/api/__test__/outbox")).json()) as { items?: Array<{ to: string[]; subject: string; text: string }> };
      const message = (outbox.items ?? []).find((entry) => entry.text?.includes(link.url));
      expect(message?.to).toEqual(["client@example.test"]);
      expect(message?.subject).toContain("shared");
      expect(message?.text).toContain(link.url);
      await expectValidationError(await send(request, "POST", `/api/share-links/${link._id}/email`, admin, { to: ["not-an-email"], token }), "to.0");
    } finally {
      await send(request, "DELETE", `/api/share-links/${link._id}`, admin);
    }
    const revoked = listSchema.parse(await (await send(request, "GET", `/api/share-links?resourceType=quote_pdf&resourceId=${alpha.quotes.sent}`, admin)).json());
    expect(revoked.items.find((item) => item._id === link._id)?.status).toBe("revoked");
    expect((await send(request, "GET", `/api/share/${token}`)).status()).toBe(404);
  });

  test("seeded links: the active one lists as active, the expired one as expired", async ({ request }) => {
    const docs = listSchema.parse(await (await send(request, "GET", `/api/share-links?resourceType=document_version&resourceId=${alpha.documents.sitePlan}`, as(alpha))).json());
    expect(docs.items.find((item) => item._id === alpha.share.active)?.status).toBe("active");
    const quotes = listSchema.parse(await (await send(request, "GET", `/api/share-links?resourceType=quote_pdf&resourceId=${alpha.quotes.sent}`, as(alpha))).json());
    expect(quotes.items.find((item) => item._id === alpha.share.expired)?.status).toBe("expired");
    await expectStatus(await send(request, "GET", `/api/share-links?resourceType=quote_pdf&resourceId=${beta.quotes.sent}`, as(alpha)), 404);
  });
});
