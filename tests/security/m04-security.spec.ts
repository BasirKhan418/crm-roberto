/**
 * M04/T4: tender → quote → project security checks not already covered by the generic suites (route
 * classification + scan, tenant-isolation matrix over id-params/ID_BODIES, findById scan) and the M04 API specs:
 * - uploads: presign refuses disallowed types, empty and > 30 MB files; the presigned key is under
 *   companies/<own company>/tenders/; registration refuses another company's key, another area's key and a
 *   path-traversal key;
 * - Alpha (construction ON) never gets Beta's tender, original file, quote or work items: 404 and no Beta id or
 *   storage key in the body or the redirect;
 * - body references to another company's records → 400/404 (tender client/project, validate client/project,
 *   create-project supervisor/team);
 * - mass assignment: companyId, status, quoteId, createdBy, rows/stats/extraction on POST /api/tenders; companyId,
 *   status, quoteNumber, lines and totals on validate; companyId, number, sourceQuoteId, budget on create-project;
 *   projectId, kind, order, quantities and progress on PATCH /api/work-items/[id] → ignored.
 * The isolation matrix runs Beta roles (construction OFF → 403 before any lookup), so the cross-company reads with
 * the feature ON are asserted here from Alpha. Alpha only; everything created here is deleted.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../api/helpers";
import { removeOwnProject } from "../api/m07/m07-cleanup";

const CSV = (marker: string) => `N°;Désignation;Unité;Quantité\n1;TERRASSEMENTS;;\n1.1;Décapage;m²;12,5\n1.2;Remblai;m3;4\n${marker}\n`;
const MB30 = 30 * 1024 * 1024;

async function presign(request: APIRequestContext, body: string) {
  const signed = await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName: "sec.csv", mimeType: "text/csv", sizeBytes: Buffer.byteLength(body) });
  expect(signed.status(), await signed.text()).toBe(200);
  const { item } = await signed.json();
  expect((await request.put(item.uploadUrl, { data: Buffer.from(body), headers: { "content-type": "text/csv" } })).status()).toBeLessThan(300);
  return item.storageKey as string;
}

async function waitStatus(request: APIRequestContext, id: string, status: string) {
  await expect.poll(async () => (await (await send(request, "GET", `/api/tenders/${id}/status`, as(alpha))).json()).item.status, { timeout: 30_000 }).toBe(status);
}

/** A sent → accepted structured quote of Alpha (the seeded accepted quote is never used, M04-D28). */
async function acceptedQuote(request: APIRequestContext): Promise<string> {
  const created = await send(request, "POST", "/api/quotes", as(alpha), {
    clientId: alpha.clients[0],
    subject: `T4 ${randomUUID()}`,
    lineItems: [
      { kind: "section", number: "1", level: 0, name: "LOT 1", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "1.1", level: 1, unit: "u", name: "Pose", quantity: 3, unitPriceExcludingTax: 2000, vatRate: 17 },
    ],
  });
  expect(created.status(), await created.text()).toBe(201);
  const quoteId = (await created.json()).data._id as string;
  for (const to of ["sent", "accepted"]) await expectStatus(await send(request, "PATCH", `/api/quotes/${quoteId}/status`, as(alpha), { to }), 200);
  return quoteId;
}

test.describe("tender uploads", () => {
  test("presign refuses disallowed types, empty and > 30 MB files; the key is under the caller's company tenders area", async ({ request }) => {
    for (const [fileName, mimeType] of [
      ["virus.exe", "application/x-msdownload"],
      ["page.html", "text/html"],
      ["vector.svg", "image/svg+xml"],
      ["script.js", "application/javascript"],
      ["archive.zip", "application/zip"],
    ]) {
      await expectValidationError(await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName, mimeType, sizeBytes: 10 }), "mimeType");
    }
    await expectValidationError(await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName: "big.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sizeBytes: MB30 + 1 }), "sizeBytes");
    await expectValidationError(await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName: "empty.csv", mimeType: "text/csv", sizeBytes: 0 }), "sizeBytes");
    const exact = await send(request, "POST", "/api/tenders/upload-presign", as(alpha), { fileName: "max.pdf", mimeType: "application/pdf", sizeBytes: MB30, companyId: beta.id });
    expect(exact.status(), await exact.text()).toBe(200);
    const { item } = await exact.json();
    expect(item.storageKey.startsWith(`companies/${alpha.id}/tenders/`)).toBe(true);
    expect(item.storageKey).not.toContain(beta.id);
    expect(item.expiresIn).toBeLessThanOrEqual(300);
  });

  test("registration refuses another company's key, another area's key and a path-traversal key", async ({ request }) => {
    const year = new Date().getUTCFullYear();
    for (const storageKey of [
      `companies/${beta.id}/tenders/${year}/12/${randomUUID()}-a.csv`,
      `companies/${alpha.id}/documents/${year}/12/${randomUUID()}-a.csv`,
      `companies/${alpha.id}/tenders/../../${beta.id}/tenders/${year}/12/${randomUUID()}-a.csv`,
      `/companies/${alpha.id}/tenders/${year}/12/${randomUUID()}-a.csv`,
    ]) {
      const response = await send(request, "POST", "/api/tenders", as(alpha), { title: "Key", storageKey, fileName: "a.csv", mimeType: "text/csv", sizeBytes: 1 });
      await expectValidationError(response, "storageKey");
    }
  });

  test("a tender cannot reference another company's client or project", async ({ request }) => {
    for (const field of ["clientId", "projectId"] as const) {
      const storageKey = await presign(request, CSV(randomUUID()));
      const value = field === "clientId" ? beta.clients[0] : beta.quoteProject.project;
      const response = await send(request, "POST", "/api/tenders", as(alpha), { title: "Foreign ref", storageKey, fileName: "sec.csv", mimeType: "text/csv", sizeBytes: 1, [field]: value });
      expect(await response.text()).not.toContain(value);
      await expectValidationError(response, field);
    }
  });
});

