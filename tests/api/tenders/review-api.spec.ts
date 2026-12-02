/**
 * M04/B5: API contract of the tender review (PATCH rows, reset-row) and validation into a quote. Alpha only
 * (construction on); each test uploads its own tender (the seeded one is shared). A validated tender cannot be
 * deleted (it produced a quote), so the happy path deletes its quote and leaves the validated tender.
 * Feature-off (Beta) lives in m02-feature-flags.spec.ts; role-matrix overrides in tests/integration/tenders.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const rowSchema = z
  .object({
    rowId: z.string(),
    order: z.number(),
    originalOrder: z.number(),
    kind: z.enum(["section", "item", "note", "subtotal"]),
    number: z.string().nullable(),
    level: z.number(),
    parentRowId: z.string().nullable(),
    description: z.string(),
    unit: z.string().nullable(),
    quantity: z.number().nullable(),
    unitPriceExcludingTax: z.number().nullable(),
    vatRate: z.number().nullable(),
    issues: z.array(z.string()),
    editedByUser: z.boolean(),
    hidden: z.boolean(),
  })
  .passthrough();
const tenderResponse = z
  .object({
    success: z.literal(true),
    tender: z
      .object({
        _id: z.string(),
        status: z.string(),
        updatedAt: z.string(),
        rows: z.array(rowSchema),
        stats: z.object({ rowCount: z.number(), itemCount: z.number(), sectionCount: z.number(), issueCount: z.number() }).passthrough(),
        original: z.object({ fileName: z.string() }).passthrough(),
      })
      .passthrough(),
  })
  .strict();
const validatedResponse = z
  .object({
    success: z.literal(true),
    quote: z.object({ _id: z.string().regex(/^[a-f0-9]{24}$/), quoteNumber: z.string() }).strict(),
    tender: z.object({ _id: z.string(), status: z.literal("validated"), quoteId: z.string() }).passthrough(),
  })
  .strict();

type Row = z.infer<typeof rowSchema>;
const asEdit = (row: Row) => ({
  rowId: row.rowId,
  kind: row.kind,
  number: row.number,
  description: row.description,
  unit: row.unit,
  quantity: row.quantity,
  unitPriceExcludingTax: row.unitPriceExcludingTax,
  vatRate: row.vatRate,
  hidden: row.hidden,
});

/** Uploads a small CSV BOQ (unique last line) and waits for the review state. */
async function reviewTender(request: APIRequestContext) {
  const csv = `N°;Désignation;Unité;Quantité\n1;TERRASSEMENTS;;\n1.1;Décapage;m²;12,5\n1.2;Remblai;m3;\n${randomUUID()}\n`;
  const signed = await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName: "review.csv", mimeType: "text/csv", sizeBytes: Buffer.byteLength(csv) });
  const { item } = await signed.json();
  expect((await request.put(item.uploadUrl, { data: Buffer.from(csv), headers: { "content-type": "text/csv" } })).status()).toBeLessThan(300);
  const created = await send(request, "POST", "/api/tenders", as(alpha), { title: `Review ${randomUUID()}`, storageKey: item.storageKey, fileName: "review.csv", mimeType: "text/csv", sizeBytes: Buffer.byteLength(csv) });
  expect(created.status(), await created.text()).toBe(202);
  const id = (await created.json()).tender.id as string;
  await expect.poll(async () => (await (await send(request, "GET", `/api/tenders/${id}/status`, as(alpha))).json()).item.status, { timeout: 30_000 }).toBe("review");
  return tenderResponse.parse(await (await send(request, "GET", `/api/tenders/${id}`, as(alpha))).json()).tender;
}

