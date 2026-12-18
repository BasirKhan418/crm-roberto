/**
 * Client functional test report 16 Dec 2026, B3 / B4 / I9: the tester's "complex" tender (4 lots, cover page, list of
 * documents, sub-totals, lot totals, footnotes, PM / Inclus lines, options and a moins-value variant, recap, commercial
 * discount, VAT, signature) read from Word AND from PDF (tests/fixtures/tenders/build-complex-tender.ts), reviewed and
 * turned into a quote.
 */
import { promises as fs } from "fs";
import path from "path";
import { createHash } from "crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Quote from "@/db/models/Quote";
import { createTender, getTender, requeueFailedTender, updateTenderRows, validateTender, type TenderRecord } from "@/db/repository/tender";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { detectTenderSource } from "@/lib/tenders/inspect";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import { processTenderExtraction } from "@/lib/tenders/process";
import { rowsToCheck } from "@/lib/tenders/review";
import { importedTotals, toRowEdits, type EditorRow } from "@/lib/tenders/review-editor";
import type { TenderSourceType } from "@/lib/tenders/constants";
import { COMPLEX_DOCX_FILE, COMPLEX_EXPECTED, COMPLEX_PDF_FILE } from "@/tests/fixtures/tenders/build-complex-tender";
import { makeClient, makeTender } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const FILES = [
  { file: COMPLEX_DOCX_FILE, mimeType: DOCX },
  { file: COMPLEX_PDF_FILE, mimeType: "application/pdf" },
];
const ORIGINAL_DRIVER = process.env.STORAGE_DRIVER;

async function pipeline(file: string, mimeType: string) {
  const bytes = await fs.readFile(path.join(DIR, file));
  const detected = await detectTenderSource(mimeType, bytes);
  return runTenderPipeline({ sourceType: detected!.sourceType as TenderSourceType, mimeType, fileName: file, bytes, aiEnabled: false });
}

