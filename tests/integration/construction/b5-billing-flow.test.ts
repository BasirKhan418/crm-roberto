/**
 * M07/B5 (T2): the §5.1 worked example end to end through the real route handlers and the repository, on a company
 * created here (never the seed):
 *   advance 30 % → FAC-2026-001 3 000.00 / 3 510.00 · progress 40 % → FAC-2026-002 2 800.00 / 3 276.00 (recovery
 *   1 200.00) · amendment +12 × 100.00 → CT 11 200.00 · progress 75 % + 9 → FAC-2026-003 3 221.43 / 3 769.07 ·
 *   payments → summary OUT 1 769.07, R 2 178.57, WNI 0 · final → FAC-2026-004 2 178.57 / 2 548.93 (Σ HT = CT,
 *   Σ TTC = 13 104.00) · credit note 2 m² on progress #1 → AV-2026-001 200.00 (WI-1 invoiced quantity −2).
 * One continuous FAC series across kinds; the credit note has its own series. Fixture b (credit note 200.00 on
 * progress #1 right after step 4) through the repository. PDF text of each kind carries the expected totals.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import WorkItem from "@/db/models/WorkItem";
import { createCreditNote, getBillingSummary, issueProjectInvoice } from "@/db/repository/project-billing";
import { makeAmendment, makeWorkItem } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { extractPdfText } from "@/tests/setup/pdf-text";

import { buildBillingWorld, params, recordPayment, request, type BillingWorld, type SessionUser } from "./b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as creditNoteRoute } from "@/app/api/invoices/[id]/credit-note/route";
import { GET as invoicePdfRoute } from "@/app/api/invoices/[id]/pdf/route";
import { POST as issueRoute } from "@/app/api/projects/[id]/billing/issue/route";
import { POST as previewRoute } from "@/app/api/projects/[id]/billing/preview/route";
import { GET as summaryRoute } from "@/app/api/projects/[id]/billing/summary/route";

let W: BillingWorld;
const base = () => `/api/projects/${W.projectId}/billing`;

async function issue(body: Record<string, unknown>) {
  const response = await issueRoute(request(`${base()}/issue`, "POST", body), params({ id: String(W.projectId) }));
  const json = await response.json();
  expect(response.status, JSON.stringify(json)).toBe(201);
  return json.item as { _id: string; invoiceNumber: string; invoiceKind: string; totals: { totalExcludingTax: number; totalVat: number; totalIncludingTax: number } };
}

async function summary() {
  const response = await summaryRoute(request(`${base()}/summary`), params({ id: String(W.projectId) }));
  expect(response.status).toBe(200);
  return (await response.json()).item as Record<string, unknown> & { invoices: Array<{ number: string; kind: string }>; creditNotes: Array<{ number: string }> };
}

/** The identity-card title is letter-spaced (pdfjs splits its letters): compare titles without whitespace. */
const compact = (text: string) => text.replace(/\s+/g, "");

async function pdfText(invoiceId: string): Promise<string> {
  const response = await invoicePdfRoute(request(`/api/invoices/${invoiceId}/pdf?locale=fr`), params({ id: invoiceId }));
  expect(response.status).toBe(200);
  return (await extractPdfText(Buffer.from(await response.arrayBuffer()))).join("\n");
}

async function setCompleted(workItemId: mongoose.Types.ObjectId, completedQuantity: number) {
  await WorkItem.updateOne({ _id: workItemId, companyId: W.companyId }, { $set: { completedQuantity } });
}