test.describe("cross-company reads with the feature on (Alpha → Beta)", () => {
  test("Beta's tender, original, quote-to-project and work items → 404 without Beta data", async ({ request }) => {
    const paths: Array<[method: "GET" | "POST" | "PATCH", path: string, body?: unknown]> = [
      ["GET", `/api/tenders/${beta.tenders.review}`],
      ["GET", `/api/tenders/${beta.tenders.review}/status`],
      ["GET", `/api/tenders/${beta.tenders.review}/original`],
      ["GET", `/api/tenders/${beta.tenders.review}/original?download=1`],
      ["POST", `/api/tenders/${beta.tenders.review}/validate`, { clientId: alpha.clients[0], defaultVatRate: 17 }],
      ["POST", `/api/quotes/${beta.quoteProject.quote}/create-project`, {}],
      ["GET", `/api/projects/${beta.quoteProject.project}/work-items`],
      ["PATCH", `/api/work-items/${beta.quoteProject.workItems[1]}`, { instructions: "x" }],
    ];
    for (const [method, path, body] of paths) {
      for (const role of ["administrator", "manager"] as const) {
        const response = await send(request, method, path, as(alpha, role), body);
        expect(response.status(), `${role} ${method} ${path}`).toBe(404);
        expect(response.headers()["location"]).toBeUndefined();
        const text = await response.text();
        for (const secret of [beta.id, beta.tenders.review, beta.quoteProject.quote, beta.quoteProject.project, "tenders/"]) expect(text).not.toContain(secret);
      }
    }
  });
});

