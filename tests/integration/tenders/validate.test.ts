/**
 * M04/B5: tender review (PATCH rows with optimistic concurrency, server recompute, hide / delete rules,
 * reset-row) and validation into a DRAFT quote (1:1 lines in review order, totals from computeQuoteTotals,
 * idempotency, concurrency, company scoping, project links + "tender_original" document).
 */
import { promises as fs } from "fs";
import path from "path";
import { createHash } from "crypto";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import DocumentModel from "@/db/models/Document";
import Quote from "@/db/models/Quote";
import TenderDocument from "@/db/models/TenderDocument";
import {
  createTender,
  getTender,
  resetTenderRow,
  updateTenderRows,
  validateTender,
  type TenderRecord,
  type TenderRowRecord,
} from "@/db/repository/tender";
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from "@/lib/quote-calculations";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { processTenderExtraction } from "@/lib/tenders/process";
import type { TenderRowEdit } from "@/lib/tenders/review";
import { makeClient, makeProject, makeTender } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const FIXTURE = path.join(process.cwd(), "tests/fixtures/tenders/dpgf-gros-oeuvre.xlsx");
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ORIGINAL_DRIVER = process.env.STORAGE_DRIVER;
const QUOTE_DEFAULTS = { paymentTerms: null, validityDays: 30 };

let A: Tenant;
let B: Tenant;
let clientA: string;

type QuoteLineDoc = Record<string, unknown> & { kind: string; quantity: number; unitPriceExcludingTax: number; baseUnitPriceExcludingTax: number; vatRate: number };
type QuoteDoc = Record<string, unknown> & { lineItems: QuoteLineDoc[]; projectId?: unknown };
type DocumentDoc = Record<string, unknown> & { versions: Array<Record<string, unknown>> };

type ExpectedRow = { kind: string; number: string | null; description: string; unit: string | null; quantity: number | null };

/** The xlsx fixture, uploaded and extracted for real (engine → classification), ends in review. */
async function extractedFixtureTender(tenant: Tenant): Promise<TenderRecord> {
  const bytes = await fs.readFile(FIXTURE);
  const storageKey = buildCompanyStorageKey({ companyId: tenant.companyId, area: "tenders", fileName: "dpgf-gros-oeuvre.xlsx" });
  await getStorageDriver().putObject({ key: storageKey, body: bytes, contentType: XLSX });
  const created = await createTender({
    companyId: tenant.companyId,
    scope: tenant.scope,
    createdBy: tenant.admin.id,
    title: "DPGF Lot 02",
    original: { storageKey, fileName: "dpgf-gros-oeuvre.xlsx", mimeType: XLSX, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), pageCount: null },
    sourceType: "xlsx",
  });
  if (!created.success) throw new Error(created.message);
  const processed = await processTenderExtraction({ companyId: String(tenant.companyId), tenderId: String(created.data.tender._id) });
  expect(processed.status).toBe("review");
  return (await getTender({ companyId: tenant.companyId, id: String(created.data.tender._id), withSnapshot: true }))!;
}

/** A small reviewed tender: section 1, items 1.1 / 1.2, a note, section 2, item 2.1 (no quantity), subtotal. */
async function smallTender(tenant: Tenant, extra: { clientId?: string; projectId?: string } = {}) {
  const storageKey = buildCompanyStorageKey({ companyId: tenant.companyId, area: "tenders", fileName: "small.csv" });
  await getStorageDriver().putObject({ key: storageKey, body: Buffer.from("x"), contentType: "text/csv" });
  const doc = await makeTender({
    companyId: tenant.companyId,
    createdBy: tenant.admin.id,
    title: "Small BOQ",
    original: { storageKey, fileName: "small.csv", mimeType: "text/csv", sizeBytes: 1, sha256: "a".repeat(64) },
    sourceType: "csv",
    clientId: extra.clientId,
    projectId: extra.projectId,
    rows: [
      { rowId: "s1", kind: "section", number: "1", level: 1, description: "GROS OEUVRE" },
      { rowId: "i11", kind: "item", number: "1.1", level: 2, description: "Béton de propreté", unit: "m3", unitNormalized: "m3", quantity: 12.5 },
      { rowId: "i12", kind: "item", number: "1.2", level: 2, description: "Semelles filantes", unit: "ml", unitNormalized: "ml", quantity: 40, issues: ["low_ocr_confidence"] },
      { rowId: "n1", kind: "note", level: 2, description: "Prix comprenant fourniture et pose" },
      { rowId: "s2", kind: "section", number: "2", level: 1, description: "ENDUITS" },
      { rowId: "i21", kind: "item", number: "2.1", level: 2, description: "Enduit monocouche", unit: "m²", unitNormalized: "m2", quantity: null, issues: ["qty_unparsed"] },
      { rowId: "t1", kind: "subtotal", level: 2, description: "Sous-total 2" },
    ],
  });
  return (await getTender({ companyId: tenant.companyId, id: String(doc._id), withSnapshot: true }))!;
}