/** Step 3: amendment AVN accepted, adding WI-2 (12 × 100.00 €) as the B4 apply would leave it. */
async function acceptAmendment(): Promise<mongoose.Types.ObjectId> {
  const amendment = await makeAmendment({
    companyId: W.companyId,
    projectId: W.projectId,
    createdBy: W.manager.id,
    title: "Drainage supplémentaire",
    status: "accepted",
    number: "AVN-2026-001",
    lines: [{ action: "add", description: "Drainage", unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17, totalExclTax: 120000, vatAmount: 20400, totalInclTax: 140400 }],
    totals: { netExclTax: 120000, vat: 20400, netInclTax: 140400 },
  });
  const wi2 = await makeWorkItem({
    companyId: W.companyId,
    projectId: W.projectId,
    order: 2,
    number: "A1.1",
    description: "Drainage supplémentaire",
    unit: "u",
    contractQuantity: 12,
    unitPriceExcludingTax: 10000,
    vatRate: 17,
    source: "amendment",
    sourceAmendmentId: amendment._id,
  });
  return wi2._id as mongoose.Types.ObjectId;
}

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

describe("§5.1 worked example through the routes", () => {
  it("advance → progress #1 → amendment → progress #2 → payments → final → credit note: every number to the cent", async () => {
    // Preview consumes no number.
    const preview = await previewRoute(request(`${base()}/preview`, "POST", { kind: "advance", mode: "percent", value: 30 }), params({ id: String(W.projectId) }));
    expect(preview.status).toBe(200);
    expect((await preview.json()).item.totals).toEqual({ totalExcludingTax: 300000, totalVat: 51000, totalIncludingTax: 351000 });

    // Step 1: advance 30 %.
    const advance = await issue({ kind: "advance", mode: "percent", value: 30 });
    expect(advance).toMatchObject({ invoiceNumber: "FAC-2026-001", invoiceKind: "advance", totals: { totalExcludingTax: 300000, totalVat: 51000, totalIncludingTax: 351000 } });
    const advanceDoc = await Invoice.findOne({ _id: advance._id }).lean();
    expect(advanceDoc).toMatchObject({ projectId: W.projectId, status: "unpaid", advanceSettings: { mode: "percent", value: 30, baseContractTotal: 1000000 } });
    expect(advanceDoc?.lineItems).toHaveLength(1);
    expect(advanceDoc?.lineItems[0]).toMatchObject({ name: "Acompte 30 % – Résidence Test", quantity: 1, unitPriceExcludingTax: 300000, vatRate: 17 });

    // Step 2: 40 m² done → progress #1.
    await setCompleted(W.wi1, 40);
    const p1 = await issue({ kind: "progress" });
    expect(p1).toMatchObject({ invoiceNumber: "FAC-2026-002", invoiceKind: "progress", totals: { totalExcludingTax: 280000, totalVat: 47600, totalIncludingTax: 327600 } });
    const p1Doc = await Invoice.findOne({ _id: p1._id }).lean();
    expect(p1Doc?.advanceRecovery).toMatchObject({ amountExclTax: 120000, vatByRate: [{ vatRate: 17, amountExclTax: 120000, vatAmount: 20400 }] });
    expect(p1Doc?.progressLines?.[0]).toMatchObject({ previousQuantity: 0, cumulativeQuantity: 40, thisQuantity: 40, thisAmountExclTax: 400000, cumulativePercent: 40 });
    // The deduction is NOT a line item (lineItems min constraints, M07 §10).
    expect(p1Doc?.lineItems.map((line) => line.totalExcludingTax)).toEqual([400000]);
    expect(p1Doc?.billingSnapshot).toMatchObject({ sequence: 1, contractTotal: 1000000, invoicedToDate: 580000, remainingToInvoice: 420000, workBilled: 400000 });
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean())?.invoicedQuantity).toBe(40);

    // Step 3: amendment accepted → CT 11 200.00.
    const wi2 = await acceptAmendment();

    // Step 4: WI-1 75 %, WI-2 9 units → progress #2.
    await setCompleted(W.wi1, 75);
    await setCompleted(wi2, 9);
    const p2 = await issue({ kind: "progress" });
    expect(p2).toMatchObject({ invoiceNumber: "FAC-2026-003", totals: { totalExcludingTax: 322143, totalVat: 54764, totalIncludingTax: 376907 } });
    expect((await Invoice.findOne({ _id: p2._id }).lean())?.billingSnapshot).toMatchObject({ sequence: 2, contractTotal: 1120000, amendmentsTotal: 120000 });

    await recordPayment(W, advance._id, 351000);
    await recordPayment(W, p1._id, 327600);
    await recordPayment(W, p2._id, 200000);

    const afterStep4 = await summary();
    expect(afterStep4).toMatchObject({
      C0: 1000000,
      A: 120000,
      CT: 1120000,
      W: 840000,
      ADV: 300000,
      WB: 840000,
      REC: 237857,
      I: 902143,
      INV_TTC: 1055507,
      PAID: 878600,
      OUT: 176907,
      R: 217857,
      WNI: 0,
      percentComplete: 75,
    });
    expect(afterStep4.invoices.map((row) => [row.number, row.kind])).toEqual([
      ["FAC-2026-001", "advance"],
      ["FAC-2026-002", "progress"],
      ["FAC-2026-003", "progress"],
    ]);
    // Nothing new to invoice → 409 billing.nothingToInvoice, and no number was consumed.
    const nothing = await issueRoute(request(`${base()}/issue`, "POST", { kind: "progress" }), params({ id: String(W.projectId) }));
    expect(nothing.status).toBe(409);
    expect((await nothing.json()).message).toBe("__i18n__:billing.nothingToInvoice");

    // Step 5: everything done → final invoice.
    await setCompleted(W.wi1, 100);
    await setCompleted(wi2, 12);
    const final = await issue({ kind: "final" });
    expect(final).toMatchObject({ invoiceNumber: "FAC-2026-004", invoiceKind: "final", totals: { totalExcludingTax: 217857, totalVat: 37036, totalIncludingTax: 254893 } });
    const all = await Invoice.find({ companyId: W.companyId, invoiceKind: { $ne: "credit_note" } }).lean();
    expect(all.reduce((sum, row) => sum + row.totalExcludingTax, 0)).toBe(1120000);
    expect(all.reduce((sum, row) => sum + row.totalIncludingTax, 0)).toBe(1310400);
    expect(await summary()).toMatchObject({ I: 1120000, R: 0, REC: 300000, WB: 1120000, WNI: 0 });

    // Credit note: 2 m² of WI-1 on progress #1 → AV-2026-001, own series; WI-1 invoiced quantity 100 → 98.
    const p1Before = await Invoice.findOne({ _id: p1._id }).lean();
    const credit = await creditNoteRoute(request(`/api/invoices/${p1._id}/credit-note`, "POST", { lines: [{ workItemId: String(W.wi1), quantity: 2 }], reason: "Surface remesurée" }), params({ id: p1._id }));
    const creditJson = await credit.json();
    expect(credit.status, JSON.stringify(creditJson)).toBe(201);
    expect(creditJson.item).toMatchObject({ invoiceNumber: "AV-2026-001", amountExclTax: 20000, totals: { totalExcludingTax: 20000, totalVat: 3400, totalIncludingTax: 23400 }, quantityReductions: [{ workItemId: String(W.wi1), quantity: 2 }] });
    const creditDoc = await Invoice.findOne({ _id: creditJson.item._id }).lean();
    expect(creditDoc).toMatchObject({ invoiceKind: "credit_note", status: "paid", paymentToken: null, invoiceNumberYear: null, invoiceNumberSequence: null, creditNoteOfInvoiceId: new mongoose.Types.ObjectId(p1._id), creditNoteReason: "Surface remesurée", projectId: W.projectId });
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean())?.invoicedQuantity).toBe(98);
    // The original only gets creditedAmountExclTax.
    const p1After = await Invoice.findOne({ _id: p1._id }).lean();
    const strip = (doc: Record<string, unknown> | null) => {
      const copy = { ...(doc ?? {}) };
      delete copy.creditedAmountExclTax;
      delete copy.creditedAmountInclTax; // client report 17 Dec 2026 (I15): the TTC credited is stored too
      delete copy.updatedAt;
      return copy;
    };
    expect(p1After?.creditedAmountExclTax).toBe(20000);
    // Client report 17 Dec 2026 (I15): p1 was paid in full (recorded above without the status recompute); with the
    // credit note nothing is left to pay, so it is marked paid.
    expect(p1After?.status).toBe("paid");
    expect(strip({ ...(p1After as Record<string, unknown>), status: undefined })).toEqual(strip({ ...(p1Before as Record<string, unknown>), status: undefined }));
    const afterCredit = await summary();
    expect(afterCredit).toMatchObject({ I: 1100000, R: 20000, WB: 1100000, W: 1120000, WNI: 20000 });
    expect(afterCredit.creditNotes.map((row) => row.number)).toEqual(["AV-2026-001"]);

    // PDFs: the title, the totals and the frozen contract summary of each kind.
    const advanceText = await pdfText(advance._id);
    expect(compact(advanceText)).toContain("FACTURED'ACOMPTE");
    expect(advanceText).toContain("3 510,00 €");
    const p1Text = await pdfText(p1._id);
    expect(compact(p1Text)).toContain("SITUATIONDETRAVAUXN°1");
    for (const expected of ["AVANCEMENT DES TRAVAUX", "4 000,00 €", "- 1 200,00 €", "2 800,00 €", "476,00 €", "3 276,00 €", "RÉCAPITULATIF DU MARCHÉ (HT)", "10 000,00 €", "5 800,00 €", "4 200,00 €"]) {
      expect(p1Text, expected).toContain(expected);
    }
    const p2Text = await pdfText(p2._id);
    expect(compact(p2Text)).toContain("SITUATIONDETRAVAUXN°2");
    for (const expected of ["3 221,43 €", "547,64 €", "3 769,07 €", "- 1 178,57 €", "11 200,00 €"]) expect(p2Text, expected).toContain(expected);
    const finalText = await pdfText(final._id);
    expect(compact(finalText)).toContain("FACTUREDESOLDE");
    for (const expected of ["2 178,57 €", "370,36 €", "2 548,93 €", "- 621,43 €"]) expect(finalText, expected).toContain(expected);
    const creditText = await pdfText(creditJson.item._id);
    expect(compact(creditText)).toContain("AVOIR");
    for (const expected of ["AV-2026-001", "Avoir sur la facture FAC-2026-002", "Motif: Surface remesurée", "234,00 €"]) expect(creditText, expected).toContain(expected);
    expect(creditText).not.toContain("Lien de paiement");
  });

  it("fixture b: a credit note of 200.00 on progress #1 right after step 4 (repository)", async () => {
    const issueAs = (request: Parameters<typeof issueProjectInvoice>[0]["request"]) =>
      issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project: { _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId }, request, locale: "fr" });
    await issueAs({ kind: "advance", mode: "percent", value: 30 });
    await setCompleted(W.wi1, 40);
    const p1 = await issueAs({ kind: "progress" });
    const wi2 = await acceptAmendment();
    await setCompleted(W.wi1, 75);
    await setCompleted(wi2, 9);
    await issueAs({ kind: "progress" });

    const credit = await createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId: p1._id, input: { lines: [{ workItemId: String(W.wi1), quantity: 2 }], reason: "Correction" }, locale: "fr" });
    expect(credit).toMatchObject({ invoiceNumber: "AV-2026-001", amountExclTax: 20000 });
    expect(await getBillingSummary({ companyId: W.companyId, tenant: W.tenant, projectId: W.projectId })).toMatchObject({ I: 882143, R: 237857, WB: 820000, WNI: 20000, CT: 1120000 });
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean())?.invoicedQuantity).toBe(73);

    // The 2 m² are billed again by the next progress invoice (M07-D10).
    const next = await issueAs({ kind: "progress" });
    expect(next.draft.progressLines.map((line) => [line.previousQuantity, line.cumulativeQuantity, line.thisAmountExclTax])).toEqual([[73, 75, 20000]]);
    expect(next.invoiceNumber).toBe("FAC-2026-004");
  });
});
