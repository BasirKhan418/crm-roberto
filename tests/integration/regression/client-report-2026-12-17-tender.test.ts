/**
 * Client report 17 Dec 2026 B3/B4 (+R8): the tester's complex tender (tests/fixtures/tenders/build-complex-tender.ts)
 * read from Word AND from PDF, with AND without the AI step, must give the document's figures to the cent:
 * total HT 229 004,08 €, remise 3 % 6 870,12 €, total HT net 222 133,96 €, TVA 17 % 37 762,77 €, TTC 259 896,73 €,
 * options hors total 25 495,36 €, écart 0,00 €.
 *
 * The AI answer is mocked (tests/fixtures/tenders/complex-tender-ai.ts) with what went wrong for the tester: lot
 * titles as sections WITHOUT a number and no option flag. The PDF is sent to the AI too (shouldUseAi forced), so
 * both engines go through mergeAiRows.
 */
import { promises as fs } from "fs";
import path from "path";
import { createHash } from "crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Quote from "@/db/models/Quote";
import { createTender, getTender, validateTender, type TenderRecord } from "@/db/repository/tender";
import { buildStructuredRenderRows } from "@/lib/quote-calculations";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { detectTenderSource } from "@/lib/tenders/inspect";
import { runEngine, runTenderPipeline } from "@/lib/tenders/pipeline";
import { processTenderExtraction } from "@/lib/tenders/process";
import { rowsToCheck } from "@/lib/tenders/review";
import { autoNumbers, importedTotals, type EditorRow } from "@/lib/tenders/review-editor";
import { lotNumberOf } from "@/lib/tenders/numbering";
import type { TenderSourceType } from "@/lib/tenders/constants";
import type { AiRow } from "@/lib/tenders/validate";
import { COMPLEX_DOCX_FILE, COMPLEX_EXPECTED, COMPLEX_PDF_FILE } from "@/tests/fixtures/tenders/build-complex-tender";
import { complexTenderAiRows, mockTenderAiAnswer } from "@/tests/fixtures/tenders/complex-tender-ai";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const ai = vi.hoisted(() => ({ rows: [] as AiRow[], calls: 0 }));

vi.mock("@/lib/ai/openai", () => ({
  callOpenAIJson: async (params: { user: string }) => {
    ai.calls += 1;
    return mockTenderAiAnswer(ai.rows, params.user);
  },
}));

// The PDF of the tester went through the AI as well: force the AI step whenever it is enabled.
vi.mock("@/lib/tenders/ai-structure", async (original) => ({
  ...(await original<typeof import("@/lib/tenders/ai-structure")>()),
  shouldUseAi: (params: { aiEnabled: boolean }) => params.aiEnabled,
}));

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const FILES = [
  { file: COMPLEX_DOCX_FILE, mimeType: DOCX },
  { file: COMPLEX_PDF_FILE, mimeType: "application/pdf" },
];
const CASES = FILES.flatMap((source) => [false, true].map((aiEnabled) => ({ ...source, aiEnabled, label: `${source.file} (AI ${aiEnabled ? "on" : "off"})` })));
const ORIGINAL_DRIVER = process.env.STORAGE_DRIVER;
const LOTS = ["01", "02", "03", "04"];

const aiRowsByFile = new Map<string, AiRow[]>();

async function source(file: string, mimeType: string) {
  const bytes = await fs.readFile(path.join(DIR, file));
  const detected = await detectTenderSource(mimeType, bytes);
  return { bytes, sourceType: detected!.sourceType as TenderSourceType };
}

async function prepareAi(file: string, mimeType: string) {
  if (!aiRowsByFile.has(file)) {
    const { bytes, sourceType } = await source(file, mimeType);
    const engine = await runEngine({ sourceType, mimeType, fileName: file, bytes, aiEnabled: false });
    aiRowsByFile.set(file, complexTenderAiRows(engine.lines));
  }
  ai.rows = aiRowsByFile.get(file)!;
  ai.calls = 0;
}

async function pipeline(file: string, mimeType: string, aiEnabled: boolean) {
  await prepareAi(file, mimeType);
  const { bytes, sourceType } = await source(file, mimeType);
  const result = await runTenderPipeline({ sourceType, mimeType, fileName: file, bytes, aiEnabled });
  if (aiEnabled) {
    expect(ai.calls).toBeGreaterThan(0);
    expect(result.method).toContain("ai_structure");
  }
  return result;
}

const cents = (value: number) => Math.round(value * 100);