/** The stored rows as the edit list the review screen sends back. */
function asEdits(rows: readonly TenderRowRecord[]): TenderRowEdit[] {
  return rows.map((row) => ({
    rowId: row.rowId,
    kind: row.kind,
    number: row.number,
    description: row.description,
    unit: row.unit,
    quantity: row.quantity,
    unitPriceExcludingTax: row.unitPriceExcludingTax,
    vatRate: row.vatRate,
    hidden: row.hidden,
  }));
}

/** Report v3 I24: flagged rows must be checked before validation — the review screen's « Tout marquer vérifié ». */
function verifiedEdits(rows: TenderRowEdit[]): TenderRowEdit[] {
  return rows.map((row) => ({ ...row, verified: true }));
}

async function save(tenant: Tenant, tender: TenderRecord, rows: TenderRowEdit[], baseUpdatedAt = tender.updatedAt) {
  return updateTenderRows({ companyId: tenant.companyId, id: String(tender._id), userId: tenant.admin.id, rows, baseUpdatedAt: new Date(baseUpdatedAt) });
}

function validate(tenant: Tenant, tender: TenderRecord, input: Partial<{ clientId: string; projectId: string | null; defaultVatRate: number; title: string }> = {}) {
  return validateTender({
    companyId: tenant.companyId,
    scope: tenant.scope,
    id: String(tender._id),
    userId: tenant.admin.id,
    input: { clientId: input.clientId ?? clientA, defaultVatRate: input.defaultVatRate ?? 17, title: input.title, projectId: input.projectId ?? null, date: new Date("2026-12-02T00:00:00Z") },
    quoteDefaults: QUOTE_DEFAULTS,
  });
}

