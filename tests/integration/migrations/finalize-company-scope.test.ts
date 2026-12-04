/**
 * M10/B2: scripts/migrations/20261206-finalize-company-scope.ts on the in-memory DB (00-GROUND-RULES.md §9, M10-D2):
 * refusals (null companyId, duplicate numbers) change nothing · dry run writes nothing · apply drops the per-user and
 * partial uniques and creates the non-partial _v2 uniques (which reject a duplicate) · idempotent second apply ·
 * rollback restores the original index set exactly (listIndexes incl. options) · production guard.
 *
 * The invoices/quotes collections are rebuilt in beforeEach with the M01 index set (as production has it today), so
 * the test does not depend on what the current Mongoose schemas declare.
 */
import { mkdtempSync, readFileSync } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import { isInvoiceNumberDuplicateError } from "@/lib/invoice-number";
import {
  productionGuard,
  runFinalizeCompanyScope,
  type FinalizeReport,
  type IndexSpec,
} from "@/scripts/migrations/20261206-finalize-company-scope";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

let reportDir: string;
let backupPath: string;

const oid = () => new mongoose.Types.ObjectId();
const companyA = oid();
const companyB = oid();
const userA1 = oid();
const userA2 = oid();
const userB = oid();

const db = () => mongoose.connection.db!;

/** The M01 index set of invoices / quotes (db/models/*.ts at m09-done) plus one ordinary index that must survive. */
async function createM01Collections() {
  for (const name of ["invoices", "quotes"]) {
    if ((await db().listCollections({ name }).toArray()).length > 0) await db().dropCollection(name);
  }
  const invoices = db().collection("invoices");
  await invoices.createIndex({ userId: 1, invoiceNumber: 1 }, { unique: true, name: "unique_user_invoice_number" });
  await invoices.createIndex(
    { userId: 1, invoiceNumberYear: 1, invoiceNumberSequence: 1 },
    {
      unique: true,
      name: "unique_user_invoice_number_sequence",
      partialFilterExpression: { invoiceNumberYear: { $type: "number" }, invoiceNumberSequence: { $type: "number" } },
    }
  );
  await invoices.createIndex(
    { companyId: 1, invoiceNumber: 1 },
    { unique: true, name: "unique_company_invoice_number", partialFilterExpression: { companyId: { $type: "objectId" } } }
  );
  await invoices.createIndex({ companyId: 1, createdAt: -1 }, { background: true });

  const quotes = db().collection("quotes");
  await quotes.createIndex({ user: 1, quoteNumber: 1 }, { unique: true, name: "unique_user_quote_number" });
  await quotes.createIndex(
    { user: 1, quoteNumberYear: 1, quoteNumberSequence: 1 },
    {
      unique: true,
      name: "unique_user_quote_number_sequence",
      partialFilterExpression: { quoteNumberYear: { $type: "number" }, quoteNumberSequence: { $type: "number" } },
    }
  );
  await quotes.createIndex(
    { companyId: 1, quoteNumber: 1 },
    { unique: true, name: "unique_company_quote_number", partialFilterExpression: { companyId: { $type: "objectId" } } }
  );
  await quotes.createIndex({ companyId: 1, createdAt: -1 });
}

function invoiceDoc(companyId: mongoose.Types.ObjectId, userId: mongoose.Types.ObjectId, sequence: number) {
  return {
    _id: oid(),
    companyId,
    userId,
    invoiceNumber: `FAC-2026-${String(sequence).padStart(3, "0")}`,
    invoiceNumberYear: 2026,
    invoiceNumberSequence: sequence,
    createdAt: new Date("2026-11-20T09:00:00.000Z"),
  };
}

function quoteDoc(companyId: mongoose.Types.ObjectId, user: mongoose.Types.ObjectId, sequence: number) {
  return {
    _id: oid(),
    companyId,
    user,
    quoteNumber: `DEV-2026-${String(sequence).padStart(3, "0")}`,
    quoteNumberYear: 2026,
    quoteNumberSequence: sequence,
    createdAt: new Date("2026-11-20T09:00:00.000Z"),
  };
}