describe.each(FILES)("pipeline on $file", ({ file, mimeType }) => {
  it("keeps only the lot titles and the articles (B3, B4)", async () => {
    const result = await pipeline(file, mimeType);
    const visible = result.rows.filter((row) => !row.hidden);
    expect(visible.map((row) => ({ kind: row.kind, number: row.number }))).toEqual(COMPLEX_EXPECTED.visible);
    // Wrapped designations are one row (B4), lot titles are whole.
    expect(visible.find((row) => row.number === "02.3.4")?.description).toBe("Ligne de vie conforme EN 795 type C, y compris note de calcul et contrôle");
    expect(visible.find((row) => row.number === "03.4")?.description).toBe("Peinture des garde-corps métalliques (dégraissage, primaire, 2 couches de finition)");
    expect(visible.find((row) => row.number === "LOT 04")?.description).toBe("OPTIONS ET VARIANTES (non comprises dans le total de l'offre)");
    // Client report 18 Dec 2026 B3/B4: every designation is whole, every lot title is its title only.
    expect(visible.filter((row) => row.kind === "item").map((row) => ({ number: row.number, description: row.description }))).toEqual(COMPLEX_EXPECTED.articles);
    expect(visible.filter((row) => row.kind === "section" && /^LOT/.test(row.number ?? "")).map((row) => ({ number: row.number, description: row.description }))).toEqual(COMPLEX_EXPECTED.lotTitles);
    expect(visible.find((row) => row.kind === "note")?.description).toBe(COMPLEX_EXPECTED.lotNote);
    // Nothing is flagged "numbering interrupted" by a recap that recreates a lot.
    expect(visible.filter((row) => row.issues.includes("numbering_gap"))).toEqual([]);
  });

  it("reads PM / Inclus at 0 €, the negative variant and marks the options (B3)", async () => {
    const { rows } = await pipeline(file, mimeType);
    const byNumber = (number: string) => rows.find((row) => row.number === number)!;
    // Client report 18 Dec 2026 B3: « PM » (unit « — ») and « Inclus » are articles at 0 € that keep their mention.
    expect(byNumber(COMPLEX_EXPECTED.memo)).toMatchObject({ quantity: 1, unitPriceExcludingTax: 0, unit: null, mention: "pm", issues: [] });
    expect(byNumber(COMPLEX_EXPECTED.included)).toMatchObject({ quantity: 1, unitPriceExcludingTax: 0, mention: "included", issues: [] });
    expect(rows.filter((row) => !row.hidden && row.issues.length > 0)).toEqual([]);
    expect(byNumber("VAR-1")).toMatchObject({ unitPriceExcludingTax: -680, option: true });
    expect(rows.filter((row) => row.option).map((row) => row.number)).toEqual(COMPLEX_EXPECTED.options);
    // VAT of the document on every article (B4: it was empty in the PDF).
    expect(rows.filter((row) => row.kind === "item").every((row) => row.vatRate === COMPLEX_EXPECTED.vatRate)).toBe(true);
    const totals = importedTotals(rows as EditorRow[]);
    expect(totals.totalCents).toBe(COMPLEX_EXPECTED.importedCents);
    expect(totals.options).toBe(3);
  });

  it("reads the cover page, the totals and the discount (B3, B4)", async () => {
    const { documentInfo } = await pipeline(file, mimeType);
    expect(documentInfo).toMatchObject({
      subject: COMPLEX_EXPECTED.subject,
      siteAddress: COMPLEX_EXPECTED.siteAddress,
      reference: COMPLEX_EXPECTED.reference,
      plannedStart: COMPLEX_EXPECTED.plannedStart,
      validityDays: COMPLEX_EXPECTED.validityDays,
    });
    // Client report 17 Dec 2026 B3/B4: the owner and its syndic are read apart.
    expect(documentInfo.clientName).toBe(COMPLEX_EXPECTED.clientName);
    expect(documentInfo.syndicName).toBe(COMPLEX_EXPECTED.syndicName);
    expect(documentInfo.paymentTerms).toBe(COMPLEX_EXPECTED.paymentTerms);
    expect(documentInfo.totals).toMatchObject({
      beforeDiscount: COMPLEX_EXPECTED.totals.beforeDiscount,
      discountPercent: COMPLEX_EXPECTED.totals.discountPercent,
      excludingTax: COMPLEX_EXPECTED.totals.excludingTax,
      vat: COMPLEX_EXPECTED.totals.vat,
      includingTax: COMPLEX_EXPECTED.totals.includingTax,
      vatRate: COMPLEX_EXPECTED.vatRate,
    });
  });
});