beforeAll(async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_STORAGE_DIR = `${process.cwd()}/.local-storage/test-tender-validate`;
  await startMongo();
});
afterAll(async () => {
  process.env.STORAGE_DRIVER = ORIGINAL_DRIVER;
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Validate");
  B = await seedTenant("Beta Validate");
  clientA = String((await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id);
});

describe("PATCH rows (updateTenderRows)", () => {
  it("edits, reorders, splits, merges (hidden source row) and recomputes level, parents, issues and stats", async () => {
    const tender = await smallTender(A);
    const edits = asEdits(tender.rows);
    const byId = (rows: readonly { rowId: string }[], id: string) => rows.findIndex((row) => row.rowId === id);
    // 2.1 gets a quantity; 1.2 text corrected (its OCR doubt disappears); the note moves above 1.1.
    edits[byId(edits, "i21")] = { ...edits[byId(edits, "i21")], quantity: 30.25 };
    edits[byId(edits, "i12")] = { ...edits[byId(edits, "i12")], description: "Semelles filantes 50x30" };
    const note = edits.splice(byId(edits, "n1"), 1)[0];
    edits.splice(byId(edits, "i11"), 0, note);
    // Split 1.1 (the new row right after it, no number) and delete the extracted subtotal (allowed for subtotals).
    edits.splice(byId(edits, "i11") + 1, 0, { rowId: "new-1", kind: "item", number: null, description: "Béton de propreté (suite)", unit: "m3", quantity: 2 });
    edits.splice(byId(edits, "t1"), 1);
    const renamed = edits.findIndex((row) => row.rowId === "s2");
    edits[renamed] = { ...edits[renamed], description: "ENDUITS ET PEINTURES" };

    const result = await save(A, tender, edits);
    expect(result.success).toBe(true);
    if (!result.success) return;
    const rows = result.data.rows;
    expect(rows.map((row) => row.rowId)).toEqual(["s1", "n1", "i11", "new-1", "i12", "s2", "i21"]);
    expect(rows.map((row) => row.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const get = (id: string) => rows.find((row) => row.rowId === id)!;
    expect(get("i21")).toMatchObject({ quantity: 30.25, editedByUser: true, issues: [] });
    expect(get("i12")).toMatchObject({ description: "Semelles filantes 50x30", editedByUser: true, confidence: 1, issues: [] });
    // Levels come from the numbering ("1" → 0, "1.1" → 1); an unnumbered row sits below the open section.
    expect(get("s1")).toMatchObject({ level: 0, parentRowId: null });
    expect(get("i11")).toMatchObject({ editedByUser: false, level: 1, parentRowId: "s1" });
    expect(get("new-1")).toMatchObject({ editedByUser: true, level: 1, parentRowId: "s1", sourceRef: get("i11").sourceRef, originalOrder: get("i11").originalOrder });
    expect(get("n1")).toMatchObject({ level: 1, parentRowId: "s1" });
    expect(get("s2")).toMatchObject({ description: "ENDUITS ET PEINTURES", level: 0, parentRowId: null });
    expect(get("i21").parentRowId).toBe("s2");
    expect(result.data.stats).toEqual({ rowCount: 7, itemCount: 4, sectionCount: 2, issueCount: 0 });

    const audit = await AuditLog.findOne({ entityType: "tender", entityId: String(tender._id), action: "rows_edited" }).lean<{ newValue: Record<string, number> }>();
    expect(audit?.newValue).toMatchObject({ rowCount: 7, added: 1, removed: 1 });
    // The extraction snapshot is never touched.
    const stored = await TenderDocument.findOne({ _id: tender._id }).lean<{ rowsOriginal: TenderRowRecord[] }>();
    expect(stored!.rowsOriginal.map((row) => row.rowId)).toEqual(["s1", "i11", "i12", "n1", "s2", "i21", "t1"]);
  });

  it("hides source rows (excluded from stats and from the open sections) and flags an item left without quantity", async () => {
    const tender = await smallTender(A);
    const edits = asEdits(tender.rows).map((row) => (row.rowId === "s2" ? { ...row, hidden: true } : row));
    const result = await save(A, tender, edits);
    expect(result.success).toBe(true);
    if (!result.success) return;
    const i21 = result.data.rows.find((row) => row.rowId === "i21")!;
    expect(i21.parentRowId).toBe("s1");
    expect(i21.issues).toContain("qty_unparsed");
    expect(result.data.rows.find((row) => row.rowId === "s2")).toMatchObject({ hidden: true, parentRowId: null });
    expect(result.data.stats).toMatchObject({ rowCount: 6, sectionCount: 1 });
  });

  it("refuses to delete a source item or section (400 with the rowIds), a duplicate rowId, or a reused snapshot rowId", async () => {
    const tender = await smallTender(A);
    const withoutItem = asEdits(tender.rows).filter((row) => row.rowId !== "i11" && row.rowId !== "s2");
    expect(await save(A, tender, withoutItem)).toMatchObject({ success: false, status: 400, field: "rows", details: { rowIds: ["i11", "s2"] } });

    const duplicate = [...asEdits(tender.rows), asEdits(tender.rows)[0]];
    expect(await save(A, tender, duplicate)).toMatchObject({ success: false, status: 400, details: { rowIds: ["s1"] } });

    // The note is deleted (allowed), then a NEW row may not take its snapshot rowId.
    const deleted = await save(A, tender, asEdits(tender.rows).filter((row) => row.rowId !== "n1"));
    expect(deleted.success).toBe(true);
    if (!deleted.success) return;
    const reused = [...asEdits(deleted.data.rows), { rowId: "n1", kind: "note" as const, description: "x" }];
    expect(await save(A, deleted.data, reused)).toMatchObject({ success: false, status: 400, details: { rowIds: ["n1"] } });
  });

  it("returns 409 when the tender changed since baseUpdatedAt, or is no longer in review", async () => {
    const tender = await smallTender(A);
    const first = await save(A, tender, asEdits(tender.rows).map((row) => (row.rowId === "i11" ? { ...row, quantity: 13 } : row)));
    expect(first.success).toBe(true);
    const stale = await save(A, tender, asEdits(tender.rows));
    expect(stale).toMatchObject({ success: false, status: 409, message: "__i18n__:tenders.review.conflict" });

    await TenderDocument.updateOne({ _id: tender._id }, { $set: { status: "extracting" } });
    const fresh = (await getTender({ companyId: A.companyId, id: String(tender._id) }))!;
    expect(await save(A, fresh, asEdits(fresh.rows))).toMatchObject({ success: false, status: 409, message: "__i18n__:tenders.review.notEditable" });
  });

  it("is scoped to the company (another company's tender → 404)", async () => {
    const tender = await smallTender(A);
    expect(await save(B, tender, asEdits(tender.rows))).toMatchObject({ success: false, status: 404 });
    expect(await resetTenderRow({ companyId: B.companyId, id: String(tender._id), userId: B.admin.id, rowId: "i11" })).toMatchObject({ success: false, status: 404 });
  });
});

describe("POST reset-row (resetTenderRow)", () => {
  it("restores an edited row from the snapshot and re-inserts a deleted note at its original place", async () => {
    const tender = await smallTender(A);
    const edits = asEdits(tender.rows)
      .filter((row) => row.rowId !== "n1")
      .map((row) => (row.rowId === "i12" ? { ...row, description: "Changed", quantity: 1, unitPriceExcludingTax: 5000 } : row));
    const saved = await save(A, tender, edits);
    expect(saved.success).toBe(true);

    const restored = await resetTenderRow({ companyId: A.companyId, id: String(tender._id), userId: A.admin.id, rowId: "i12" });
    expect(restored.success).toBe(true);
    if (!restored.success) return;
    expect(restored.data.rows.find((row) => row.rowId === "i12")).toMatchObject({
      description: "Semelles filantes",
      quantity: 40,
      unitPriceExcludingTax: null,
      editedByUser: false,
      issues: ["low_ocr_confidence"],
    });

    const note = await resetTenderRow({ companyId: A.companyId, id: String(tender._id), userId: A.admin.id, rowId: "n1" });
    expect(note.success).toBe(true);
    if (!note.success) return;
    expect(note.data.rows.map((row) => row.rowId)).toEqual(["s1", "i11", "i12", "n1", "s2", "i21", "t1"]);

    expect(await resetTenderRow({ companyId: A.companyId, id: String(tender._id), userId: A.admin.id, rowId: "user-made" })).toMatchObject({ success: false, status: 404 });
  });
});

describe("POST validate (validateTender)", () => {
  it("xlsx fixture: the quote keeps the order, numbering, units and quantities 1:1; totals = computeQuoteTotals", async () => {
    const tender = await extractedFixtureTender(A);
    const expected = (JSON.parse(await fs.readFile(`${FIXTURE}.expected.json`, "utf8")) as { rows: ExpectedRow[] }).rows;
    expect(tender.rows).toHaveLength(expected.length);

    // Prices for three items (cents) and one VAT override, as the review screen would send them.
    const items = tender.rows.filter((row) => row.kind === "item");
    const priced = new Map([
      [items[0].rowId, { unitPriceExcludingTax: 1840, vatRate: null }],
      [items[1].rowId, { unitPriceExcludingTax: 999, vatRate: 8 }],
      [items[2].rowId, { unitPriceExcludingTax: 12345, vatRate: null }],
    ]);
    const saved = await save(A, tender, verifiedEdits(asEdits(tender.rows).map((row) => ({ ...row, ...(priced.get(row.rowId) ?? {}) }))));
    expect(saved.success).toBe(true);
    if (!saved.success) return;

    const result = await validate(A, saved.data, { defaultVatRate: 17 });
    expect(result.success).toBe(true);
    if (!result.success) return;
    const quote = await Quote.findOne({ _id: result.data.quote._id, companyId: A.companyId }).lean<QuoteDoc>();
    // Report v3 I14: the subject is the title found in the document (the upload title is the fallback).
    expect(quote).toMatchObject({ status: "draft", tenderDocumentId: tender._id, clientId: new mongoose.Types.ObjectId(clientA), subject: "Lot 02 Gros œuvre - Résidence Les Tilleuls" });
    const lines = quote!.lineItems;
    // Report v3 I14: the document's own title (preamble) is hidden on import and never becomes a quote line.
    const visibleRows = saved.data.rows.filter((row) => !row.hidden);
    const visibleExpected = expected.filter((_, index) => !saved.data.rows[index].hidden);
    // Client report 16 Dec 2026 (B3): sub-totals and the closing instruction note are not quote lines either.
    expect(saved.data.rows.filter((row) => row.hidden).map((row) => row.hiddenReason)).toEqual(["document_header", "document_subtotal", "document_subtotal", "document_subtotal", "document_subtotal", "document_note"]);
    expect(lines.map((line) => ({ kind: line.kind, number: line.number, description: line.name, unit: line.unit, quantity: line.kind === "item" ? line.quantity : null }))).toEqual(
      visibleExpected.map((row) => ({ kind: row.kind, number: row.number, description: row.description, unit: row.unit, quantity: row.quantity }))
    );
    expect(lines.map((line) => line.sourceRowId)).toEqual(visibleRows.map((row) => row.rowId));
    expect(lines.map((line) => line.level)).toEqual(visibleRows.map((row) => row.level));
    expect(lines[visibleRows.indexOf(visibleRows.find((row) => row.rowId === items[1].rowId)!)]).toMatchObject({ unitPriceExcludingTax: 999, vatRate: 8 });

    const computed = lines.map((line) => computeQuoteLine({ kind: line.kind, quantity: line.quantity, unitPriceExcludingTax: line.unitPriceExcludingTax, baseUnitPriceExcludingTax: line.baseUnitPriceExcludingTax, discountPercentage: 0, vatRate: line.vatRate }));
    const totals = computeQuoteTotalsFromComputedLines(computed);
    expect(quote).toMatchObject({ totalExcludingTax: totals.totalExcludingTax, totalVat: totals.totalVat, totalIncludingTax: totals.totalIncludingTax });
    expect(totals.totalExcludingTax).toBeGreaterThan(0);

    const after = (await getTender({ companyId: A.companyId, id: String(tender._id) }))!;
    expect(after).toMatchObject({ status: "validated", quoteId: new mongoose.Types.ObjectId(result.data.quote._id), clientId: new mongoose.Types.ObjectId(clientA) });
    expect(after.validatedAt).toBeInstanceOf(Date);
    expect(await AuditLog.countDocuments({ entityType: "tender", entityId: String(tender._id), action: "validated" })).toBe(1);
  });

  it("excludes hidden rows, keeps sections / notes / subtotals as zero-amount lines and prices empty as 0", async () => {
    const tender = await smallTender(A);
    const edits = asEdits(tender.rows).map((row) => (row.rowId === "i21" ? { ...row, quantity: 10 } : row.rowId === "i12" ? { ...row, hidden: true } : row));
    const saved = await save(A, tender, edits);
    if (!saved.success) throw new Error(saved.message);
    const result = await validate(A, saved.data);
    if (!result.success) throw new Error(result.message);
    const quote = await Quote.findOne({ _id: result.data.quote._id, companyId: A.companyId }).lean<QuoteDoc>();
    expect(quote!.lineItems.map((line) => [line.sourceRowId, line.kind, line.quantity, line.unitPriceExcludingTax, line.totalExcludingTax])).toEqual([
      ["s1", "section", 0, 0, 0],
      ["i11", "item", 12.5, 0, 0],
      ["n1", "note", 0, 0, 0],
      ["s2", "section", 0, 0, 0],
      ["i21", "item", 10, 0, 0],
      ["t1", "subtotal", 0, 0, 0],
    ]);
  });

  it("refuses items without quantity (400 listing the rowIds) and a tender whose lines are all hidden", async () => {
    const tender = await smallTender(A);
    expect(await validate(A, tender)).toMatchObject({ success: false, status: 400, field: "rows", details: { rowIds: ["i21"] } });
    const allHidden = await save(A, tender, asEdits(tender.rows).map((row) => ({ ...row, hidden: true })));
    if (!allHidden.success) throw new Error(allHidden.message);
    expect(await validate(A, allHidden.data)).toMatchObject({ success: false, status: 400, message: "__i18n__:tenders.review.noItems" });
    expect(await Quote.countDocuments({ companyId: A.companyId })).toBe(0);
  });

  it("refuses flagged rows nobody checked (report v3 I24) until they are marked verified", async () => {
    const tender = await smallTender(A);
    const withQuantity = await save(A, tender, asEdits(tender.rows).map((row) => (row.rowId === "i21" ? { ...row, quantity: 3 } : row)));
    if (!withQuantity.success) throw new Error(withQuantity.message);
    expect(await validate(A, withQuantity.data)).toMatchObject({ success: false, status: 400, message: "__i18n__:tenders.review.rowsToCheck", details: { rowIds: ["i12"] } });
    const checked = await save(A, withQuantity.data, asEdits(withQuantity.data.rows).map((row) => (row.rowId === "i12" ? { ...row, verified: true } : row)));
    if (!checked.success) throw new Error(checked.message);
    expect(checked.data.rows.find((row) => row.rowId === "i12")).toMatchObject({ verified: true, issues: ["low_ocr_confidence"] });
    expect(await validate(A, checked.data)).toMatchObject({ success: true });
  });

  it("is idempotent: a second call answers 409 with the same quoteId and creates nothing", async () => {
    const tender = await smallTender(A);
    const saved = await save(A, tender, verifiedEdits(asEdits(tender.rows).map((row) => (row.rowId === "i21" ? { ...row, quantity: 3 } : row))));
    if (!saved.success) throw new Error(saved.message);
    const first = await validate(A, saved.data);
    if (!first.success) throw new Error(first.message);
    expect(await validate(A, saved.data)).toMatchObject({ success: false, status: 409, details: { quoteId: first.data.quote._id } });
    expect(await Quote.countDocuments({ companyId: A.companyId })).toBe(1);
    // Read-only after validation.
    expect(await save(A, (await getTender({ companyId: A.companyId, id: String(tender._id) }))!, asEdits(saved.data.rows))).toMatchObject({ success: false, status: 409 });
  });

  it("concurrent validations create exactly one quote", async () => {
    const tender = await smallTender(A);
    const saved = await save(A, tender, verifiedEdits(asEdits(tender.rows).map((row) => (row.rowId === "i21" ? { ...row, quantity: 3 } : row))));
    if (!saved.success) throw new Error(saved.message);
    const results = await Promise.all([validate(A, saved.data), validate(A, saved.data), validate(A, saved.data)]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success).every((result) => !result.success && result.status === 409)).toBe(true);
    expect(await Quote.countDocuments({ companyId: A.companyId })).toBe(1);
  });

  it("refuses a client or a project of another company (404) and a client that is not the project's (400)", async () => {
    const tender = await smallTender(A);
    const saved = await save(A, tender, verifiedEdits(asEdits(tender.rows).map((row) => (row.rowId === "i21" ? { ...row, quantity: 3 } : row))));
    if (!saved.success) throw new Error(saved.message);
    const foreignClient = String((await makeClient({ userId: B.admin.id, companyId: B.companyId }))._id);
    expect(await validate(A, saved.data, { clientId: foreignClient })).toMatchObject({ success: false, status: 404, field: "clientId" });
    const foreignProject = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: foreignClient, number: "PRJ-2026-901" }))._id);
    expect(await validate(A, saved.data, { projectId: foreignProject })).toMatchObject({ success: false, status: 404, field: "projectId" });
    const otherClient = String((await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id);
    const project = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: otherClient, number: "PRJ-2026-902" }))._id);
    expect(await validate(A, saved.data, { projectId: project })).toMatchObject({ success: false, status: 400, field: "clientId" });
    expect(await validate(B, saved.data, { clientId: foreignClient })).toMatchObject({ success: false, status: 404 });
    expect((await getTender({ companyId: A.companyId, id: String(tender._id) }))!.status).toBe("review");
    expect(await Quote.countDocuments({})).toBe(0);
  });

  it("with a project: links the tender and the quote, and files the original as a 'tender_original' document (same object)", async () => {
    const project = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA, number: "PRJ-2026-903" }))._id);
    const tender = await smallTender(A);
    const saved = await save(A, tender, verifiedEdits(asEdits(tender.rows).map((row) => (row.rowId === "i21" ? { ...row, quantity: 3 } : row))));
    if (!saved.success) throw new Error(saved.message);
    const result = await validate(A, saved.data, { projectId: project });
    if (!result.success) throw new Error(result.message);
    const quote = await Quote.findOne({ _id: result.data.quote._id, companyId: A.companyId }).lean<QuoteDoc>();
    expect(String(quote!.projectId)).toBe(project);
    expect(String(result.data.tender.projectId)).toBe(project);
    const documents = await DocumentModel.find({ companyId: A.companyId, projectId: new mongoose.Types.ObjectId(project) }).lean<DocumentDoc[]>();
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ category: "tender_original", name: "Small BOQ", currentVersion: 1 });
    expect(documents[0].versions[0]).toMatchObject({ storageKey: tender.original.storageKey, sha256: tender.original.sha256, fileName: "small.csv", version: 1 });
  });
});