describe.each(CASES)("pipeline on $label", ({ file, mimeType, aiEnabled }) => {
  it("gives the document's totals to the cent, the options outside the total and nothing to check", async () => {
    const { rows, documentInfo } = await pipeline(file, mimeType, aiEnabled);
    const visible = rows.filter((row) => !row.hidden);

    // The 3 options / variants (positive AND negative) are flagged and outside the total.
    expect(rows.filter((row) => row.option).map((row) => row.number)).toEqual(COMPLEX_EXPECTED.options);
    const totals = importedTotals(rows as EditorRow[]);
    expect(totals.totalCents).toBe(cents(COMPLEX_EXPECTED.totals.beforeDiscount));
    expect(totals.options).toBe(3);
    expect(totals.optionsCents).toBe(COMPLEX_EXPECTED.optionsCents);
    // Écart 0,00 €: the document's total before discount equals the imported total.
    expect(cents(documentInfo.totals.beforeDiscount!) - totals.totalCents).toBe(0);
    expect(documentInfo.totals).toMatchObject({
      beforeDiscount: 229004.08,
      discountPercent: 3,
      excludingTax: 222133.96,
      vat: 37762.77,
      includingTax: 259896.73,
      vatRate: 17,
    });

    // No row blocks the validation (no article without a quantity: signature / recap / conditions are hidden).
    expect(rowsToCheck(rows)).toEqual([]);
    expect(visible.filter((row) => row.kind === "item" && row.quantity === null)).toEqual([]);
    // VAT 17 % on every article.
    expect(rows.filter((row) => row.kind === "item" && !row.hidden).every((row) => row.vatRate === 17)).toBe(true);

    // 7 sections: the 4 lots at the top level, in order, and 02.1 / 02.2 / 02.3 under LOT 02.
    const sections = visible.filter((row) => row.kind === "section");
    expect(sections).toHaveLength(7);
    const lots = sections.filter((row) => row.level === 0);
    expect(lots.map((row) => lotNumberOf(row.number))).toEqual(LOTS);
    const lot02 = lots[1];
    for (const sub of ["02.1", "02.2", "02.3"]) {
      expect(sections.find((row) => row.number === sub)).toMatchObject({ level: 1, parentRowId: lot02.rowId });
    }
    // The review numbers the lots from their title, not 1, 2, 6, 7.
    const numbers = autoNumbers(rows as EditorRow[]);
    expect(lots.map((row) => lotNumberOf(row.number ?? numbers.get(row.rowId) ?? null))).toEqual(LOTS);

    // Header: subject without the « … et consignes » cell, payment terms not the « Règlement de consultation »,
    // the syndic apart from the owner.
    expect(documentInfo.subject).toBe(COMPLEX_EXPECTED.subject);
    expect(documentInfo.subject).not.toMatch(/consignes/i);
    expect(documentInfo.paymentTerms ?? "").not.toMatch(/règlement de consultation/i);
    expect(documentInfo.paymentTerms).toBe(COMPLEX_EXPECTED.paymentTerms);
    expect(documentInfo.clientName).toBe(COMPLEX_EXPECTED.clientName);
    expect(documentInfo.syndicName).toBe(COMPLEX_EXPECTED.syndicName);
    expect(documentInfo.siteAddress).toBe(COMPLEX_EXPECTED.siteAddress);
  });
});

