/**
 * M07/B5 (T2/T3 through the route handlers):
 * - credit notes on a standard invoice (by amount, VAT split, own AV series, original untouched except
 *   creditedAmountExclTax), the 409 / 400 / 404 / 403 cases, by-amount credit on a progress invoice leaves
 *   invoicedQuantity alone (M07-D10), a project credit note needs the construction feature;
 * - immutability: PATCH / DELETE of advance / progress / final / credit notes → 409 billing.immutable; standard
 *   invoices keep their rules;
 * - multi-recipient send (3 to + cc in the outbox, sendHistory), the legacy send unchanged, credit notes sendable
 *   without a payment link even in "online" mode, issue + send;
 * - invoices:create without projectFinancials:view → 403 on issue / preview / summary (role-matrix override).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Invoice from "@/db/models/Invoice";
import RoleMatrix from "@/db/models/RoleMatrix";
import WorkItem from "@/db/models/WorkItem";
import { issueProjectInvoice } from "@/db/repository/project-billing";
import { getOutbox } from "@/lib/testing/outbox";
import { makeInvoice } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, params, request, type BillingWorld, type SessionUser } from "./b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as creditNoteRoute } from "@/app/api/invoices/[id]/credit-note/route";
import { DELETE as deleteInvoiceRoute, PATCH as patchInvoiceRoute } from "@/app/api/invoices/[id]/route";
import { POST as sendRoute } from "@/app/api/invoices/[id]/send/route";
import { POST as issueRoute } from "@/app/api/projects/[id]/billing/issue/route";
import { POST as previewRoute } from "@/app/api/projects/[id]/billing/preview/route";
import { GET as summaryRoute } from "@/app/api/projects/[id]/billing/summary/route";

let W: BillingWorld;

const credit = (invoiceId: string, body: unknown) => creditNoteRoute(request(`/api/invoices/${invoiceId}/credit-note`, "POST", body), params({ id: invoiceId }));
const issueAs = (request: Parameters<typeof issueProjectInvoice>[0]["request"]) =>
  issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project: { _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId }, request, locale: "fr" });

async function standardInvoice(sequence = 50) {
  return makeInvoice({ userId: W.admin.id, companyId: W.companyId, client: W.client, sequence, lines: [{ quantity: 2, unitPriceExcludingTax: 15000, vatRate: 17 }, { quantity: 1, unitPriceExcludingTax: 10000, vatRate: 3 }] });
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

describe("credit notes", () => {
  it("standard invoice: by amount (VAT split like the original), own series, original untouched but creditedAmountExclTax", async () => {
    const original = await standardInvoice();
    const before = await Invoice.findOne({ _id: original._id }).lean();
    // HT 40 000 = 30 000 at 17 % + 10 000 at 3 %; credit 100.00 → 75.00 + 25.00.
    const response = await credit(String(original._id), { amountExclTax: 10000, reason: "Geste commercial" });
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(201);
    expect(body.item).toMatchObject({ invoiceNumber: "AV-2026-001", amountExclTax: 10000, totals: { totalExcludingTax: 10000, totalVat: 1275 + 75, totalIncludingTax: 11350 }, quantityReductions: [] });
    const note = await Invoice.findOne({ _id: body.item._id }).lean();
    expect(note?.lineItems.map((line) => [line.vatRate, line.totalExcludingTax])).toEqual([[3, 2500], [17, 7500]]);
    expect(note).toMatchObject({ status: "paid", invoiceKind: "credit_note", paymentToken: null, invoiceNumberPattern: "AV-{YYYY}-{SEQ:3}" });

    const after = await Invoice.findOne({ _id: original._id }).lean();
    expect(after?.creditedAmountExclTax).toBe(10000);
    const strip = (doc: Record<string, unknown> | null) => {
      const copy = { ...(doc ?? {}) };
      delete copy.creditedAmountExclTax;
      delete copy.creditedAmountInclTax; // client report 17 Dec 2026 (I15): the TTC credited is stored too
      delete copy.updatedAt;
      return copy;
    };
    expect(strip(after as Record<string, unknown>)).toEqual(strip(before as Record<string, unknown>));

    // What is left: 300.00; 300.01 → 409; a second note of 300.00 → AV-2026-002.
    const over = await credit(String(original._id), { amountExclTax: 30001, reason: "Trop" });
    expect(over.status).toBe(409);
    expect((await over.json()).message).toBe("__i18n__:creditNotes.exceedsInvoice");
    const second = await credit(String(original._id), { amountExclTax: 30000, reason: "Solde" });
    expect((await second.json()).item.invoiceNumber).toBe("AV-2026-002");

    // A credit note cannot be credited; lines on a standard invoice are invalid; reason / exactly one mode required.
    const ofNote = await credit(body.item._id, { amountExclTax: 100, reason: "x" });
    expect(ofNote.status).toBe(409);
    expect((await ofNote.json()).message).toBe("__i18n__:creditNotes.notCreditable");
    const third = await standardInvoice(51);
    const lines = await credit(String(third._id), { lines: [{ workItemId: String(W.wi1), quantity: 1 }], reason: "x" });
    expect(lines.status).toBe(400);
    expect((await lines.json()).message).toBe("__i18n__:creditNotes.lineInvalid");
    for (const invalid of [{ amountExclTax: 100 }, { amountExclTax: 100, reason: "  " }, { reason: "no mode" }, { amountExclTax: 100, lines: [{ workItemId: String(W.wi1), quantity: 1 }], reason: "both" }, { amountExclTax: -5, reason: "negative" }]) {
      const response = await credit(String(third._id), invalid);
      expect(response.status, JSON.stringify(invalid)).toBe(400);
    }
    // Mass assignment ignored: kind / status / number / companyId in the body change nothing.
    const assigned = await credit(String(third._id), { amountExclTax: 100, reason: "ok", invoiceKind: "advance", status: "unpaid", invoiceNumber: "X-1", companyId: new mongoose.Types.ObjectId().toHexString(), totals: { totalExcludingTax: 1 } });
    const assignedBody = await assigned.json();
    expect(assigned.status).toBe(201);
    expect(await Invoice.findOne({ _id: assignedBody.item._id }).lean()).toMatchObject({ invoiceKind: "credit_note", status: "paid", invoiceNumber: "AV-2026-003", companyId: W.companyId, totalExcludingTax: 100 });
  });

  it("404 other company / unknown; 403 for a technician; project credit note needs construction", async () => {
    const other = await buildBillingWorld({ name: "Other SARL" });
    const foreign = await makeInvoice({ userId: other.admin.id, companyId: other.companyId, client: other.client, sequence: 1 });
    expect((await credit(String(foreign._id), { amountExclTax: 100, reason: "x" })).status).toBe(404);
    expect((await credit(new mongoose.Types.ObjectId().toHexString(), { amountExclTax: 100, reason: "x" })).status).toBe(404);
    expect((await credit("not-an-id", { amountExclTax: 100, reason: "x" })).status).toBe(404);
    session.user = W.technician;
    expect((await credit(String(foreign._id), { amountExclTax: 100, reason: "x" })).status).toBe(403);

    session.user = W.admin;
    const advance = await issueAs({ kind: "advance", mode: "percent", value: 10 });
    await Company.updateOne({ _id: W.companyId }, { $set: { "featureFlags.construction": false } });
    const off = await credit(advance._id, { amountExclTax: 100, reason: "x" });
    expect(off.status).toBe(403);
    expect((await off.json()).message).toBe("Feature disabled");
    // A standard invoice of a company without construction can still be credited.
    const standard = await standardInvoice(60);
    expect((await credit(String(standard._id), { amountExclTax: 100, reason: "x" })).status).toBe(201);
  });

  it("by amount on a progress invoice: invoicedQuantity unchanged; by lines: reduced (M07-D10); lines over what was billed → 400", async () => {
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { completedQuantity: 40 } });
    const progress = await issueAs({ kind: "progress" });
    expect((await credit(progress._id, { amountExclTax: 10000, reason: "Remise" })).status).toBe(201);
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean())?.invoicedQuantity).toBe(40);
    const tooMany = await credit(progress._id, { lines: [{ workItemId: String(W.wi1), quantity: 41 }], reason: "x" });
    expect(tooMany.status).toBe(400);
    const ok = await credit(progress._id, { lines: [{ workItemId: String(W.wi1), quantity: 5 }], reason: "x" });
    expect(ok.status).toBe(201);
    expect((await WorkItem.findOne({ _id: W.wi1 }).lean())?.invoicedQuantity).toBe(35);
    // Already credited 5 of the 40 billed: 36 more is too many.
    expect((await credit(progress._id, { lines: [{ workItemId: String(W.wi1), quantity: 36 }], reason: "x" })).status).toBe(400);
  });
});

describe("immutability", () => {
  it("PATCH / DELETE of project invoices and credit notes → 409 billing.immutable; standard invoices keep their rules", async () => {
    const advance = await issueAs({ kind: "advance", mode: "percent", value: 10 });
    const note = await (await credit(advance._id, { amountExclTax: 1000, reason: "x" })).json();
    for (const id of [advance._id, note.item._id]) {
      const patched = await patchInvoiceRoute(request(`/api/invoices/${id}`, "PATCH", { subject: "Changed" }), params({ id }));
      expect(patched.status).toBe(409);
      expect((await patched.json()).message).toBe("__i18n__:billing.immutable");
      const deleted = await deleteInvoiceRoute(request(`/api/invoices/${id}`, "DELETE"), params({ id }));
      expect(deleted.status).toBe(409);
    }
    expect(await Invoice.countDocuments({ companyId: W.companyId })).toBe(2);
    expect((await Invoice.findOne({ _id: advance._id }).lean())?.subject).not.toBe("Changed");

    // Client report 17 Dec 2026 (I8): an issued standard invoice is locked too (only a draft is edited).
    const standard = await standardInvoice();
    const patchedStandard = await patchInvoiceRoute(request(`/api/invoices/${standard._id}`, "PATCH", { subject: "Changed" }), params({ id: String(standard._id) }));
    expect(patchedStandard.status).toBe(409);
    // A credited standard invoice is never deleted; an uncredited one still is.
    await credit(String(standard._id), { amountExclTax: 100, reason: "x" });
    expect((await deleteInvoiceRoute(request(`/api/invoices/${standard._id}`, "DELETE"), params({ id: String(standard._id) }))).status).toBe(409);
    // Client report 17 Dec 2026 (I8): an issued invoice is never deleted, credited or not (no gap in the numbering).
    const plain = await standardInvoice(52);
    expect((await deleteInvoiceRoute(request(`/api/invoices/${plain._id}`, "DELETE"), params({ id: String(plain._id) }))).status).toBe(409);
  });
});

describe("sending", () => {
  const sendBody = (body: Record<string, unknown>) => ({ locale: "fr", ...body });

  it("3 recipients + cc land in the outbox, sendHistory is appended; the legacy send answers exactly as before", async () => {
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { completedQuantity: 40 } });
    const progress = await issueAs({ kind: "progress" });
    const marker = `Multi ${new mongoose.Types.ObjectId().toHexString()}`;
    const to = ["a@billing.test", "B@Billing.test", "c@billing.test"];
    const response = await sendRoute(request(`/api/invoices/${progress._id}/send`, "POST", sendBody({ to, cc: ["boss@billing.test"], message: marker })), params({ id: progress._id }));
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(body).toEqual({ success: true, message: "__i18n__:serverMessages.invoiceSentSuccessfully", recipients: { to: ["a@billing.test", "b@billing.test", "c@billing.test"], cc: ["boss@billing.test"] } });
    const mails = getOutbox().filter((mail) => mail.text?.includes(marker));
    // Client spec 21 Dec 2026 §1.3 (G3): one e-mail per address (per-recipient "opened" in the send history).
    expect(mails.map((mail) => mail.to)).toEqual([["a@billing.test"], ["b@billing.test"], ["c@billing.test"], ["boss@billing.test"]]);
    for (const mail of mails) expect(mail.attachments[0]).toMatchObject({ filename: `${progress.invoiceNumber}.pdf`, contentType: "application/pdf" });
    const stored = await Invoice.findOne({ _id: progress._id }).lean();
    expect(stored?.sentAt).toBeTruthy();
    expect(stored?.sendHistory?.[0]).toMatchObject({ to: ["a@billing.test", "b@billing.test", "c@billing.test"], cc: ["boss@billing.test"], sentBy: new mongoose.Types.ObjectId(W.admin.id) });

    // Legacy body (no `to`): identical response shape, the client's email, sendHistory appended.
    const standard = await standardInvoice();
    const legacyMarker = `Legacy ${new mongoose.Types.ObjectId().toHexString()}`;
    const legacy = await sendRoute(request(`/api/invoices/${standard._id}/send`, "POST", sendBody({ message: legacyMarker })), params({ id: String(standard._id) }));
    expect(await legacy.json()).toEqual({ success: true, message: "__i18n__:serverMessages.invoiceSentSuccessfully" });
    expect(getOutbox().filter((mail) => mail.text?.includes(legacyMarker)).map((mail) => mail.to)).toEqual([["client@billing.test"]]);

    // Validation: 11 recipients / a bad address → 400. Garage QA report 18 Dec 2026 (RG12): a paid invoice can be sent
    // again as a copy (was 403 cannotSendAPaidInvoice).
    expect((await sendRoute(request(`/api/invoices/${standard._id}/send`, "POST", sendBody({ to: Array.from({ length: 11 }, (_, i) => `x${i}@billing.test`) })), params({ id: String(standard._id) }))).status).toBe(400);
    expect((await sendRoute(request(`/api/invoices/${standard._id}/send`, "POST", sendBody({ to: ["not-an-email"] })), params({ id: String(standard._id) }))).status).toBe(400);
    const paid = await makeInvoice({ userId: W.admin.id, companyId: W.companyId, client: W.client, sequence: 70, status: "paid" });
    const paidResponse = await sendRoute(request(`/api/invoices/${paid._id}/send`, "POST", sendBody({})), params({ id: String(paid._id) }));
    expect(paidResponse.status).toBe(200);
  });

  it("a credit note (status paid) is sendable as a document, never with a payment link", async () => {
    const standard = await standardInvoice();
    const note = await (await credit(String(standard._id), { amountExclTax: 1000, reason: "x" })).json();
    const marker = `Credit ${new mongoose.Types.ObjectId().toHexString()}`;
    const response = await sendRoute(request(`/api/invoices/${note.item._id}/send`, "POST", sendBody({ sendMode: "online", message: marker })), params({ id: note.item._id }));
    expect(response.status, await response.clone().text()).toBe(200);
    const mail = getOutbox().find((entry) => entry.text?.includes(marker));
    expect(mail?.attachments[0]).toMatchObject({ filename: "AV-2026-001.pdf" });
    expect(mail?.html ?? "").not.toContain("/pay/");
    expect((await Invoice.findOne({ _id: note.item._id }).lean())?.paymentToken).toBeNull();
  });

  it("issue with send: true emails the new invoice to the given recipients", async () => {
    const marker = `Issue ${new mongoose.Types.ObjectId().toHexString()}`;
    const response = await issueRoute(
      request(`/api/projects/${W.projectId}/billing/issue`, "POST", { kind: "advance", mode: "fixed", value: 50000, send: true, recipients: ["one@billing.test", "two@billing.test"], message: marker }),
      params({ id: String(W.projectId) })
    );
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(201);
    expect(body.send).toMatchObject({ ok: true, delivery: "sent", to: ["one@billing.test", "two@billing.test"] });
    expect(getOutbox().filter((mail) => mail.text?.includes(marker)).map((mail) => mail.to)).toEqual([["one@billing.test"], ["two@billing.test"]]);
  });
});

describe("projectFinancials:view is required", () => {
  it("invoices:create without projectFinancials:view → 403 on issue / preview / summary; nothing issued", async () => {
    await Company.updateOne({ _id: W.companyId }, { $set: { "featureFlags.advancedRoles": true } });
    await RoleMatrix.create({
      companyId: W.companyId,
      role: "manager",
      moduleKey: "projectFinancials",
      permissions: { canView: false, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false },
      updatedBy: new mongoose.Types.ObjectId(W.admin.id),
    });
    session.user = W.manager;
    const id = String(W.projectId);
    const issued = await issueRoute(request(`/api/projects/${id}/billing/issue`, "POST", { kind: "advance", mode: "percent", value: 10 }), params({ id }));
    expect(issued.status).toBe(403);
    expect((await previewRoute(request(`/api/projects/${id}/billing/preview`, "POST", { kind: "advance", mode: "percent", value: 10 }), params({ id }))).status).toBe(403);
    expect((await summaryRoute(request(`/api/projects/${id}/billing/summary`), params({ id }))).status).toBe(403);
    expect(await Invoice.countDocuments({ companyId: W.companyId })).toBe(0);
    // The administrator (default rights) may.
    session.user = W.admin;
    expect((await issueRoute(request(`/api/projects/${id}/billing/issue`, "POST", { kind: "advance", mode: "percent", value: 10 }), params({ id }))).status).toBe(201);
  });
});