async function seed() {
  await db().collection("invoices").insertMany([
    invoiceDoc(companyA, userA1, 1),
    invoiceDoc(companyA, userA2, 2),
    invoiceDoc(companyB, userB, 1), // same number, other company: always allowed
  ]);
  await db().collection("quotes").insertMany([quoteDoc(companyA, userA1, 1), quoteDoc(companyA, userA2, 2), quoteDoc(companyB, userB, 1)]);
  await db().collection("clients").insertMany([
    { _id: oid(), companyId: companyA, user: userA1, fullName: "Client A" },
    { _id: oid(), companyId: companyB, user: userB, fullName: "Client B" },
  ]);
}

/** listIndexes of both collections, sorted by name (full specs: key, name, v, unique, partialFilterExpression, …). */
async function indexSnapshot(): Promise<Record<string, IndexSpec[]>> {
  const out: Record<string, IndexSpec[]> = {};
  for (const name of ["invoices", "quotes"]) {
    const specs = (await db().collection(name).listIndexes().toArray()) as IndexSpec[];
    out[name] = specs.sort((left, right) => left.name.localeCompare(right.name));
  }
  return out;
}

async function dataSnapshot() {
  const out: Record<string, unknown[]> = {};
  for (const name of ["invoices", "quotes", "clients", "notifications"]) {
    out[name] = await db().collection(name).find({}).sort({ _id: 1 }).toArray();
  }
  return out;
}

const names = (specs: IndexSpec[]) => specs.map((spec) => spec.name).sort();

beforeAll(async () => {
  await startMongo();
  // Let Mongoose finish its own index builds before beforeEach replaces the collections with the M01 index set.
  await Promise.all([Invoice.init(), Quote.init()]);
  reportDir = mkdtempSync(path.join(os.tmpdir(), "m10-finalize-"));
  backupPath = mkdtempSync(path.join(os.tmpdir(), "m10-finalize-backup-"));
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  await createM01Collections();
  await seed();
});

