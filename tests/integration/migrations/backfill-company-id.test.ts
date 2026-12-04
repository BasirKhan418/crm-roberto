/**
 * M01/B3: scripts/migrations/20261130-backfill-company-id.ts on the in-memory DB:
 * dry run → apply → idempotent re-apply → counters → rollback restores the exact previous state.
 */
import { mkdtempSync, readFileSync } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Counter from "@/db/models/Counter";
import QuoteSequence from "@/db/models/QuoteSequence";
import {
  isProductionUri,
  LEGACY_COLLECTIONS,
  runBackfillCompanyId,
  type BackfillReport,
} from "@/scripts/migrations/20261130-backfill-company-id";
import {
  makeCatalogueItem,
  makeClient,
  makeCompany,
  makeInvoice,
  makeQuote,
  makeSupplier,
  makeUser,
  setCompanyOwner,
} from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

let reportDir: string;
let backupPath: string;

type Snapshot = Record<string, unknown[]>;

async function snapshot(): Promise<Snapshot> {
  const db = mongoose.connection.db!;
  const out: Snapshot = {};
  for (const { collection } of LEGACY_COLLECTIONS) {
    out[collection] = await db.collection(collection).find({}).sort({ _id: 1 }).toArray();
  }
  out.counters = await db.collection("counters").find({}).sort({ _id: 1 }).project({ updatedAt: 0, createdAt: 0 }).toArray();
  return out;
}

/** Simulates pre-M01 data: legacy documents without the companyId field at all. */
async function stripCompanyIds() {
  const db = mongoose.connection.db!;
  // M10/B2 (user-approved edit): pre-M01 databases had no non-partial per-company uniques (they would reject two
  // stripped documents sharing a number); the backfill's syncIndexes() recreates them from the schema.
  for (const [collection, name] of [["invoices", "unique_company_invoice_number_v2"], ["quotes", "unique_company_quote_number_v2"]] as const) {
    await db.collection(collection).dropIndex(name).catch(() => undefined);
  }
  for (const { collection } of LEGACY_COLLECTIONS) {
    await db.collection(collection).updateMany({}, { $unset: { companyId: "" } });
  }
}

let ids: {
  companyA: mongoose.Types.ObjectId;
  companyB: mongoose.Types.ObjectId;
  ownerA: mongoose.Types.ObjectId;
  memberA: mongoose.Types.ObjectId;
  ownerB: mongoose.Types.ObjectId;
  orphanClient: mongoose.Types.ObjectId;
  noCompanyClient: mongoose.Types.ObjectId;
  conflictInvoices: mongoose.Types.ObjectId[];
};

async function seedLegacy() {
  const companyA = await makeCompany({ name: "Alpha Legacy" });
  const companyB = await makeCompany({ name: "Beta Legacy" });
  const ownerA = await makeUser({ companyId: companyA._id, role: "administrator" });
  const memberA = await makeUser({ companyId: companyA._id, role: "manager" });
  const ownerB = await makeUser({ companyId: companyB._id, role: "administrator" });
  const loner = await makeUser({ companyId: null, role: "administrator" });
  const ghost = await makeUser({ companyId: companyA._id, role: "standard_user" });
  await setCompanyOwner(companyA._id, ownerA._id);
  await setCompanyOwner(companyB._id, ownerB._id);

  const clientA = await makeClient({ userId: ownerA._id });
  const clientB = await makeClient({ userId: ownerB._id });
  await makeSupplier({ userId: memberA._id });
  await makeCatalogueItem({ userId: ownerB._id });

  // Quotes: A has DEV-2026-001..003 (two users), B has DEV-2026-001
  await makeQuote({ userId: ownerA._id, client: clientA, sequence: 1 });
  await makeQuote({ userId: memberA._id, client: clientA, sequence: 3 });
  await makeQuote({ userId: ownerA._id, client: clientA, sequence: 2, status: "sent" });
  await makeQuote({ userId: ownerB._id, client: clientB, sequence: 1 });
  await QuoteSequence.create({ user: ownerA._id, year: 2026, lastCounter: 7 });

  // Invoices: A FAC-2026-005 (owner, paid → payment) and a CONFLICT: FAC-2026-001 issued by both A users
  await makeInvoice({ userId: ownerA._id, client: clientA, sequence: 5, status: "paid" });
  const c1 = await makeInvoice({ userId: ownerA._id, client: clientA, sequence: 1 });
  // Created as 009 because the new per-company unique index forbids a duplicate today; renamed to
  // FAC-2026-001 below once companyId is stripped (pre-M01 data had per-user uniqueness only).
  const c2 = await makeInvoice({ userId: memberA._id, client: clientA, sequence: 9 });
  await makeInvoice({ userId: ownerB._id, client: clientB, sequence: 2 });

  // Orphans: owner user deleted, owner without company
  const orphanClient = await makeClient({ userId: ghost._id });
  await mongoose.connection.db!.collection("users").deleteOne({ _id: ghost._id });
  // M10/B2 (user-approved edit): companyId is required since M10; stripCompanyIds() below removes it again.
  const noCompanyClient = await makeClient({ userId: loner._id, companyId: companyB._id });

  await stripCompanyIds();
  await mongoose.connection.db!.collection("invoices").updateOne({ _id: c2._id }, { $set: { invoiceNumber: "FAC-2026-001" } });
  ids = {
    companyA: companyA._id,
    companyB: companyB._id,
    ownerA: ownerA._id,
    memberA: memberA._id,
    ownerB: ownerB._id,
    orphanClient: orphanClient._id,
    noCompanyClient: noCompanyClient._id,
    conflictInvoices: [c1._id, c2._id],
  };
}

