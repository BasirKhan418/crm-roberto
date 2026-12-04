/**
 * M07/B1: scripts/migrations/20261205-invoice-kind-standard.ts on the in-memory DB (00-GROUND-RULES §9):
 * dry run → apply → verify → idempotent re-apply → rollback restores the exact previous state (missing vs null).
 */
import { mkdtempSync, readFileSync } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runInvoiceKindStandard, type InvoiceKindReport } from "@/scripts/migrations/20261205-invoice-kind-standard";
import { makeClient, makeCompany, makeInvoice, makeProject, makeUser, makeWorkItem } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

let reportDir: string;
let backupPath: string;
let ids: { invoiceMissing: mongoose.Types.ObjectId; invoiceNull: mongoose.Types.ObjectId; invoiceCredit: mongoose.Types.ObjectId; legacyItem: mongoose.Types.ObjectId; nullItem: mongoose.Types.ObjectId; m07Item: mongoose.Types.ObjectId; amendmentItem: mongoose.Types.ObjectId };

async function snapshot() {
  const db = mongoose.connection.db!;
  return {
    invoices: await db.collection("invoices").find({}).sort({ _id: 1 }).toArray(),
    workitems: await db.collection("workitems").find({}).sort({ _id: 1 }).toArray(),
  };
}

beforeAll(async () => {
  await startMongo();
  reportDir = mkdtempSync(path.join(os.tmpdir(), "m07-invoice-kind-"));
  backupPath = mkdtempSync(path.join(os.tmpdir(), "m07-backup-"));
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  const company = await makeCompany({ name: "Alpha M07 migration" });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  const client = await makeClient({ userId: owner._id, companyId: company._id });
  const project = await makeProject({ companyId: company._id, createdBy: owner._id, clientId: client._id, number: "PRJ-2026-901" });
  const a = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: 1 });
  const b = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: 2 });
  const c = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: 3 });
  const legacy = await makeWorkItem({ companyId: company._id, projectId: project._id, order: 0, description: "Legacy", contractQuantity: 12.5, unitPriceExcludingTax: 1000 });
  const nullOne = await makeWorkItem({ companyId: company._id, projectId: project._id, order: 1, description: "Null", contractQuantity: 4, unitPriceExcludingTax: 10 });
  const m07 = await makeWorkItem({ companyId: company._id, projectId: project._id, order: 2, description: "M07", contractQuantity: 9, originalContractQuantity: 7, unitPriceExcludingTax: 10 });
  const fromAmendment = await makeWorkItem({ companyId: company._id, projectId: project._id, order: 3, description: "Amendment", contractQuantity: 2, source: "amendment", sourceAmendmentId: new mongoose.Types.ObjectId(), unitPriceExcludingTax: 10 });
  const db = mongoose.connection.db!;
  // Pre-M07 shapes: invoiceKind missing (a) or null (b); c is a credit note already (must stay untouched).
  await db.collection("invoices").updateOne({ _id: a._id }, { $unset: { invoiceKind: "" } });
  await db.collection("invoices").updateOne({ _id: b._id }, { $set: { invoiceKind: null } });
  await db.collection("invoices").updateOne({ _id: c._id }, { $set: { invoiceKind: "credit_note" } });
  await db.collection("workitems").updateOne({ _id: legacy._id }, { $unset: { originalContractQuantity: "", source: "" } });
  await db.collection("workitems").updateOne({ _id: nullOne._id }, { $set: { originalContractQuantity: null, source: null } });
  await db.collection("workitems").updateOne({ _id: fromAmendment._id }, { $unset: { source: "" } });
  ids = { invoiceMissing: a._id, invoiceNull: b._id, invoiceCredit: c._id, legacyItem: legacy._id, nullItem: nullOne._id, m07Item: m07._id, amendmentItem: fromAmendment._id };
});

