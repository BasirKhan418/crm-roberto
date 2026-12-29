/**
 * Client report 18 Dec 2026 B3 (Word) / B4 (PDF): the tester's complex tender, rebuilt with every detail of the
 * report (tests/fixtures/tenders/build-complex-tender.ts), read from Word AND from PDF, without the AI, with the AI
 * enabled (real rule: a clean price table does not use it) and with the AI step forced (mock answer with what the
 * AI got wrong). Every path must give the same quote:
 *   30 articles, 7 sections, no article without quantity, nothing to check;
 *   « PM » (unit « — ») and « Inclus » as articles at 0 € with their mention, never « lines without price »;
 *   subject, payment terms, one « Délai d'exécution » note, the remark under LOT 02 apart from its title;
 *   total HT 229 004,08 € · remise 3 % 6 870,12 € · net 222 133,96 € · TVA 17 % 37 762,77 € · TTC 259 896,73 €;
 *   « 3,00 % » printed on each priced line, line discounts adding up to 6 870,12 €;
 *   the Word quote equal to the PDF quote, line for line.
 */
import { promises as fs } from "fs";
import path from "path";
import { createHash } from "crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Quote from "@/db/models/Quote";
import { getQuoteById } from "@/db/repository/quote";
import { createTender, getTender, validateTender, type TenderRecord } from "@/db/repository/tender";
import { computeQuotePdfLines, unpricedItemCount } from "@/lib/pdf/quote-pdf-data";
import { lineMentionOf } from "@/lib/quote-calculations";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import type { TenderSourceType } from "@/lib/tenders/constants";
import { detectTenderSource } from "@/lib/tenders/inspect";
import { lotNumberOf } from "@/lib/tenders/numbering";
import { runEngine, runTenderPipeline } from "@/lib/tenders/pipeline";
import { processTenderExtraction } from "@/lib/tenders/process";
import { itemsMissingQuantity, rowsToCheck } from "@/lib/tenders/review";
import { importedTotals, type EditorRow } from "@/lib/tenders/review-editor";
import type { AiRow } from "@/lib/tenders/validate";
import { COMPLEX_DOCX_FILE, COMPLEX_EXPECTED, COMPLEX_PDF_FILE } from "@/tests/fixtures/tenders/build-complex-tender";
import { complexTenderAiRows, mockTenderAiAnswer } from "@/tests/fixtures/tenders/complex-tender-ai";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const ai = vi.hoisted(() => ({ rows: [] as AiRow[], calls: 0, forced: false }));

vi.mock("@/lib/ai/openai", () => ({
  callOpenAIJson: async (params: { user: string }) => {
    ai.calls += 1;
    return mockTenderAiAnswer(ai.rows, params.user);
  },
}));

// « forced »: the AI step runs whenever it is enabled (a document the rules could not read alone); otherwise the
// real rule decides, as in production.
vi.mock("@/lib/tenders/ai-structure", async (original) => {
  const actual = await original<typeof import("@/lib/tenders/ai-structure")>();
  return { ...actual, shouldUseAi: (params: Parameters<typeof actual.shouldUseAi>[0]) => (ai.forced ? params.aiEnabled : actual.shouldUseAi(params)) };
});

type Mode = "off" | "enabled" | "forced";
const MODES: Mode[] = ["off", "enabled", "forced"];
const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const FILES = [
  { file: COMPLEX_DOCX_FILE, mimeType: DOCX },
  { file: COMPLEX_PDF_FILE, mimeType: "application/pdf" },
];
const CASES = FILES.flatMap((source) => MODES.map((mode) => ({ ...source, mode, label: `${source.file} (AI ${mode})` })));
const ORIGINAL_DRIVER = process.env.STORAGE_DRIVER;

const aiRowsByFile = new Map<string, AiRow[]>();

async function source(file: string, mimeType: string) {
  const bytes = await fs.readFile(path.join(DIR, file));
  const detected = await detectTenderSource(mimeType, bytes);
  return { bytes, sourceType: detected!.sourceType as TenderSourceType };
}

async function prepareAi(file: string, mimeType: string, mode: Mode) {
  if (!aiRowsByFile.has(file)) {
    const { bytes, sourceType } = await source(file, mimeType);
    const engine = await runEngine({ sourceType, mimeType, fileName: file, bytes, aiEnabled: false });
    aiRowsByFile.set(file, complexTenderAiRows(engine.lines));
  }
  ai.rows = aiRowsByFile.get(file)!;
  ai.calls = 0;
  ai.forced = mode === "forced";
}

/** The AI ran only when it was forced: a clean Word / PDF price table is read by the rules alone. */
function expectAiUse(mode: Mode) {
  if (mode === "forced") expect(ai.calls).toBeGreaterThan(0);
  else expect(ai.calls).toBe(0);
}