beforeAll(async () => {
  await startMongo();
  await Counter.init();
  reportDir = mkdtempSync(path.join(os.tmpdir(), "m01-backfill-"));
  backupPath = mkdtempSync(path.join(os.tmpdir(), "m01-backup-"));
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  await seedLegacy();
});

function companyOf(doc: Record<string, unknown> | null | undefined) {
  return doc?.companyId ? String(doc.companyId) : null;
}

describe("backfill-company-id migration", () => {
  it("dry run writes nothing and reports correct counts, orphans and conflicts", async () => {
    const before = await snapshot();
    const { report, reportPath } = await runBackfillCompanyId({ mode: "dry-run", reportDir });
    expect(await snapshot()).toEqual(before);

    expect(report.mode).toBe("dry-run");
    expect(report.counts.clients).toMatchObject({ scanned: 4, updated: 2, alreadySet: 0, orphans: 2 });
    expect(report.counts.invoices).toMatchObject({ scanned: 4, updated: 2, conflicts: 2 });
    expect(report.counts.quotes).toMatchObject({ scanned: 4, updated: 4, conflicts: 0 });
    expect(report.counts.payments).toMatchObject({ scanned: 1, updated: 1 });

    const orphanReasons = Object.fromEntries(report.orphans.map((orphan) => [orphan._id, orphan.reason]));
    expect(orphanReasons[String(ids.orphanClient)]).toBe("owner-missing");
    expect(orphanReasons[String(ids.noCompanyClient)]).toBe("owner-has-no-company");

    expect(report.numberConflicts).toHaveLength(1);
    expect(report.numberConflicts[0]).toMatchObject({ collection: "invoices", companyId: String(ids.companyA), number: "FAC-2026-001" });
    expect(report.numberConflicts[0].documents.map((doc) => doc._id).sort()).toEqual(ids.conflictInvoices.map(String).sort());
    expect(report.exitCode).toBe(2);
    expect(report.message).toBe("Number conflicts need a human decision. See report.");
    expect(report.updatedIds).toEqual({});
    expect(JSON.parse(readFileSync(reportPath, "utf8")).mode).toBe("dry-run");
  });

  it("refuses --apply without an existing backup path", async () => {
    await expect(runBackfillCompanyId({ mode: "apply", reportDir })).rejects.toThrow(/backup-path/);
    await expect(runBackfillCompanyId({ mode: "apply", reportDir, backupPath: "/definitely/not/here" })).rejects.toThrow(/does not exist/);
  });

  it("apply sets companyId everywhere except orphans and conflicts, is idempotent, seeds counters and rolls back exactly", async () => {
    const before = await snapshot();
    const db = mongoose.connection.db!;

    const { report, reportPath } = await runBackfillCompanyId({ mode: "apply", reportDir, backupPath });
    expect(report.exitCode).toBe(2);
    expect(report.backupPath).toBe(backupPath);
    expect(report.indexes.synced).toBe(false);

    // Every non-orphan, non-conflicting legacy doc now has its owner's company.
    const usersCompany = new Map<string, string>([
      [String(ids.ownerA), String(ids.companyA)],
      [String(ids.memberA), String(ids.companyA)],
      [String(ids.ownerB), String(ids.companyB)],
    ]);
    const skipped = new Set([String(ids.orphanClient), String(ids.noCompanyClient), ...ids.conflictInvoices.map(String)]);
    for (const { collection, ownerField } of LEGACY_COLLECTIONS) {
      for (const doc of await db.collection(collection).find({}).toArray()) {
        if (skipped.has(String(doc._id))) {
          expect(doc.companyId, `${collection} ${doc._id}`).toBeUndefined();
        } else {
          expect(companyOf(doc), `${collection} ${doc._id}`).toBe(usersCompany.get(String(doc[ownerField])));
        }
      }
    }

    // Idempotent: a second apply changes nothing.
    const afterFirst = await snapshot();
    const second = await runBackfillCompanyId({ mode: "apply", reportDir, backupPath });
    for (const counts of Object.values(second.report.counts)) expect(counts.updated).toBe(0);
    expect(second.report.countersSeeded).toEqual([]);
    expect(await snapshot()).toEqual(afterFirst);

    // Counters equal the max existing sequence per company and year.
    const counter = async (companyId: mongoose.Types.ObjectId, key: string) =>
      (await Counter.findOne({ companyId, key }).lean<{ seq: number } | null>())?.seq ?? null;
    expect(await counter(ids.companyA, "invoice:2026")).toBe(5);
    expect(await counter(ids.companyB, "invoice:2026")).toBe(2);
    expect(await counter(ids.companyA, "quote:2026")).toBe(7); // QuoteSequence.lastCounter 7 > DEV-2026-003
    expect(await counter(ids.companyB, "quote:2026")).toBe(1);

    // Rollback restores the exact previous state (legacy collections + counters).
    const rolled = await runBackfillCompanyId({ mode: "rollback", reportDir, rollbackReportPath: reportPath });
    expect(rolled.report.rollback?.unset.clients).toBe(2);
    expect(await snapshot()).toEqual(before);
  });

  it("without conflicts it backfills everything, syncs the company indexes and exits 0", async () => {
    // Resolve the conflict the way a human would (renumber the member's invoice).
    await mongoose.connection.db!.collection("invoices").updateOne({ _id: ids.conflictInvoices[1] }, { $set: { invoiceNumber: "FAC-2026-006" } });
    const { report } = await runBackfillCompanyId({ mode: "apply", reportDir, backupPath });
    expect(report.exitCode).toBe(0);
    expect(report.numberConflicts).toEqual([]);
    expect(report.indexes.synced).toBe(true);
    const names = (await mongoose.connection.db!.collection("invoices").indexes()).map((index) => index.name);
    expect(names).toContain("unique_company_invoice_number_v2");
    const quoteIndexes = (await mongoose.connection.db!.collection("quotes").indexes()).map((index) => index.name);
    expect(quoteIndexes).toContain("unique_company_quote_number_v2");
    expect(report.counts.invoices.updated).toBe(4);
  });

  it("rollback refuses a dry-run report", async () => {
    const { reportPath } = await runBackfillCompanyId({ mode: "dry-run", reportDir });
    await expect(runBackfillCompanyId({ mode: "rollback", reportDir, rollbackReportPath: reportPath })).rejects.toThrow(/--apply run/);
    const parsed = JSON.parse(readFileSync(reportPath, "utf8")) as BackfillReport;
    expect(parsed.migration).toBe("backfill-company-id");
  });
});

describe("production guard", () => {
  it.each([
    ["mongodb://127.0.0.1:27017/roby", undefined, false],
    ["mongodb://localhost:27017/roby", undefined, false],
    ["mongodb+srv://u:p@cluster0.abc.mongodb.net/roby", undefined, true],
    ["mongodb://db.staging.example:27017/roby", undefined, true],
    ["mongodb://db.staging.example:27017/roby", "cluster0.prod.mongodb.net", false],
    ["mongodb+srv://u:p@cluster0.prod.mongodb.net/roby", "cluster0.prod.mongodb.net", true],
  ])("isProductionUri(%s, PRODUCTION_DB_HOSTS=%s) = %s", (uri, hosts, expected) => {
    expect(isProductionUri(uri, hosts)).toBe(expected);
  });
});