describe("invoice-kind-standard migration", () => {
  it("dry run writes nothing and counts what --apply would update", async () => {
    const before = await snapshot();
    const { report, reportPath } = await runInvoiceKindStandard({ mode: "dry-run", reportDir });
    expect(await snapshot()).toEqual(before);
    expect(report.counts.invoices).toEqual({ scanned: 3, updated: 2, alreadySet: 1 });
    expect(report.counts.workItemOriginalQuantity).toEqual({ scanned: 4, updated: 2, alreadySet: 2 });
    // the amendment-born item without source is NOT made "quote"
    expect(report.counts.workItemSource).toEqual({ scanned: 4, updated: 2, alreadySet: 2 });
    expect(report.changes.invoiceKind).toEqual({ missing: [], null: [] });
    expect(JSON.parse(readFileSync(reportPath, "utf8")).mode).toBe("dry-run");
  });

  it("apply requires an existing backup path", async () => {
    await expect(runInvoiceKindStandard({ mode: "apply", reportDir })).rejects.toThrow(/backup-path/);
    await expect(runInvoiceKindStandard({ mode: "apply", reportDir, backupPath: path.join(backupPath, "nope") })).rejects.toThrow(/does not exist/);
  });

  it("apply → verify → idempotent → rollback restores exactly (missing stays missing, null stays null)", async () => {
    const before = await snapshot();
    const { report, reportPath } = await runInvoiceKindStandard({ mode: "apply", reportDir, backupPath });
    const db = mongoose.connection.db!;
    const invoices = await db.collection("invoices").find({}).toArray();
    const kindOf = (id: mongoose.Types.ObjectId) => invoices.find((doc) => String(doc._id) === String(id))?.invoiceKind;
    expect([kindOf(ids.invoiceMissing), kindOf(ids.invoiceNull), kindOf(ids.invoiceCredit)]).toEqual(["standard", "standard", "credit_note"]);
    const items = await db.collection("workitems").find({}).toArray();
    const item = (id: mongoose.Types.ObjectId) => items.find((doc) => String(doc._id) === String(id))!;
    expect([item(ids.legacyItem).originalContractQuantity, item(ids.legacyItem).source]).toEqual([12.5, "quote"]);
    expect([item(ids.nullItem).originalContractQuantity, item(ids.nullItem).source]).toEqual([4, "quote"]);
    expect([item(ids.m07Item).originalContractQuantity, item(ids.m07Item).source]).toEqual([7, "quote"]);
    expect(item(ids.amendmentItem).source).toBeUndefined();
    expect(report.backupPath).toBe(backupPath);
    expect(report.changes.invoiceKind).toEqual({ missing: [[String(ids.invoiceMissing)]], null: [[String(ids.invoiceNull)]] });

    const again = await runInvoiceKindStandard({ mode: "apply", reportDir, backupPath });
    expect(again.report.counts.invoices.updated).toBe(0);
    expect(again.report.counts.workItemOriginalQuantity.updated).toBe(0);
    expect(again.report.counts.workItemSource.updated).toBe(0);

    const rolled = await runInvoiceKindStandard({ mode: "rollback", reportDir, rollbackReportPath: reportPath });
    expect(rolled.report.rollback?.restored).toEqual({ invoiceKind: 2, workItemOriginalQuantity: 2, workItemSource: 2 });
    const after = await snapshot();
    expect(after).toEqual(before);
  });

  it("rollback refuses a report that is not an apply of this migration", async () => {
    const { reportPath } = await runInvoiceKindStandard({ mode: "dry-run", reportDir });
    await expect(runInvoiceKindStandard({ mode: "rollback", reportDir, rollbackReportPath: reportPath })).rejects.toThrow(/apply/);
    await expect(runInvoiceKindStandard({ mode: "rollback", reportDir })).rejects.toThrow(/report file/);
  });

  it("the apply report lists the changed ids for an exact rollback", async () => {
    const { reportPath } = await runInvoiceKindStandard({ mode: "apply", reportDir, backupPath });
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as InvoiceKindReport;
    expect(report.changes.workItemOriginalQuantity).toEqual({ missing: [[String(ids.legacyItem)]], null: [[String(ids.nullItem)]] });
    expect(report.changes.workItemSource).toEqual({ missing: [[String(ids.legacyItem)]], null: [[String(ids.nullItem)]] });
  });
});