describe("finalize-company-scope migration", () => {
  it("(a) refuses (exit 2) while a legacy record has no companyId, and changes nothing", async () => {
    const orphanClient = oid();
    const nullNotification = oid();
    await db().collection("clients").insertOne({ _id: orphanClient, user: userA1, fullName: "Pre-M01" }); // field missing
    await db().collection("notifications").insertOne({ _id: nullNotification, companyId: null, userId: userA1, title: "x" });
    const indexesBefore = await indexSnapshot();
    const dataBefore = await dataSnapshot();

    for (const mode of ["dry-run", "apply"] as const) {
      const { report, reportPath } = await runFinalizeCompanyScope({ mode, reportDir, backupPath });
      expect(report.exitCode).toBe(2);
      expect(report.verification.totalMissingCompanyId).toBe(2);
      expect(report.verification.missingCompanyId.clients).toEqual({ count: 1, sampleIds: [String(orphanClient)] });
      expect(report.verification.missingCompanyId.notifications).toEqual({ count: 1, sampleIds: [String(nullNotification)] });
      expect(report.droppedIndexes).toEqual([]);
      expect(report.createdIndexes).toEqual([]);
      expect(report.message).toMatch(/Run the backfill first/);
      expect(JSON.parse(readFileSync(reportPath, "utf8")).exitCode).toBe(2);
    }
    expect(await indexSnapshot()).toEqual(indexesBefore);
    expect(await dataSnapshot()).toEqual(dataBefore);
  });

  it("(b) refuses (exit 2) on duplicate (companyId, number), and changes nothing", async () => {
    // A backfill that stopped on conflicts never built the partial company index, so duplicates can exist.
    await db().collection("invoices").dropIndex("unique_company_invoice_number");
    const duplicate = invoiceDoc(companyA, userA2, 1); // FAC-2026-001 a second time in company A (other user)
    duplicate.invoiceNumberSequence = 901; // keeps the per-user sequence index happy
    await db().collection("invoices").insertOne(duplicate);
    const indexesBefore = await indexSnapshot();
    const dataBefore = await dataSnapshot();

    const { report } = await runFinalizeCompanyScope({ mode: "apply", reportDir, backupPath });
    expect(report.exitCode).toBe(2);
    expect(report.verification.totalMissingCompanyId).toBe(0);
    expect(report.verification.duplicateNumbers).toHaveLength(1);
    expect(report.verification.duplicateNumbers[0]).toMatchObject({ collection: "invoices", companyId: String(companyA), number: "FAC-2026-001" });
    expect(report.verification.duplicateNumbers[0].ids).toContain(String(duplicate._id));
    expect(report.droppedIndexes).toEqual([]);
    expect(await indexSnapshot()).toEqual(indexesBefore);
    expect(await dataSnapshot()).toEqual(dataBefore);
  });

  it("dry run writes nothing and plans the 6 drops and 2 creations", async () => {
    const indexesBefore = await indexSnapshot();
    const dataBefore = await dataSnapshot();
    const { report, reportPath } = await runFinalizeCompanyScope({ mode: "dry-run", reportDir });
    expect(report.exitCode).toBe(0);
    expect(report.mode).toBe("dry-run");
    expect(report.plan.drop.map((target) => target.name)).toEqual([
      "unique_user_invoice_number",
      "unique_user_invoice_number_sequence",
      "unique_user_quote_number",
      "unique_user_quote_number_sequence",
      "unique_company_invoice_number",
      "unique_company_quote_number",
    ]);
    expect(report.plan.create.map((target) => target.name)).toEqual(["unique_company_invoice_number_v2", "unique_company_quote_number_v2"]);
    expect(report.droppedIndexes).toEqual([]);
    expect(report.createdIndexes).toEqual([]);
    expect(path.basename(reportPath)).toMatch(/^finalize-company-scope-.*-dry-run\.json$/);
    expect(await indexSnapshot()).toEqual(indexesBefore);
    expect(await dataSnapshot()).toEqual(dataBefore);
  });

  it("refuses --apply without an existing backup path", async () => {
    await expect(runFinalizeCompanyScope({ mode: "apply", reportDir })).rejects.toThrow(/backup-path/);
    await expect(runFinalizeCompanyScope({ mode: "apply", reportDir, backupPath: "/definitely/not/here" })).rejects.toThrow(/does not exist/);
  });

  it("(c)(d)(e) apply swaps the indexes, _v2 rejects a duplicate, a second apply is a no-op, rollback restores exactly", async () => {
    const indexesBefore = await indexSnapshot();
    const dataBefore = await dataSnapshot();

    // (c) apply
    const { report, reportPath } = await runFinalizeCompanyScope({ mode: "apply", reportDir, backupPath });
    expect(report.exitCode).toBe(0);
    expect(report.message).toBe("Applied.");
    expect(report.backupPath).toBe(backupPath);
    const after = await indexSnapshot();
    expect(names(after.invoices)).toEqual(["_id_", "companyId_1_createdAt_-1", "unique_company_invoice_number_v2"]);
    expect(names(after.quotes)).toEqual(["_id_", "companyId_1_createdAt_-1", "unique_company_quote_number_v2"]);
    const invoiceV2 = after.invoices.find((spec) => spec.name === "unique_company_invoice_number_v2")!;
    expect(invoiceV2).toMatchObject({ key: { companyId: 1, invoiceNumber: 1 }, unique: true });
    expect(invoiceV2.partialFilterExpression).toBeUndefined();
    const quoteV2 = after.quotes.find((spec) => spec.name === "unique_company_quote_number_v2")!;
    expect(quoteV2).toMatchObject({ key: { companyId: 1, quoteNumber: 1 }, unique: true });
    expect(quoteV2.partialFilterExpression).toBeUndefined();
    expect(await dataSnapshot()).toEqual(dataBefore);

    // The report keeps the full key/options of every dropped index (what rollback recreates).
    expect(report.droppedIndexes.map((entry) => entry.spec.name)).toEqual([
      "unique_user_invoice_number",
      "unique_user_invoice_number_sequence",
      "unique_user_quote_number",
      "unique_user_quote_number_sequence",
      "unique_company_invoice_number",
      "unique_company_quote_number",
    ]);
    const droppedSequence = report.droppedIndexes.find((entry) => entry.spec.name === "unique_user_invoice_number_sequence")!;
    expect(droppedSequence.spec).toMatchObject({
      key: { userId: 1, invoiceNumberYear: 1, invoiceNumberSequence: 1 },
      unique: true,
      partialFilterExpression: { invoiceNumberYear: { $type: "number" }, invoiceNumberSequence: { $type: "number" } },
    });
    expect(report.createdIndexes.map((entry) => entry.name)).toEqual(["unique_company_invoice_number_v2", "unique_company_quote_number_v2"]);

    // _v2 rejects a duplicate number in the same company (also from another user: the old per-user index did not),
    // and lib/invoice-number.ts still recognises the error as a number collision (retry path).
    const dupInvoice = { ...invoiceDoc(companyA, userA2, 1), invoiceNumberSequence: 777 };
    const invoiceError = await db().collection("invoices").insertOne(dupInvoice).catch((error: unknown) => error);
    expect((invoiceError as { code?: number }).code).toBe(11000);
    expect(String((invoiceError as Error).message)).toContain("unique_company_invoice_number_v2");
    expect(isInvoiceNumberDuplicateError(invoiceError)).toBe(true);
    const quoteError = await db().collection("quotes").insertOne({ ...quoteDoc(companyA, userA2, 1), quoteNumberSequence: 777 }).catch((error: unknown) => error);
    expect((quoteError as { code?: number }).code).toBe(11000);
    expect(String((quoteError as Error).message)).toContain("unique_company_quote_number_v2");
    // Same number in another company is still fine.
    await db().collection("invoices").insertOne(invoiceDoc(oid(), userB, 1));
    await db().collection("invoices").deleteMany({ companyId: { $nin: [companyA, companyB] } });

    // (d) idempotent
    const second = await runFinalizeCompanyScope({ mode: "apply", reportDir, backupPath });
    expect(second.report.exitCode).toBe(0);
    expect(second.report.plan).toEqual({ drop: [], create: [] });
    expect(second.report.droppedIndexes).toEqual([]);
    expect(second.report.createdIndexes).toEqual([]);
    expect(second.report.message).toBe("Already applied: nothing to drop or create.");
    expect(await indexSnapshot()).toEqual(after);

    // (e) rollback restores the original index set exactly (names, keys and options)
    const rolled = await runFinalizeCompanyScope({ mode: "rollback", reportDir, rollbackReportPath: reportPath });
    expect(rolled.report.exitCode).toBe(0);
    expect(rolled.report.rollback?.recreated).toHaveLength(6);
    expect(rolled.report.rollback?.dropped).toEqual(["invoices.unique_company_invoice_number_v2", "quotes.unique_company_quote_number_v2"]);
    expect(await indexSnapshot()).toEqual(indexesBefore);
    expect(await dataSnapshot()).toEqual(dataBefore);

    // A second rollback finds nothing to do.
    const again = await runFinalizeCompanyScope({ mode: "rollback", reportDir, rollbackReportPath: reportPath });
    expect(again.report.rollback).toMatchObject({ recreated: [], dropped: [] });
    expect(await indexSnapshot()).toEqual(indexesBefore);
  });

  it("rollback refuses a dry-run or a foreign report", async () => {
    const { reportPath } = await runFinalizeCompanyScope({ mode: "dry-run", reportDir });
    await expect(runFinalizeCompanyScope({ mode: "rollback", reportDir, rollbackReportPath: reportPath })).rejects.toThrow(/--apply run/);
    const parsed = JSON.parse(readFileSync(reportPath, "utf8")) as FinalizeReport;
    expect(parsed.migration).toBe("finalize-company-scope");
    await expect(runFinalizeCompanyScope({ mode: "rollback", reportDir })).rejects.toThrow(/report file/);
  });
});

describe("production guard", () => {
  it.each([
    ["mongodb://127.0.0.1:27017/roby", [], undefined, false],
    ["mongodb://localhost:27017/roby", [], undefined, false],
    ["mongodb+srv://u:p@cluster0.abc.mongodb.net/roby", [], undefined, true],
    ["mongodb+srv://u:p@cluster0.abc.mongodb.net/roby", ["--i-know-this-is-production"], undefined, false],
    ["mongodb://db.staging.example:27017/roby", [], "cluster0.prod.mongodb.net", false],
    ["mongodb+srv://u:p@cluster0.prod.mongodb.net/roby", ["--apply"], "cluster0.prod.mongodb.net", true],
  ])("productionGuard(%s, %j, PRODUCTION_DB_HOSTS=%s) refuses = %s", (uri, argv, hosts, refused) => {
    const refusal = productionGuard(uri, argv, hosts);
    expect(refusal !== null).toBe(refused);
    if (refusal) {
      expect(refusal).toMatch(/Refusing to run against a production host/);
      expect(refusal).not.toContain("u:p@");
    }
  });
});
