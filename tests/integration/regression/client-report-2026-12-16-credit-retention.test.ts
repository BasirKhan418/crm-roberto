/**
 * Client report 16 Dec 2026 (invoicing, item 8): a credit note (avoir) on a progress invoice
 *  - reduces the retention base of that invoice in proportion (summary « retenue retenue », outstanding, release);
 *  - names the same maître d'ouvrage as the credited invoice;
 *  - prints its amounts negative, with the maître d'ouvrage.
 * Worked example: WI-1 100 m² × 100.00 € HT, VAT 17 %, retention 5 %. Progress 40 % → 4 000.00 HT / 4 680.00 TTC,
 * retention 234.00. Credit note 1 000.00 HT → 1 170.00 TTC (25 % of the TTC) → retention 234.00 × 75 % = 175.50.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import WorkItem from "@/db/models/WorkItem";
import { createCreditNote, getBillingSummary, issueProjectInvoice, releaseProjectRetention } from "@/db/repository/project-billing";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { extractPdfText } from "@/tests/setup/pdf-text";

import { buildBillingWorld, params, request, type BillingWorld, type SessionUser } from "../construction/b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as invoicePdfRoute } from "@/app/api/invoices/[id]/pdf/route";

let W: BillingWorld;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
});
beforeEach(async () => {
  await clearDb();
  await Invoice.init();
  W = await buildBillingWorld();
  session.user = W.admin;
});

async function issueProgressWithRetention() {
  await InvoiceSchedule.create({ companyId: W.companyId, projectId: W.projectId, entries: [], retentionPercent: 5 });
  await WorkItem.updateOne({ _id: W.wi1, companyId: W.companyId }, { $set: { completedQuantity: 40 } });
  return issueProjectInvoice({
    companyId: W.companyId,
    tenant: W.tenant,
    userId: W.admin.id,
    project: { _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId },
    request: { kind: "progress" },
    locale: "fr",
  });
}

describe("credit note and retention (client report 16 Dec 2026)", () => {
  it("reduces the retention withheld in proportion to the TTC credited, and releases only what is left", async () => {
    const progress = await issueProgressWithRetention();
    const stored = await Invoice.findOne({ _id: progress._id }).lean<{ totalIncludingTax: number; retention: { amount: number } }>();
    expect(stored?.totalIncludingTax).toBe(468_000);
    expect(stored?.retention.amount).toBe(23_400);

    const before = await getBillingSummary({ companyId: W.companyId, tenant: W.tenant, projectId: W.projectId });
    expect(before.retention.withheld).toBe(23_400);
    expect(before.OUT).toBe(468_000 - 23_400);

    const credit = await createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId: progress._id, input: { amountExclTax: 100_000, reason: "Remise commerciale" }, locale: "fr" });
    expect(credit.totals.totalIncludingTax).toBe(117_000);

    const after = await getBillingSummary({ companyId: W.companyId, tenant: W.tenant, projectId: W.projectId });
    expect(after.retention.withheld).toBe(17_550); // 234.00 × (4 680 − 1 170) / 4 680
    expect(after.OUT).toBe(468_000 - 117_000 - 17_550);
    // The credited invoice itself is never modified (its stored retention stays as printed).
    expect((await Invoice.findOne({ _id: progress._id }).lean<{ retention: { amount: number } }>())?.retention.amount).toBe(23_400);

    const released = await releaseProjectRetention({ companyId: W.companyId, tenant: W.tenant, projectId: W.projectId, userId: W.admin.id });
    expect(released.amount).toBe(17_550);
    const afterRelease = await getBillingSummary({ companyId: W.companyId, tenant: W.tenant, projectId: W.projectId });
    expect(afterRelease.retention).toMatchObject({ withheld: 0, released: 17_550 });
  });

  it("a fully credited invoice withholds nothing", async () => {
    const progress = await issueProgressWithRetention();
    await createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId: progress._id, input: { amountExclTax: 400_000, reason: "Annulation" }, locale: "fr" });
    const summary = await getBillingSummary({ companyId: W.companyId, tenant: W.tenant, projectId: W.projectId });
    expect(summary.retention.withheld).toBe(0);
  });

  it("names the maître d'ouvrage of the credited invoice and prints its amounts negative", async () => {
    const progress = await issueProgressWithRetention();
    await Invoice.updateOne({ _id: progress._id }, { $set: { ownerSnapshot: { fullName: "Commune de Bertrange", companyName: null } } });
    const credit = await createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId: progress._id, input: { amountExclTax: 100_000, reason: "Remise commerciale" }, locale: "fr" });
    const doc = await Invoice.findOne({ _id: credit._id }).lean<{ ownerSnapshot?: { fullName?: string } | null }>();
    expect(doc?.ownerSnapshot?.fullName).toBe("Commune de Bertrange");

    const response = await invoicePdfRoute(request(`/api/invoices/${credit._id}/pdf?locale=fr`), params({ id: credit._id }));
    expect(response.status).toBe(200);
    const text = (await extractPdfText(Buffer.from(await response.arrayBuffer()))).join("\n");
    expect(text).toContain("Commune de Bertrange");
    for (const expected of ["-1 000,00 €", "-170,00 €", "-1 170,00 €"]) expect(text, expected).toContain(expected);
  });

  it("an older credit note without the maître d'ouvrage prints the one of the credited invoice", async () => {
    const progress = await issueProgressWithRetention();
    await Invoice.updateOne({ _id: progress._id }, { $set: { ownerSnapshot: { fullName: "Commune de Bertrange", companyName: null } } });
    const credit = await createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId: progress._id, input: { amountExclTax: 100_000, reason: "Remise commerciale" }, locale: "fr" });
    await Invoice.updateOne({ _id: credit._id }, { $set: { ownerSnapshot: null } });
    const response = await invoicePdfRoute(request(`/api/invoices/${credit._id}/pdf?locale=fr`), params({ id: credit._id }));
    const text = (await extractPdfText(Buffer.from(await response.arrayBuffer()))).join("\n");
    expect(text).toContain("Commune de Bertrange");
  });
});