describe("tender → quote (Client report 17 Dec 2026 B3/B4)", () => {
  let A: Tenant;
  let clientId: string;

  beforeAll(async () => {
    process.env.STORAGE_DRIVER = "local";
    process.env.LOCAL_STORAGE_DIR = `${process.cwd()}/.local-storage/test-tender-2026-12-17`;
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

  async function extracted(file: string, mimeType: string, aiEnabled: boolean): Promise<TenderRecord> {
    await prepareAi(file, mimeType);
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true, "featureFlags.aiTenderImport": aiEnabled } });
    const { bytes, sourceType } = await source(file, mimeType);
    const storageKey = buildCompanyStorageKey({ companyId: A.companyId, area: "tenders", fileName: file });
    await getStorageDriver().putObject({ key: storageKey, body: bytes, contentType: mimeType });
    const created = await createTender({
      companyId: A.companyId,
      scope: A.scope,
      createdBy: A.admin.id,
      title: file,
      original: { storageKey, fileName: file, mimeType, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), pageCount: null },
      sourceType,
    });
    if (!created.success) throw new Error(created.message);
    const processed = await processTenderExtraction({ companyId: String(A.companyId), tenderId: String(created.data.tender._id) });
    expect(processed.status).toBe("review");
    if (aiEnabled) expect(ai.calls).toBeGreaterThan(0);
    else expect(ai.calls).toBe(0);
    return (await getTender({ companyId: A.companyId, id: String(created.data.tender._id) }))!;
  }

  type QuoteLean = {
    subject: string;
    paymentTerms: string | null;
    billToClientId: unknown;
    globalDiscountPercent: number;
    globalDiscountExcludingTax: number;
    totalDiscountExcludingTax: number;
    totalExcludingTax: number;
    totalVat: number;
    totalIncludingTax: number;
    lineItems: Array<{ kind: string; name: string; number: string | null; level: number; unit: string | null; quantity: number; unitPriceExcludingTax: number; discountPercentage: number; vatRate: number; totalExcludingTax: number }>;
  };

  async function quoteOf(file: string, mimeType: string, aiEnabled: boolean, billToClientId?: string): Promise<QuoteLean> {
    const tender = await extracted(file, mimeType, aiEnabled);
    expect(rowsToCheck(tender.rows)).toEqual([]);
    const result = await validateTender({
      companyId: A.companyId,
      scope: A.scope,
      id: String(tender._id),
      userId: A.admin.id,
      input: { clientId, defaultVatRate: 17, date: new Date("2026-12-17T00:00:00Z"), ...(billToClientId ? { billToClientId } : {}) },
      quoteDefaults: { paymentTerms: null, validityDays: 30 },
    });
    if (!result.success) throw new Error(result.message);
    return (await Quote.findById(result.data.quote._id).lean<QuoteLean>())!;
  }

  /** What the quote shows, without ids: Word and PDF must give the same quote. */
  const comparable = (quote: QuoteLean) =>
    quote.lineItems.map((line) => ({
      kind: line.kind,
      number: line.number,
      level: line.level,
      name: line.name,
      unit: line.unit,
      quantity: line.quantity,
      unitPrice: line.unitPriceExcludingTax,
      discount: line.discountPercentage,
      vat: line.vatRate,
    }));

  it.each([false, true])("AI %s: Word and PDF give the same quote, with the overall 3 % discount and the totals to the cent", async (aiEnabled) => {
    const quotes: QuoteLean[] = [];
    for (const { file, mimeType } of FILES) {
      const quote = await quoteOf(file, mimeType, aiEnabled);
      quotes.push(quote);

      expect(quote.globalDiscountPercent).toBe(3);
      expect(quote.globalDiscountExcludingTax).toBe(687012);
      expect(quote.totalDiscountExcludingTax).toBe(687012);
      expect(quote.totalExcludingTax).toBe(22213396);
      expect(quote.totalVat).toBe(3776277);
      expect(quote.totalIncludingTax).toBe(25989673);
      const items = quote.lineItems.filter((line) => line.kind === "item");
      // Original unit prices, no per-line discount: Σ lines = 229 004,08.
      expect(items.filter((line) => line.discountPercentage !== 0)).toEqual([]);
      expect(items.reduce((sum, line) => sum + line.totalExcludingTax, 0)).toBe(22900408);
      expect(items.every((line) => line.vatRate === 17)).toBe(true);

      // The options are text lines outside the total.
      const options = quote.lineItems.filter((line) => ["OPT-1", "OPT-2", "VAR-1"].includes(line.number ?? ""));
      expect(options.map((line) => line.kind)).toEqual(["note", "note", "note"]);

      // 7 sections; the lots 01 → 04 in order at the top level.
      const sections = quote.lineItems.filter((line) => line.kind === "section");
      expect(sections).toHaveLength(7);
      expect(sections.filter((line) => line.level === 0).map((line) => lotNumberOf(line.number))).toEqual(LOTS);

      // Each sub-total closes its own lot (LOT 02 after 02.3), the options lot has none.
      const rendered = buildStructuredRenderRows(quote.lineItems);
      const label = (index: number) => lotNumberOf(quote.lineItems[index].number) ?? quote.lineItems[index].number;
      const outline = rendered.flatMap((row) => {
        if (row.type === "line") return quote.lineItems[row.index].kind === "section" ? [`§${label(row.index)}`] : [];
        return [`Σ${row.sectionIndex === null ? "" : label(row.sectionIndex)}`];
      });
      expect(outline).toEqual(["§01", "Σ01", "§02", "§02.1", "Σ02.1", "§02.2", "Σ02.2", "§02.3", "Σ02.3", "Σ02", "§03", "Σ03", "§04"]);
      const subtotals = rendered.filter((row) => row.type === "autoSubtotal" || row.type === "storedSubtotal");
      const lotAmounts = subtotals.filter((row) => row.sectionIndex !== null && quote.lineItems[row.sectionIndex].level === 0).map((row) => row.amount);
      expect(lotAmounts.reduce((sum, amount) => sum + amount, 0)).toBe(22900408);

      // Header of the quote.
      expect(quote.subject).toBe(COMPLEX_EXPECTED.subject);
      expect(quote.paymentTerms ?? "").not.toMatch(/règlement de consultation/i);
    }
    expect(comparable(quotes[1])).toEqual(comparable(quotes[0]));
  });

  it("the syndic chosen in « Facturer à » is the bill-to client of the quote", async () => {
    const syndic = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const quote = await quoteOf(COMPLEX_DOCX_FILE, DOCX, false, String(syndic._id));
    expect(String(quote.billToClientId)).toBe(String(syndic._id));
  });
});
