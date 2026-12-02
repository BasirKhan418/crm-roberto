/**
 * M04/B2: API contract of /api/tenders (upload-presign, create + extraction start, list, detail, status, original,
 * retry, delete). Alpha only (construction on); everything created here is deleted; the seeded review tender is
 * only read. Feature-off (Beta, construction off) lives in m02-feature-flags.spec.ts.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const CSV = "N°;Désignation;Unité;Quantité\n1;TERRASSEMENTS;;\n1.1;Décapage;m²;12,5\n";

const presignResponse = z
  .object({ success: z.literal(true), item: z.object({ uploadUrl: z.string().url(), storageKey: z.string(), expiresIn: z.number().max(300) }).strict() })
  .strict();
const createdResponse = z
  .object({
    success: z.literal(true),
    tender: z.object({ id: z.string().regex(/^[a-f0-9]{24}$/), status: z.enum(["queued", "failed"]), sourceType: z.string() }).strict(),
    warning: z.literal("duplicate_upload").optional(),
    duplicateOf: z.string().optional(),
  })
  .strict();
const statusResponse = z
  .object({
    success: z.literal(true),
    item: z
      .object({
        _id: z.string(),
        status: z.enum(["uploaded", "queued", "extracting", "review", "validated", "failed", "archived"]),
        progress: z.number().min(0).max(100),
        error: z.string().nullable(),
        stats: z.unknown(),
        updatedAt: z.string(),
      })
      .strict(),
  })
  .strict();
const rowSchema = z
  .object({ rowId: z.string(), order: z.number(), kind: z.enum(["section", "item", "note", "subtotal"]), description: z.string(), quantity: z.number().nullable() })
  .passthrough();
const tenderSchema = z
  .object({
    _id: z.string(),
    companyId: z.string(),
    title: z.string(),
    status: z.string(),
    sourceType: z.string(),
    original: z.object({ fileName: z.string(), mimeType: z.string(), sizeBytes: z.number(), sha256: z.string().regex(/^[a-f0-9]{64}$/), pageCount: z.number().nullable() }).strict(),
    rows: z.array(rowSchema),
  })
  .passthrough();
const listResponse = z
  .object({
    success: z.literal(true),
    items: z.array(z.object({ _id: z.string(), title: z.string(), status: z.string(), client: z.object({ _id: z.string(), name: z.string() }).nullable() }).passthrough()),
    pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict(),
  })
  .strict();

async function upload(request: APIRequestContext, body: string | Buffer, fileName = "dpgf.csv", mimeType = "text/csv"): Promise<string> {
  const signed = await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName, mimeType, sizeBytes: Buffer.byteLength(body) });
  expect(signed.status(), await signed.text()).toBe(200);
  const { item } = presignResponse.parse(await signed.json());
  expect(item.storageKey.startsWith(`companies/${alpha.id}/tenders/`)).toBe(true);
  const put = await request.put(item.uploadUrl, { data: typeof body === "string" ? Buffer.from(body) : body, headers: { "content-type": mimeType } });
  expect(put.status()).toBeLessThan(300);
  return item.storageKey;
}

async function createTender(request: APIRequestContext, body = `${CSV}${randomUUID()}\n`) {
  const storageKey = await upload(request, body);
  const response = await send(request, "POST", "/api/tenders", as(alpha), {
    title: `API tender ${randomUUID()}`,
    storageKey,
    fileName: "dpgf.csv",
    mimeType: "text/csv",
    sizeBytes: Buffer.byteLength(body),
    clientId: alpha.clients[0],
  });
  expect(response.status(), await response.text()).toBe(202);
  return createdResponse.parse(await response.json());
}

test.describe("/api/tenders", () => {
  test("401 without a session, 403 for roles without tenders access (technician, standard user, accountant)", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/tenders"), 401);
    await expectStatus(await send(request, "GET", `/api/tenders/${alpha.tenders.review}`), 401);
    await expectStatus(await send(request, "POST", "/api/tenders/upload-presign", {}, { fileName: "a.csv", mimeType: "text/csv", sizeBytes: 1 }), 401);
    for (const role of ["technician", "standard_user"] as const) {
      await expectStatus(await send(request, "GET", "/api/tenders", as(alpha, role)), 403);
      await expectStatus(await send(request, "GET", `/api/tenders/${alpha.tenders.review}`, as(alpha, role)), 403);
    }
    const accountant = await send(request, "GET", "/api/tenders", as(alpha, "external_accountant"));
    expect([401, 403]).toContain(accountant.status());
    // secretary and read_only: view only.
    await expectStatus(await send(request, "GET", "/api/tenders", as(alpha, "secretary")), 200);
    await expectStatus(await send(request, "POST", "/api/tenders/upload-presign", as(alpha, "read_only"), { fileName: "a.csv", mimeType: "text/csv", sizeBytes: 1 }), 403);
    await expectStatus(await send(request, "DELETE", `/api/tenders/${alpha.tenders.review}`, as(alpha, "secretary")), 403);
    await expectStatus(await send(request, "POST", `/api/tenders/${alpha.tenders.review}/retry`, as(alpha, "read_only")), 403);
  });

  test("400 on invalid bodies and queries", async ({ request }) => {
    await expectValidationError(await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName: "virus.exe", mimeType: "application/x-msdownload", sizeBytes: 10 }), "mimeType");
    await expectValidationError(await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName: "big.pdf", mimeType: "application/pdf", sizeBytes: 30 * 1024 * 1024 + 1 }), "sizeBytes");
    await expectValidationError(await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { mimeType: "application/pdf", sizeBytes: 10 }), "fileName");
    await expectValidationError(await send(request, "POST", "/api/tenders", as(alpha), { storageKey: "x", fileName: "a.csv", mimeType: "text/csv", sizeBytes: 1 }), "title");
    await expectValidationError(
      await send(request, "POST", "/api/tenders", as(alpha), { title: "x", storageKey: `companies/${beta.id}/tenders/2026/12/x-a.csv`, fileName: "a.csv", mimeType: "text/csv", sizeBytes: 1 }),
      "storageKey"
    );
    await expectValidationError(
      await send(request, "POST", "/api/tenders", as(alpha), { title: "x", storageKey: `companies/${alpha.id}/tenders/2026/12/${randomUUID()}-missing.csv`, fileName: "a.csv", mimeType: "text/csv", sizeBytes: 1 }),
      "storageKey"
    );
    await expectValidationError(await send(request, "GET", "/api/tenders?status=secret", as(alpha)), "status");
    await expectValidationError(await send(request, "GET", "/api/tenders?clientId=not-an-id", as(alpha)), "clientId");
    // An operator-looking parameter is not a known key: stripped, it never reaches MongoDB.
    await expectStatus(await send(request, "GET", "/api/tenders?clientId[$gt]=", as(alpha)), 200);
  });

  test("404 for an unknown id and for another company's tender (no Beta data)", async ({ request }) => {
    for (const path of ["", "/status", "/original"]) {
      await expectStatus(await send(request, "GET", `/api/tenders/${UNKNOWN_ID}${path}`, as(alpha)), 404);
      const foreign = await send(request, "GET", `/api/tenders/${beta.tenders.review}${path}`, as(alpha));
      expect(foreign.status()).toBe(404);
      expect(await foreign.text()).not.toContain(beta.tenders.review);
    }
    await expectStatus(await send(request, "DELETE", `/api/tenders/${beta.tenders.review}`, as(alpha)), 404);
    await expectStatus(await send(request, "POST", `/api/tenders/${beta.tenders.review}/retry`, as(alpha)), 404);
  });

  test("reads the seeded review tender, its status and its original (302 presigned ≤ 300 s, never the storage key)", async ({ request }) => {
    const detail = await send(request, "GET", `/api/tenders/${alpha.tenders.review}`, as(alpha, "secretary"));
    expect(detail.status()).toBe(200);
    const body = await detail.json();
    const tender = tenderSchema.parse(body.tender);
    expect(tender.rows.map((row) => row.description)).toEqual([
      "TERRASSEMENTS",
      "Décapage de la terre végétale",
      "Bordures béton",
      "MAÇONNERIE",
      "Regard de visite 40x40",
      "Prestations conformes au CCTP",
    ]);
    expect(JSON.stringify(body)).not.toContain("storageKey");
    expect(JSON.stringify(body)).not.toContain("rowsOriginal");

    const status = statusResponse.parse(await (await send(request, "GET", `/api/tenders/${alpha.tenders.review}/status`, as(alpha, "read_only"))).json());
    expect(status.item.status).toBe("review");

    const original = await send(request, "GET", `/api/tenders/${alpha.tenders.review}/original`, as(alpha));
    expect(original.status()).toBe(302);
    const location = new URL(original.headers()["location"]);
    expect(Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
    const file = await request.get(location.toString());
    expect(await file.text()).toContain("Décapage de la terre végétale");
  });

  test("upload → 202 → polling reaches a final state; duplicate warning; list; retry rules; delete", async ({ request }) => {
    const content = `${CSV}${randomUUID()}\n`;
    const created = await createTender(request, content);
    expect(created.tender.sourceType).toBe("csv");
    const id = created.tender.id;

    // M04/B3: the CSV engine extracts the rows (B2 only required a final state).
    await expect
      .poll(async () => statusResponse.parse(await (await send(request, "GET", `/api/tenders/${id}/status`, as(alpha))).json()).item.status, { timeout: 30_000 })
      .toBe("review");
    const extracted = tenderSchema.parse((await (await send(request, "GET", `/api/tenders/${id}`, as(alpha))).json()).tender);
    expect(extracted.rows.map((row) => [row.kind, row.description, row.quantity])).toEqual([
      ["section", "TERRASSEMENTS", null],
      ["item", "Décapage", 12.5],
      ["note", content.trim().split("\n").pop(), null],
    ]);

    const duplicate = await createTender(request, content);
    expect(duplicate.warning).toBe("duplicate_upload");
    expect(duplicate.duplicateOf).toBe(id);

    // Newest first (M04/B5: compared by position, other specs may create Alpha tenders in parallel).
    const list = listResponse.parse(await (await send(request, "GET", "/api/tenders?limit=100", as(alpha))).json());
    const position = (tenderId: string) => list.items.findIndex((item) => item._id === tenderId);
    expect(position(duplicate.tender.id)).toBeGreaterThanOrEqual(0);
    expect(position(duplicate.tender.id)).toBeLessThan(position(id));
    expect(list.items.find((item) => item._id === id)?.client?._id).toBe(alpha.clients[0]);
    expect(listResponse.parse(await (await send(request, "GET", "/api/tenders?limit=500", as(alpha))).json()).pagination.limit).toBe(100);
    expect(listResponse.parse(await (await send(request, "GET", "/api/tenders?page=999", as(alpha))).json()).items).toEqual([]);

    // The seeded tender is in review: retry is only for a failed extraction.
    await expectStatus(await send(request, "POST", `/api/tenders/${alpha.tenders.review}/retry`, as(alpha)), 409);

    for (const tenderId of [id, duplicate.tender.id]) {
      await expect.poll(async () => (await (await send(request, "GET", `/api/tenders/${tenderId}/status`, as(alpha))).json()).item.status, { timeout: 30_000 }).not.toMatch(/^(queued|extracting)$/);
      await expectStatus(await send(request, "DELETE", `/api/tenders/${tenderId}`, as(alpha)), 200);
      await expectStatus(await send(request, "GET", `/api/tenders/${tenderId}`, as(alpha)), 404);
    }
  });

  test("the same uploaded object cannot be registered twice (409)", async ({ request }) => {
    const body = `${CSV}${randomUUID()}\n`;
    const storageKey = await upload(request, body);
    const payload = { title: "Twice", storageKey, fileName: "dpgf.csv", mimeType: "text/csv", sizeBytes: Buffer.byteLength(body) };
    const first = await send(request, "POST", "/api/tenders", as(alpha), payload);
    expect(first.status()).toBe(202);
    await expectStatus(await send(request, "POST", "/api/tenders", as(alpha), payload), 409);
    const id = (await first.json()).tender.id;
    await expect.poll(async () => (await (await send(request, "GET", `/api/tenders/${id}/status`, as(alpha))).json()).item.status, { timeout: 30_000 }).not.toMatch(/^(queued|extracting)$/);
    await expectStatus(await send(request, "DELETE", `/api/tenders/${id}`, as(alpha)), 200);
  });

  test("a native PDF is detected as pdf_text and extracted in the server (pdfjs) with its rows", async ({ request }) => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([595, 842]);
    const rows: Array<[string, string, string, string]> = [
      ["N°", "Designation", "U", "Qte"],
      ["1", "TERRASSEMENTS", "", ""],
      ["1.1", `Decapage ${randomUUID().slice(0, 8)}`, "m2", "125,50"],
      ["1.2", "Bordures beton", "ml", "42"],
    ];
    rows.forEach((row, index) => {
      const y = 780 - index * 20;
      [40, 90, 420, 480].forEach((x, column) => row[column] && page.drawText(row[column], { x, y, size: 10, font }));
    });
    const bytes = Buffer.from(await pdf.save());
    const storageKey = await upload(request, bytes, "dqe.pdf", "application/pdf");
    const response = await send(request, "POST", "/api/tenders", as(alpha), { title: `PDF ${randomUUID()}`, storageKey, fileName: "dqe.pdf", mimeType: "application/pdf", sizeBytes: bytes.length });
    expect(response.status(), await response.text()).toBe(202);
    const created = createdResponse.parse(await response.json());
    expect(created.tender.sourceType).toBe("pdf_text");
    await expect.poll(async () => (await (await send(request, "GET", `/api/tenders/${created.tender.id}/status`, as(alpha))).json()).item.status, { timeout: 30_000 }).toBe("review");
    const tender = tenderSchema.parse((await (await send(request, "GET", `/api/tenders/${created.tender.id}`, as(alpha))).json()).tender);
    expect(tender.original.pageCount).toBe(1);
    expect(tender.rows.map((row) => [row.kind, row.description, row.quantity])).toEqual([
      ["section", "TERRASSEMENTS", null],
      ["item", rows[2][1], 125.5],
      ["item", "Bordures beton", 42],
    ]);
    await expectStatus(await send(request, "DELETE", `/api/tenders/${created.tender.id}`, as(alpha)), 200);
  });
});