describe("review and quote", () => {
  let A: Tenant;
  let clientId: string;

  beforeAll(async () => {
    process.env.STORAGE_DRIVER = "local";
    process.env.LOCAL_STORAGE_DIR = `${process.cwd()}/.local-storage/test-tender-complex`;
    await startMongo();
  });
  afterAll(async () => {
    process.env.STORAGE_DRIVER = ORIGINAL_DRIVER;
    await stopMongo();
  });
  beforeEach(async () => {
    await clearDb();
    A = await seedTenant("Construction SA");
    clientId = String((await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id);
  });

  async function extracted(file: string, mimeType: string): Promise<TenderRecord> {
    const bytes = await fs.readFile(path.join(DIR, file));
    const storageKey = buildCompanyStorageKey({ companyId: A.companyId, area: "tenders", fileName: file });
    await getStorageDriver().putObject({ key: storageKey, body: bytes, contentType: mimeType });
    const detected = await detectTenderSource(mimeType, bytes);
    const created = await createTender({
      companyId: A.companyId,
      scope: A.scope,
      createdBy: A.admin.id,
      title: file,
      original: { storageKey, fileName: file, mimeType, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), pageCount: null },
      sourceType: detected!.sourceType as TenderSourceType,
    });
    if (!created.success) throw new Error(created.message);
    const processed = await processTenderExtraction({ companyId: String(A.companyId), tenderId: String(created.data.tender._id) });
    expect(processed.status).toBe("review");
    return (await getTender({ companyId: A.companyId, id: String(created.data.tender._id) }))!;
  }

  it.each(FILES)("$file: the quote has the document's net total; options are text lines outside it", async ({ file, mimeType }) => {
    const tender = await extracted(file, mimeType);
    expect(rowsToCheck(tender.rows)).toEqual([]);
    const result = await validateTender({
      companyId: A.companyId,
      scope: A.scope,
      id: String(tender._id),
      userId: A.admin.id,
      input: { clientId, defaultVatRate: 17, date: new Date("2026-12-16T00:00:00Z") },
      quoteDefaults: { paymentTerms: null, validityDays: 30 },
    });
    if (!result.success) throw new Error(result.message);
    const quote = await Quote.findById(result.data.quote._id).lean<{
      subject: string;
      validityDays: number;
      siteAddress: string | null;
      globalDiscountPercent: number;
      totalExcludingTax: number;
      totalDiscountExcludingTax: number;
      totalVat: number;
      totalIncludingTax: number;
      lineItems: Array<{ kind: string; name: string; number: string | null; discountPercentage: number }>;
    }>();
    expect(quote!.subject).toBe(COMPLEX_EXPECTED.subject);
    expect(quote!.validityDays).toBe(90);
    expect(quote!.siteAddress).toBe(COMPLEX_EXPECTED.siteAddress);
    // Client report 17 Dec 2026 B3/B4: the 3 % is the overall discount of the quote; the totals match the document
    // to the cent (no tolerance any more).
    expect(quote!.globalDiscountPercent).toBe(3);
    expect(quote!.totalDiscountExcludingTax).toBe(COMPLEX_EXPECTED.quote.globalDiscount);
    expect(quote!.totalExcludingTax).toBe(COMPLEX_EXPECTED.quote.totalExcludingTax);
    expect(quote!.totalVat).toBe(COMPLEX_EXPECTED.quote.totalVat);
    expect(quote!.totalIncludingTax).toBe(COMPLEX_EXPECTED.quote.totalIncludingTax);
    const option = quote!.lineItems.find((line) => line.number === "VAR-1")!;
    expect(option.kind).toBe("note");
    expect(option.name).toContain("(non comprise dans le total)");
    // Plain spaces only: the PDF fonts have no narrow no-break space (it printed "-10/384,80 €").
    expect(option.name).not.toMatch(/[\u00a0\u202f]/);
    expect(option.name).toContain("5 884,72 €");
    // The lines keep the document's unit prices: no per-line discount.
    const items = quote!.lineItems.filter((line) => line.kind === "item");
    expect(items.length).toBeGreaterThan(10);
    expect(items.filter((line) => line.discountPercentage !== 0)).toEqual([]);
  });

  it("I9: an article without a quantity stays « to check » even when marked checked", async () => {
    const tender = await extracted(COMPLEX_DOCX_FILE, DOCX);
    const edits = toRowEdits(tender.rows as EditorRow[]).map((row) => (row.rowId === tender.rows.find((r) => r.number === "03.1")!.rowId ? { ...row, quantity: null, verified: true } : row));
    const saved = await updateTenderRows({ companyId: A.companyId, id: String(tender._id), userId: A.admin.id, rows: edits, baseUpdatedAt: new Date(tender.updatedAt) });
    if (!saved.success) throw new Error(saved.message);
    expect(rowsToCheck(saved.data.rows)).toHaveLength(1);
  });

  it("I9: Retry works on an import read without any article", async () => {
    const storageKey = buildCompanyStorageKey({ companyId: A.companyId, area: "tenders", fileName: "empty.csv" });
    await getStorageDriver().putObject({ key: storageKey, body: Buffer.from("x"), contentType: "text/csv" });
    const doc = await makeTender({
      companyId: A.companyId,
      createdBy: A.admin.id,
      title: "Lu sans article",
      original: { storageKey, fileName: "empty.csv", mimeType: "text/csv", sizeBytes: 1, sha256: "b".repeat(64) },
      sourceType: "csv",
      rows: [{ rowId: "n1", kind: "note", level: 0, description: "Texte seul" }],
    });
    const retried = await requeueFailedTender({ companyId: A.companyId, id: String(doc._id), userId: A.admin.id });
    expect(retried).toMatchObject({ success: true, data: { status: "queued" } });
  });
});