test.describe("mass assignment", () => {
  test("POST /api/tenders ignores companyId, status, quoteId, createdBy, rows, stats and extraction", async ({ request }) => {
    const marker = randomUUID();
    const csv = CSV(marker);
    const storageKey = await presign(request, csv);
    const response = await send(request, "POST", "/api/tenders", as(alpha), {
      title: `Mass ${marker}`,
      storageKey,
      fileName: "sec.csv",
      mimeType: "text/csv",
      sizeBytes: Buffer.byteLength(csv),
      companyId: beta.id,
      status: "validated",
      quoteId: UNKNOWN_ID,
      createdBy: beta.ownerUserId,
      rows: [{ rowId: "forged", kind: "item", description: "Forged", quantity: 999 }],
      stats: { rowCount: 999 },
      extraction: { method: ["forged"], progress: 100 },
      sourceType: "image",
    });
    expect(response.status(), await response.text()).toBe(202);
    const id = (await response.json()).tender.id as string;
    try {
      await waitStatus(request, id, "review");
      const tender = (await (await send(request, "GET", `/api/tenders/${id}`, as(alpha))).json()).tender;
      expect(tender).toMatchObject({ companyId: alpha.id, status: "review", sourceType: "csv", createdBy: alpha.users.administrator!.id });
      expect(tender.quoteId ?? null).toBeNull();
      expect(tender.rows.map((row: { description: string }) => row.description)).toEqual(["TERRASSEMENTS", "Décapage", "Remblai", marker]);
      expect(tender.stats.rowCount).toBe(4);
      expect(tender.extraction.method).not.toContain("forged");
    } finally {
      await expectStatus(await send(request, "DELETE", `/api/tenders/${id}`, as(alpha)), 200);
    }
  });

  test("validate ignores companyId, status, quoteNumber, lines and totals; foreign client/project → 404", async ({ request }) => {
    const csv = CSV(randomUUID());
    const storageKey = await presign(request, csv);
    const created = await send(request, "POST", "/api/tenders", as(alpha), { title: `Validate ${randomUUID()}`, storageKey, fileName: "sec.csv", mimeType: "text/csv", sizeBytes: Buffer.byteLength(csv) });
    expect(created.status()).toBe(202);
    const id = (await created.json()).tender.id as string;
    await waitStatus(request, id, "review");
    let quoteId: string | null = null;
    try {
      await expectStatus(await send(request, "POST", `/api/tenders/${id}/validate`, as(alpha), { clientId: beta.clients[0], defaultVatRate: 17 }), 404);
      await expectStatus(await send(request, "POST", `/api/tenders/${id}/validate`, as(alpha), { clientId: alpha.clients[0], projectId: beta.quoteProject.project, defaultVatRate: 17 }), 404);
      const validated = await send(request, "POST", `/api/tenders/${id}/validate`, as(alpha), {
        clientId: alpha.clients[0],
        defaultVatRate: 17,
        companyId: beta.id,
        status: "accepted",
        signedStatus: "signed",
        quoteNumber: "HACK-0001",
        lineItems: [{ name: "Forged", quantity: 1, unitPriceExcludingTax: 1 }],
        totalExcludingTax: 1,
        totalIncludingTax: 1,
      });
      expect(validated.status(), await validated.text()).toBe(201);
      quoteId = (await validated.json()).quote._id as string;
      const quote = (await (await send(request, "GET", `/api/quotes/${quoteId}`, as(alpha))).json()).data;
      expect(quote).toMatchObject({ companyId: alpha.id, status: "draft", signedStatus: "not_signed", totalExcludingTax: 0 });
      expect(quote.quoteNumber).not.toBe("HACK-0001");
      expect(quote.lineItems.map((line: { name: string }) => line.name)).toEqual(["TERRASSEMENTS", "Décapage", "Remblai", expect.any(String)]);
    } finally {
      if (quoteId) await expectStatus(await send(request, "DELETE", `/api/quotes/${quoteId}`, as(alpha)), 200);
    }
  });

  test("create-project ignores companyId, number, sourceQuoteId and budget; foreign people → 400; PATCH work item ignores structure and progress", async ({ request }) => {
    const quoteId = await acceptedQuote(request);
    let projectId: string | null = null;
    try {
      for (const body of [{ supervisorId: beta.users.manager!.id }, { teamUserIds: [beta.users.technician!.id] }]) {
        const refused = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, as(alpha), { status: "planned", ...body });
        expect(refused.status(), await refused.text()).toBe(400);
      }
      const response = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, as(alpha), {
        status: "planned",
        companyId: beta.id,
        number: "HACK-PRJ",
        sourceQuoteId: alpha.quoteProject.quote,
        budget: { amountExclTax: 1 },
        createdBy: beta.ownerUserId,
      });
      expect(response.status(), await response.text()).toBe(201);
      const project = (await response.json()).project;
      projectId = project._id as string;
      expect(project).toMatchObject({ companyId: alpha.id, sourceQuoteId: quoteId, budget: { amountExclTax: 60 } });
      expect(project.number).not.toBe("HACK-PRJ");

      const items = (await (await send(request, "GET", `/api/projects/${projectId}/work-items`, as(alpha))).json()).items;
      const item = items[1];
      const patched = await send(request, "PATCH", `/api/work-items/${item._id}`, as(alpha), {
        instructions: "ok",
        projectId: alpha.quoteProject.project,
        companyId: beta.id,
        sourceQuoteId: alpha.quoteProject.quote,
        kind: "section",
        order: 99,
        level: 5,
        contractQuantity: 1,
        completedQuantity: 3,
        completedPercent: 100,
        contractAmountExcludingTax: 1,
      });
      expect(patched.status(), await patched.text()).toBe(200);
      expect((await patched.json()).item).toMatchObject({
        instructions: "ok",
        projectId,
        sourceQuoteId: quoteId,
        kind: "item",
        order: item.order,
        level: item.level,
        contractQuantity: 3,
        completedQuantity: 0,
        completedPercent: 0,
        contractAmountExcludingTax: 6000,
      });
    } finally {
      // A planned project is cancelled before it is deleted (client report 17 Dec 2026).
      await removeOwnProject(request, projectId);
      await expectStatus(await send(request, "DELETE", `/api/quotes/${quoteId}`, as(alpha)), 200);
    }
  });
});