test.describe("tender review and validation", () => {
  test("401 without a session; 403 for roles without tenders edit/create (secretary and read_only view only)", async ({ request }) => {
    const id = alpha.tenders.review;
    const rows = { rows: [], baseUpdatedAt: new Date().toISOString() };
    await expectStatus(await send(request, "PATCH", `/api/tenders/${id}/rows`, {}, rows), 401);
    await expectStatus(await send(request, "POST", `/api/tenders/${id}/reset-row`, {}, { rowId: "x" }), 401);
    await expectStatus(await send(request, "POST", `/api/tenders/${id}/validate`, {}, { clientId: alpha.clients[0], defaultVatRate: 17 }), 401);
    for (const role of ["secretary", "read_only", "technician", "standard_user"] as const) {
      await expectStatus(await send(request, "PATCH", `/api/tenders/${id}/rows`, as(alpha, role), rows), 403);
      await expectStatus(await send(request, "POST", `/api/tenders/${id}/reset-row`, as(alpha, role), { rowId: "x" }), 403);
      await expectStatus(await send(request, "POST", `/api/tenders/${id}/validate`, as(alpha, role), { clientId: alpha.clients[0], defaultVatRate: 17 }), 403);
    }
    const accountant = await send(request, "PATCH", `/api/tenders/${id}/rows`, as(alpha, "external_accountant"), rows);
    expect([401, 403]).toContain(accountant.status());
  });

  test("400 on invalid bodies (field paths)", async ({ request }) => {
    const id = alpha.tenders.review;
    await expectValidationError(await send(request, "PATCH", `/api/tenders/${id}/rows`, as(alpha), { rows: [] }), "baseUpdatedAt");
    const base = new Date().toISOString();
    await expectValidationError(await send(request, "PATCH", `/api/tenders/${id}/rows`, as(alpha), { rows: [{ rowId: "a", kind: "chapter", description: "x" }], baseUpdatedAt: base }), "rows.0.kind");
    await expectValidationError(await send(request, "PATCH", `/api/tenders/${id}/rows`, as(alpha), { rows: [{ rowId: "a", kind: "item", description: "x", quantity: 1.2345 }], baseUpdatedAt: base }), "rows.0.quantity");
    await expectValidationError(await send(request, "PATCH", `/api/tenders/${id}/rows`, as(alpha), { rows: [{ rowId: "a", kind: "item", description: "", quantity: 1 }], baseUpdatedAt: base }), "rows.0.description");
    await expectValidationError(await send(request, "PATCH", `/api/tenders/${id}/rows`, as(alpha), { rows: [{ rowId: "a", kind: "item", description: "x", unit: "u".repeat(21) }], baseUpdatedAt: base }), "rows.0.unit");
    await expectValidationError(await send(request, "POST", `/api/tenders/${id}/reset-row`, as(alpha), {}), "rowId");
    await expectValidationError(await send(request, "POST", `/api/tenders/${id}/validate`, as(alpha), { defaultVatRate: 17 }), "clientId");
    await expectValidationError(await send(request, "POST", `/api/tenders/${id}/validate`, as(alpha), { clientId: alpha.clients[0], defaultVatRate: 101 }), "defaultVatRate");
  });

  test("404 for an unknown tender and for another company's tender (no Beta data)", async ({ request }) => {
    const rows = { rows: [], baseUpdatedAt: new Date().toISOString() };
    for (const id of [UNKNOWN_ID, beta.tenders.review]) {
      const patch = await send(request, "PATCH", `/api/tenders/${id}/rows`, as(alpha), rows);
      expect(patch.status()).toBe(404);
      expect(await patch.text()).not.toContain(beta.tenders.review);
      await expectStatus(await send(request, "POST", `/api/tenders/${id}/reset-row`, as(alpha), { rowId: "x" }), 404);
      await expectStatus(await send(request, "POST", `/api/tenders/${id}/validate`, as(alpha), { clientId: alpha.clients[0], defaultVatRate: 17 }), 404);
    }
  });

  test("review → edit (409 on a stale version) → reset-row → validate → draft quote 1:1 → 409 with the same quote", async ({ request }) => {
    const tender = await reviewTender(request);
    expect(tender.rows.map((row) => [row.kind, row.number, row.quantity])).toEqual([
      ["section", "1", null],
      ["item", "1.1", 12.5],
      ["item", "1.2", null],
      ["note", null, null],
    ]);
    // Without quantity, 1.2 blocks the validation (400 with its rowId).
    const blocked = await send(request, "POST", `/api/tenders/${tender._id}/validate`, as(alpha), { clientId: alpha.clients[0], defaultVatRate: 17 });
    expect(blocked.status()).toBe(400);
    expect((await blocked.json()).rowIds).toEqual([tender.rows[2].rowId]);

    const edits = tender.rows.map(asEdit);
    edits[1] = { ...edits[1], unitPriceExcludingTax: 1840 };
    edits[2] = { ...edits[2], quantity: 3.5, unitPriceExcludingTax: 2500, vatRate: 8 };
    edits[3] = { ...edits[3], hidden: true };
    const saved = await send(request, "PATCH", `/api/tenders/${tender._id}/rows`, as(alpha), { rows: edits, baseUpdatedAt: tender.updatedAt });
    expect(saved.status(), await saved.text()).toBe(200);
    const after = tenderResponse.parse(await saved.json()).tender;
    expect(after.rows[2]).toMatchObject({ quantity: 3.5, editedByUser: true, issues: [] });
    expect(after.stats).toMatchObject({ rowCount: 3, itemCount: 2, issueCount: 0 });

    const stale = await send(request, "PATCH", `/api/tenders/${tender._id}/rows`, as(alpha), { rows: edits, baseUpdatedAt: tender.updatedAt });
    expect(stale.status()).toBe(409);
    expect((await stale.json()).updatedAt).toBe(after.updatedAt);

    // Reset the note: visible again, as extracted.
    const reset = await send(request, "POST", `/api/tenders/${tender._id}/reset-row`, as(alpha), { rowId: tender.rows[3].rowId });
    expect(reset.status()).toBe(200);
    expect(tenderResponse.parse(await reset.json()).tender.rows[3]).toMatchObject({ hidden: false, editedByUser: false });

    const validated = await send(request, "POST", `/api/tenders/${tender._id}/validate`, as(alpha), { clientId: alpha.clients[0], defaultVatRate: 17 });
    expect(validated.status(), await validated.text()).toBe(201);
    const { quote } = validatedResponse.parse(await validated.json());
    try {
      const detail = await (await send(request, "GET", `/api/quotes/${quote._id}`, as(alpha))).json();
      expect(detail.data).toMatchObject({ status: "draft", quoteNumber: quote.quoteNumber });
      expect(detail.data.lineItems.map((line: Record<string, unknown>) => [line.kind, line.number, line.unit, line.quantity, line.unitPriceExcludingTax, line.vatRate])).toEqual([
        ["section", "1", null, 0, 0, 0],
        ["item", "1.1", "m²", 12.5, 1840, 17],
        ["item", "1.2", "m3", 3.5, 2500, 8],
        ["note", null, null, 0, 0, 0],
      ]);
      // 12.5 × 18.40 = 230.00 and 3.5 × 25.00 = 87.50 (cents).
      expect(detail.data.totalExcludingTax).toBe(23000 + 8750);

      const again = await send(request, "POST", `/api/tenders/${tender._id}/validate`, as(alpha), { clientId: alpha.clients[0], defaultVatRate: 17 });
      expect(again.status()).toBe(409);
      expect((await again.json()).quoteId).toBe(quote._id);
      await expectStatus(await send(request, "PATCH", `/api/tenders/${tender._id}/rows`, as(alpha), { rows: edits, baseUpdatedAt: after.updatedAt }), 409);
      await expectStatus(await send(request, "DELETE", `/api/tenders/${tender._id}`, as(alpha)), 409);
    } finally {
      await send(request, "DELETE", `/api/quotes/${quote._id}`, as(alpha));
    }
  });

  test("mass assignment: status / quoteId / companyId in the bodies are ignored", async ({ request }) => {
    const tender = await reviewTender(request);
    const edits = tender.rows.map((row) => ({ ...asEdit(row), companyId: beta.id, editedByUser: false, issues: [], parentRowId: "forged" }));
    const saved = await send(request, "PATCH", `/api/tenders/${tender._id}/rows`, as(alpha), { rows: edits, baseUpdatedAt: tender.updatedAt, status: "validated", quoteId: UNKNOWN_ID, companyId: beta.id });
    expect(saved.status()).toBe(200);
    const after = tenderResponse.parse(await saved.json()).tender;
    expect(after.status).toBe("review");
    expect(after.quoteId ?? null).toBeNull();
    expect(after.rows.every((row) => row.parentRowId !== "forged")).toBe(true);
    expect(after.rows[2].issues).toContain("qty_unparsed");
    await expectStatus(await send(request, "DELETE", `/api/tenders/${tender._id}`, as(alpha)), 200);
  });
});
