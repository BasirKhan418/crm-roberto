/**
 * M07/B1: model validation of the four new models and the Invoice / WorkItem / CompanySettings extensions, and number
 * allocation of amendments / credit notes (Counter, transaction rollback gives the number back).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Amendment from "@/db/models/Amendment";
import CompanySettings from "@/db/models/CompanySettings";
import CompletionReport from "@/db/models/CompletionReport";
import Counter from "@/db/models/Counter";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import ProgressEntry from "@/db/models/ProgressEntry";
import WorkItem from "@/db/models/WorkItem";
import { getCompanySettings } from "@/db/repository/company-settings";
import { allocateConstructionNumber } from "@/lib/construction/numbering";
import { getBillingSettings } from "@/lib/construction/settings";
import { makeClient, makeCompany, makeInvoice, makeProjectInvoice, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const oid = () => new mongoose.Types.ObjectId();

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
});

async function validationPaths(doc: mongoose.Document): Promise<string[]> {
  try {
    await doc.validate();
    return [];
  } catch (error) {
    return Object.keys((error as mongoose.Error.ValidationError).errors ?? {}).sort();
  }
}

describe("ProgressEntry", () => {
  it("rejects negative values and an unknown mode", async () => {
    const base = { companyId: oid(), projectId: oid(), workItemId: oid(), recordedBy: oid(), mode: "quantity", inputValue: 1, cumulativeQuantity: 1, cumulativePercent: 10, previousCumulativeQuantity: 0 };
    expect(await validationPaths(new ProgressEntry(base))).toEqual([]);
    expect(await validationPaths(new ProgressEntry({ ...base, inputValue: -1, cumulativeQuantity: -2, mode: "hours" }))).toEqual(["cumulativeQuantity", "inputValue", "mode"]);
    expect(await validationPaths(new ProgressEntry({ ...base, note: "x".repeat(1001) }))).toEqual(["note"]);
  });
});

describe("Amendment", () => {
  const base = () => ({ companyId: oid(), projectId: oid(), createdBy: oid(), title: "Extra drainage" });

  it("line delta signs: add > 0, remove < 0, modify ≠ 0; remove/modify need a work item; price ≥ 0", async () => {
    const valid = new Amendment({
      ...base(),
      lines: [
        { action: "add", description: "a", quantityDelta: 2, unitPriceExclTax: 100, vatRate: 17 },
        { action: "remove", workItemId: oid(), description: "r", quantityDelta: -1, unitPriceExclTax: 100, vatRate: 17 },
        { action: "modify_quantity", workItemId: oid(), description: "m", quantityDelta: -0.5, unitPriceExclTax: 100, vatRate: 17 },
      ],
    });
    expect(await validationPaths(valid)).toEqual([]);
    const invalid = new Amendment({
      ...base(),
      lines: [
        { action: "add", description: "a", quantityDelta: -2, unitPriceExclTax: -1, vatRate: 17 },
        { action: "remove", description: "r", quantityDelta: 1, unitPriceExclTax: 100, vatRate: 17 },
        { action: "modify_quantity", workItemId: oid(), description: "m", quantityDelta: 0, unitPriceExclTax: 100, vatRate: 101 },
      ],
    });
    expect(await validationPaths(invalid)).toEqual([
      "lines.0.quantityDelta",
      "lines.0.unitPriceExclTax",
      "lines.1.quantityDelta",
      "lines.1.workItemId",
      "lines.2.quantityDelta",
      "lines.2.vatRate",
    ]);
  });

  it("defaults (draft, project, manager) and unknown status / decision rejected", async () => {
    const doc = new Amendment(base());
    expect([doc.status, doc.parentType, doc.origin, doc.number, doc.signing.decision]).toEqual(["draft", "project", "manager", null, null]);
    expect(await validationPaths(new Amendment({ ...base(), status: "approved", signing: { decision: "maybe" } }))).toEqual(["signing.decision", "status"]);
  });

  it("number unique per company; signing token hash unique (partial: nulls never collide)", async () => {
    await Amendment.init();
    const companyId = oid();
    await Amendment.create({ ...base(), companyId, number: "AVN-2026-001" });
    await Amendment.create({ ...base(), companyId });
    await Amendment.create({ ...base(), companyId });
    await Amendment.create({ ...base(), number: "AVN-2026-001" });
    await expect(Amendment.create({ ...base(), companyId, number: "AVN-2026-001" })).rejects.toMatchObject({ code: 11000 });
    await Amendment.create({ ...base(), signing: { tokenHash: "a".repeat(64) } });
    await expect(Amendment.create({ ...base(), signing: { tokenHash: "a".repeat(64) } })).rejects.toMatchObject({ code: 11000 });
  });
});

describe("InvoiceSchedule", () => {
  it("one schedule per project and company; entry enums enforced", async () => {
    await InvoiceSchedule.init();
    const companyId = oid();
    const projectId = oid();
    const entry = { type: "advance", mode: "percent", value: 30, plannedDate: new Date() };
    await InvoiceSchedule.create({ companyId, projectId, entries: [entry] });
    await expect(InvoiceSchedule.create({ companyId, projectId, entries: [] })).rejects.toMatchObject({ code: 11000 });
    expect(await validationPaths(new InvoiceSchedule({ companyId, projectId, advanceRecoveryMode: "x", entries: [{ ...entry, type: "deposit", status: "done", value: -1 }] }))).toEqual([
      "advanceRecoveryMode",
      "entries.0.status",
      "entries.0.type",
      "entries.0.value",
    ]);
  });
});

describe("CompletionReport", () => {
  it("requires project, client and completion date; one version number per project", async () => {
    await CompletionReport.init();
    expect(await validationPaths(new CompletionReport({ companyId: oid(), createdBy: oid() }))).toEqual(["clientId", "completionDate", "projectId"]);
    const base = { companyId: oid(), projectId: oid(), clientId: oid(), createdBy: oid(), completionDate: new Date() };
    await CompletionReport.create(base);
    await expect(CompletionReport.create(base)).rejects.toMatchObject({ code: 11000 });
    await CompletionReport.create({ ...base, version: 2 });
    expect(await validationPaths(new CompletionReport({ ...base, status: "approved", signature: { method: "fax", geo: { lat: 91, lng: 0 } } }))).toEqual([
      "signature.geo.lat",
      "signature.method",
      "status",
    ]);
  });
});

describe("Invoice M07 extensions", () => {
  it("new invoices default to invoiceKind standard; unknown kinds rejected; INVOICE_STATUS unchanged", async () => {
    const company = await makeCompany({ name: "Alpha M07 inv" });
    const owner = await makeUser({ companyId: company._id, role: "administrator" });
    const client = await makeClient({ userId: owner._id, companyId: company._id });
    const invoice = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: 1 });
    const stored = await Invoice.findOne({ _id: invoice._id, companyId: company._id }).lean<Record<string, unknown>>();
    expect(stored?.invoiceKind).toBe("standard");
    expect(stored?.creditedAmountExclTax).toBe(0);
    // Client report 17 Dec 2026 (I8): "draft" is now a status (an unnumbered invoice); an unknown status is still refused.
    const doc = new Invoice({ ...stored, _id: oid(), invoiceKind: "deposit", status: "cancelled" });
    expect(await validationPaths(doc)).toEqual(["invoiceKind", "status"]);
  });

  it("a credit note (AV series) never takes an invoice-series year/sequence, so FAC-2026-001 and AV-2026-001 coexist", async () => {
    const company = await makeCompany({ name: "Alpha M07 credit" });
    const owner = await makeUser({ companyId: company._id, role: "administrator" });
    const client = await makeClient({ userId: owner._id, companyId: company._id });
    const projectId = oid();
    const fac = await makeProjectInvoice({ userId: owner._id, companyId: company._id, projectId, client, invoiceKind: "progress", invoiceNumber: "FAC-2026-001", sequence: 1, totalExcludingTax: 280000, totalVat: 47600 });
    const credit = await makeProjectInvoice({
      userId: owner._id,
      companyId: company._id,
      projectId,
      client,
      invoiceKind: "credit_note",
      invoiceNumber: "AV-2026-001",
      sequence: 1,
      totalExcludingTax: 20000,
      totalVat: 3400,
      creditNoteOfInvoiceId: fac._id,
      creditNoteReason: "2 m² not done",
    });
    expect(credit.invoiceNumberYear).toBeNull();
    expect(credit.invoiceNumberSequence).toBeNull();
    expect(credit.status).toBe("paid");
    // real insert through Mongoose (indexes built) succeeds for both, and a second AV-2026-001 is refused
    await Invoice.init();
    const plain = (await Invoice.findOne({ _id: credit._id, companyId: company._id }).lean()) as Record<string, unknown>;
    await expect(Invoice.create({ ...plain, _id: oid() })).rejects.toMatchObject({ code: 11000 });
    const noPattern = new Invoice({ ...plain, _id: oid(), invoiceNumber: "AV-2026-002", invoiceNumberPattern: null });
    expect(await validationPaths(noPattern)).toEqual(["invoiceNumber"]);
    const negative = new Invoice({ ...plain, _id: oid(), invoiceNumber: "AV-2026-003", creditedAmountExclTax: -1, advanceRecovery: { amountExclTax: -5 } });
    expect(await validationPaths(negative)).toEqual(["advanceRecovery.amountExclTax", "creditedAmountExclTax"]);
  });
});

describe("WorkItem M07 extensions", () => {
  it("source enum, defaults, and originalContractQuantity ≥ 0", async () => {
    const base = { companyId: oid(), projectId: oid(), order: 0, description: "x" };
    const doc = new WorkItem(base);
    expect([doc.source, doc.invoicedQuantity, doc.lastProgressAt, doc.originalContractQuantity]).toEqual(["quote", 0, null, null]);
    expect(await validationPaths(new WorkItem({ ...base, source: "tender", originalContractQuantity: -1 }))).toEqual(["originalContractQuantity", "source"]);
  });
});

describe("CompanySettings billing + numbering, and number allocation", () => {
  it("defaults and getBillingSettings", async () => {
    const companyId = oid();
    const settings = await getCompanySettings(companyId);
    expect(settings.billing).toEqual({ advanceRecoveryMode: "prorata", allowProgressOverrun: false, hideAmountsOnCompletion: false, amendmentValidityDays: 30, completionLinkValidityDays: 14 });
    expect(settings.numbering.amendment).toEqual({ pattern: "AVN-{YYYY}-{SEQ:3}", resetPolicy: "yearly" });
    expect(settings.numbering.creditNote).toEqual({ pattern: "AV-{YYYY}-{SEQ:3}", resetPolicy: "yearly" });
    await CompanySettings.updateOne({ companyId }, { $set: { "billing.advanceRecoveryMode": "final", "billing.amendmentValidityDays": 10 } });
    expect(await getBillingSettings(companyId)).toEqual(expect.objectContaining({ advanceRecoveryMode: "final", amendmentValidityDays: 10 }));
  });

  it("allocates continuous AVN / AV numbers per company and year; an aborted transaction gives the number back", async () => {
    await Counter.init();
    const companyId = oid();
    const june = new Date("2026-06-15T10:00:00.000Z");
    expect((await allocateConstructionNumber({ companyId, docType: "amendment", date: june })).number).toBe("AVN-2026-001");
    expect((await allocateConstructionNumber({ companyId, docType: "amendment", date: june })).number).toBe("AVN-2026-002");
    expect((await allocateConstructionNumber({ companyId: oid(), docType: "amendment", date: june })).number).toBe("AVN-2026-001");
    expect((await allocateConstructionNumber({ companyId, docType: "creditNote", date: june })).number).toBe("AV-2026-001");

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const inside = await allocateConstructionNumber({ companyId, docType: "creditNote", date: june, session });
        expect(inside.number).toBe("AV-2026-002");
        throw new Error("abort");
      });
    } catch (error) {
      expect((error as Error).message).toBe("abort");
    } finally {
      await session.endSession();
    }
    const next = await allocateConstructionNumber({ companyId, docType: "creditNote", date: june });
    expect(next).toEqual({ number: "AV-2026-002", pattern: "AV-{YYYY}-{SEQ:3}", sequence: 2, isTestDocument: false });
    expect((await allocateConstructionNumber({ companyId, docType: "creditNote", date: new Date("2026-12-31T23:30:00.000Z") })).number).toBe("AV-2027-001");
  });
});