const cents = (value: number) => Math.round(value * 100);

describe.each(CASES)("pipeline on $label", ({ file, mimeType, mode }) => {
  it("reads the 30 articles, the 7 sections, the mentions and the header of the document", async () => {
    await prepareAi(file, mimeType, mode);
    const { bytes, sourceType } = await source(file, mimeType);
    const { rows, documentInfo, method } = await runTenderPipeline({ sourceType, mimeType, fileName: file, bytes, aiEnabled: mode !== "off" });
    expectAiUse(mode);
    expect(method.includes("ai_structure")).toBe(mode === "forced");
    const visible = rows.filter((row) => !row.hidden);

    // Structure: 4 lots + 3 sub-sections, 30 articles, each designation whole and on one row.
    const sections = visible.filter((row) => row.kind === "section");
    expect(sections).toHaveLength(COMPLEX_EXPECTED.sectionCount);
    expect(sections.filter((row) => row.level === 0).map((row) => lotNumberOf(row.number))).toEqual(["01", "02", "03", "04"]);
    expect(sections.filter((row) => row.level === 0).map((row) => ({ number: row.number, description: row.description }))).toEqual(COMPLEX_EXPECTED.lotTitles);
    const articles = visible.filter((row) => row.kind === "item");
    expect(articles).toHaveLength(COMPLEX_EXPECTED.articleCount);
    expect(articles.map((row) => ({ number: row.number, description: row.description }))).toEqual(COMPLEX_EXPECTED.articles);
    // P4: the remark under LOT 02 is a text line of its own; it is the only text line left in the table.
    const notes = visible.filter((row) => row.kind === "note");
    expect(notes.map((row) => row.description)).toEqual([COMPLEX_EXPECTED.lotNote]);
    expect(visible.filter((row) => row.kind === "subtotal")).toEqual([]);
    expect(visible.map((row) => ({ kind: row.kind, number: row.kind === "note" ? null : row.number }))).toEqual(COMPLEX_EXPECTED.visible);

    // No article without a quantity, nothing to check, no alert on any visible row.
    expect(articles.filter((row) => row.quantity === null)).toEqual([]);
    expect(itemsMissingQuantity(rows)).toEqual([]);
    expect(rowsToCheck(rows)).toEqual([]);
    expect(visible.filter((row) => row.issues.length > 0).map((row) => [row.number, row.issues])).toEqual([]);
    expect(articles.every((row) => row.vatRate === 17)).toBe(true);

    // W5: « PM » (unit « — ») and « Inclus » are articles at 0 € with their mention.
    const byNumber = (number: string) => articles.find((row) => row.number === number)!;
    expect(byNumber(COMPLEX_EXPECTED.memo)).toMatchObject({ mention: "pm", unit: null, quantity: 1, unitPriceExcludingTax: 0 });
    expect(byNumber(COMPLEX_EXPECTED.included)).toMatchObject({ mention: "included", quantity: 1, unitPriceExcludingTax: 0 });
    expect(articles.filter((row) => row.mention).map((row) => row.number)).toEqual([COMPLEX_EXPECTED.memo, COMPLEX_EXPECTED.included]);

    // Totals of the import screen: the document's total, the options outside, no « line without price ».
    expect(rows.filter((row) => row.option).map((row) => row.number)).toEqual(COMPLEX_EXPECTED.options);
    const totals = importedTotals(rows as EditorRow[]);
    expect(totals).toMatchObject({ totalCents: COMPLEX_EXPECTED.importedCents, optionsCents: COMPLEX_EXPECTED.optionsCents, options: 3, unpriced: 0, withoutVat: 0 });
    expect(cents(documentInfo.totals.beforeDiscount!) - totals.totalCents).toBe(0);
    expect(documentInfo.totals).toMatchObject({ beforeDiscount: 229004.08, discountPercent: 3, excludingTax: 222133.96, vat: 37762.77, includingTax: 259896.73, vatRate: 17 });

    // W2 / W6 / P7: header and conditions.
    expect(documentInfo.subject).toBe(COMPLEX_EXPECTED.subject);
    expect(documentInfo.subject).not.toMatch(/^(?:et|ou|de)\b/i);
    expect(documentInfo.clientName).toBe(COMPLEX_EXPECTED.clientName);
    expect(documentInfo.syndicName).toBe(COMPLEX_EXPECTED.syndicName);
    expect(documentInfo.siteAddress).toBe(COMPLEX_EXPECTED.siteAddress);
    expect(documentInfo.plannedStart).toBe(COMPLEX_EXPECTED.plannedStart);
    expect(documentInfo.validityDays).toBe(COMPLEX_EXPECTED.validityDays);
    expect(documentInfo.paymentTerms).toBe(COMPLEX_EXPECTED.paymentTerms);
    expect(documentInfo.paymentTerms ?? "").not.toMatch(/règlement de consultation/i);
    expect(documentInfo.notes).toEqual(COMPLEX_EXPECTED.notes);
    expect(documentInfo.notes.filter((note) => /^Délai d'exécution/i.test(note))).toHaveLength(1);
    expect(documentInfo.notes.every((note) => !/[□☐▪•]/.test(note))).toBe(true);
  });
});

describe("tender → quote (Client report 18 Dec 2026 B3/B4)", () => {
  let A: Tenant;
  let clientId: string;

  beforeAll(async () => {
    process.env.STORAGE_DRIVER = "local";
    process.env.LOCAL_STORAGE_DIR = `${process.cwd()}/.local-storage/test-tender-2026-12-18`;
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

  async function extracted(file: string, mimeType: string, mode: Mode): Promise<TenderRecord> {
    await prepareAi(file, mimeType, mode);
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true, "featureFlags.aiTenderImport": mode !== "off" } });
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
    expectAiUse(mode);
    return (await getTender({ companyId: A.companyId, id: String(created.data.tender._id) }))!;
  }

  type QuoteLine = {
    kind: string;
    name: string;
    number: string | null;
    level: number;
    unit: string | null;
    quantity: number;
    unitPriceExcludingTax: number;
    baseUnitPriceExcludingTax: number;
    discountPercentage: number;
    vatRate: number;
    totalExcludingTax: number;
    mention?: string | null;
  };
  type QuoteLean = {
    _id: unknown;
    subject: string;
    paymentTerms: string | null;
    notes: string | null;
    globalDiscountPercent: number;
    globalDiscountExcludingTax: number;
    totalDiscountExcludingTax: number;
    totalExcludingTax: number;
    totalVat: number;
    totalIncludingTax: number;
    lineItems: QuoteLine[];
  };

  async function quoteOf(file: string, mimeType: string, mode: Mode): Promise<QuoteLean> {
    const tender = await extracted(file, mimeType, mode);
    expect(rowsToCheck(tender.rows)).toEqual([]);
    // The mention is stored on the tender rows (the review screen prints « PM » / « Inclus »).
    expect(tender.rows.filter((row) => row.mention).map((row) => [row.number, row.mention])).toEqual([
      [COMPLEX_EXPECTED.memo, "pm"],
      [COMPLEX_EXPECTED.included, "included"],
    ]);
    const result = await validateTender({
      companyId: A.companyId,
      scope: A.scope,
      id: String(tender._id),
      userId: A.admin.id,
      input: { clientId, defaultVatRate: 17, date: new Date("2026-12-18T00:00:00Z") },
      quoteDefaults: { paymentTerms: null, validityDays: 30 },
    });
    if (!result.success) throw new Error(result.message);
    return (await Quote.findById(result.data.quote._id).lean<QuoteLean>())!;
  }

  /** What the quote shows, without ids: Word and PDF must give the same quote. */
  const comparable = (quote: QuoteLean) => ({
    subject: quote.subject,
    paymentTerms: quote.paymentTerms,
    notes: quote.notes,
    discount: quote.globalDiscountPercent,
    totals: [quote.totalExcludingTax, quote.totalVat, quote.totalIncludingTax],
    lines: quote.lineItems.map((line) => ({
      kind: line.kind,
      number: line.number,
      level: line.level,
      name: line.name,
      unit: line.unit,
      quantity: line.quantity,
      unitPrice: line.unitPriceExcludingTax,
      discount: line.discountPercentage,
      vat: line.vatRate,
      total: line.totalExcludingTax,
      mention: line.mention ?? null,
    })),
  });

  it.each(MODES)("AI %s: the Word quote equals the PDF quote; totals, mentions and the 3,00 % per line to the cent", async (mode) => {
    const quotes: QuoteLean[] = [];
    for (const { file, mimeType } of FILES) {
      const quote = await quoteOf(file, mimeType, mode);
      quotes.push(quote);

      // Totals of the document, to the cent.
      expect(quote.globalDiscountPercent).toBe(3);
      expect(quote.globalDiscountExcludingTax).toBe(COMPLEX_EXPECTED.quote.globalDiscount);
      expect(quote.totalExcludingTax).toBe(COMPLEX_EXPECTED.quote.totalExcludingTax);
      expect(quote.totalVat).toBe(COMPLEX_EXPECTED.quote.totalVat);
      expect(quote.totalIncludingTax).toBe(COMPLEX_EXPECTED.quote.totalIncludingTax);

      // 30 articles of the document: 27 quote articles + the 3 options as text lines outside the total; 7 sections.
      const items = quote.lineItems.filter((line) => line.kind === "item");
      const options = quote.lineItems.filter((line) => COMPLEX_EXPECTED.options.includes(line.number ?? ""));
      expect(options.map((line) => line.kind)).toEqual(["note", "note", "note"]);
      expect(items.length + options.length).toBe(COMPLEX_EXPECTED.articleCount);
      // The document's « options hors total » sum follows the last option, as a text line outside the total.
      const lastOption = quote.lineItems.findIndex((line) => line.number === COMPLEX_EXPECTED.options[COMPLEX_EXPECTED.options.length - 1]);
      expect(quote.lineItems[lastOption + 1]).toMatchObject({ kind: "note", name: "Total des options et variantes (3) : 25 495,36 € HT (non comprises dans le total)" });
      expect(quote.lineItems.filter((line) => line.kind === "section")).toHaveLength(COMPLEX_EXPECTED.sectionCount);
      expect(items.every((line) => line.quantity > 0 && line.vatRate === 17)).toBe(true);
      // The stored lines keep the document's prices (decision of 17 Dec): Σ = 229 004,08.
      expect(items.filter((line) => line.discountPercentage !== 0)).toEqual([]);
      expect(items.reduce((sum, line) => sum + line.totalExcludingTax, 0)).toBe(COMPLEX_EXPECTED.importedCents);

      // W5: « PM » / « Inclus » are quote articles at 0 € with their mention, and not « lines without price ».
      const mentions = items.filter((line) => line.mention);
      expect(mentions.map((line) => [line.number, line.mention, line.unitPriceExcludingTax, line.totalExcludingTax])).toEqual([
        [COMPLEX_EXPECTED.memo, "pm", 0, 0],
        [COMPLEX_EXPECTED.included, "included", 0, 0],
      ]);
      expect(mentions.map((line) => lineMentionOf(line))).toEqual(["pm", "included"]);
      expect(mentions[0].unit ?? null).toBeNull();
      expect(items.filter((line) => !(line.unitPriceExcludingTax > 0) && !line.mention)).toEqual([]);

      // What the quote view, the PDF and the sign page print: the overall discount in the totals only (client report
      // 27 Dec 2026, BUG-03; it used to be on each priced line).
      const record = (await getQuoteById(A.scope, String(quote._id)))!;
      expect(unpricedItemCount(record)).toBe(0);
      const printed = computeQuotePdfLines(record);
      const pricedLines = printed.lineItems.filter((line) => line.kind === "item" && line.totalExcludingTaxBeforeDiscount !== 0);
      expect(pricedLines).toHaveLength(25);
      expect(pricedLines.every((line) => line.discountPercentage === 0)).toBe(true);
      expect(printed.lineItems.reduce((sum, line) => sum + line.discountAmountExcludingTax, 0)).toBe(0);
      expect(printed.lineItems.filter((line) => line.kind === "item").reduce((sum, line) => sum + line.totalExcludingTax, 0)).toBe(COMPLEX_EXPECTED.importedCents);
      expect(printed.lineItems.filter((line) => "mention" in line).map((line) => [line.number, (line as { mention?: string }).mention])).toEqual([
        [COMPLEX_EXPECTED.memo, "pm"],
        [COMPLEX_EXPECTED.included, "included"],
      ]);
      expect(printed.totals).toMatchObject({
        linesExcludingTax: COMPLEX_EXPECTED.importedCents,
        globalDiscountExcludingTax: COMPLEX_EXPECTED.quote.globalDiscount,
        totalExcludingTax: COMPLEX_EXPECTED.quote.totalExcludingTax,
        totalVat: COMPLEX_EXPECTED.quote.totalVat,
        totalIncludingTax: COMPLEX_EXPECTED.quote.totalIncludingTax,
      });

      // Header and conditions of the quote.
      expect(quote.subject).toBe(COMPLEX_EXPECTED.subject);
      expect(quote.paymentTerms).toBe(COMPLEX_EXPECTED.paymentTerms);
      expect((quote.notes ?? "").split("\n")).toEqual(COMPLEX_EXPECTED.notes);
      expect((quote.notes ?? "").match(/Délai d'exécution/g)).toHaveLength(1);
    }
    expect(comparable(quotes[1])).toEqual(comparable(quotes[0]));
  });

  it("the three AI modes give the same quote for the Word file", async () => {
    const results: ReturnType<typeof comparable>[] = [];
    for (const mode of MODES) {
      await clearDb();
      A = await seedTenant("Construction SA");
      clientId = String((await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id);
      results.push(comparable(await quoteOf(COMPLEX_DOCX_FILE, DOCX, mode)));
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });
});
