/**
 * Client report 17 Dec 2026 — invoices (P1 blockers I8, I15, B5), through the real routes and repositories.
 *  - I8: a new invoice is a draft without a number; the number is given when it is issued (continuous numbering);
 *    a client without an address blocks the issue until confirmed; an issued invoice can no longer be edited or
 *    deleted (409), only credited; a draft is never paid, sent or credited.
 *  - I15: after a credit note, the invoice list, the client list and the CSV export subtract it; the credit note has
 *    nothing to pay; the credited invoice's remaining is TTC − credit − payments; the « Impayées » tab counts the
 *    partly paid invoices like the KPI card does and never a credit note.
 *  - B5: a deposit issued from « Nouvelle facture » as an amount settles the 30 % step (« Facturée » + invoice);
 *    a full credit note gives the step back; a step whose date has come is « À émettre » when the schedule is read.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import { createCreditNote, getProjectSchedule, issueProjectInvoice } from "@/db/repository/project-billing";
import { listClients } from "@/db/repository/client";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, params, recordPayment, request, type BillingWorld, type SessionUser } from "../construction/b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const { GET: listInvoicesRoute, POST: createInvoiceRoute } = await import("@/app/api/invoices/route");
const { PATCH: patchInvoiceRoute, DELETE: deleteInvoiceRoute } = await import("@/app/api/invoices/[id]/route");
const { POST: issueRoute } = await import("@/app/api/invoices/[id]/issue/route");
const { POST: creditNoteRoute } = await import("@/app/api/invoices/[id]/credit-note/route");
const { POST: paymentRoute } = await import("@/app/api/invoices/[id]/payments/route");
const { GET: exportRoute } = await import("@/app/api/invoices/export/route");

let W: BillingWorld;
const line = { name: "Réparation toiture", quantity: 1, unitPriceExcludingTax: 200_000, vatRate: 17 };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-17T10:00:00Z"));
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
});
beforeEach(async () => {
  await clearDb();
  await Invoice.init();
  W = await buildBillingWorld({ name: "APPLUX Test" });
  session.user = W.admin;
});

async function createDraft(clientId = String(W.client._id)) {
  const response = await createInvoiceRoute(request("/api/invoices", "POST", { clientId, subject: "Toiture", dueDate: "2027-01-16", lineItems: [line] }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return String((await response.json()).data._id);
}

async function issue(id: string, body: Record<string, unknown> = {}) {
  return issueRoute(request(`/api/invoices/${id}/issue`, "POST", body), params({ id }));
}

async function listRows(query = "") {
  const response = await listInvoicesRoute(request(`/api/invoices?limit=50${query}`));
  expect(response.status).toBe(200);
  const payload = await response.json();
  return (payload.data?.items ?? payload.data ?? payload.items) as Array<Record<string, unknown>>;
}

describe("I8: draft → issue → locked", () => {
  it("creates a draft without a number; issuing gives the next number; the issued invoice is locked", async () => {
    const id = await createDraft();
    const draft = await Invoice.findOne({ _id: id }).setOptions({}).where({ status: "draft" }).lean<{ invoiceNumber: string; status: string; invoiceYear?: number | null }>();
    expect(draft?.status).toBe("draft");
    expect(draft?.invoiceNumber.startsWith("DRAFT-")).toBe(true);

    // A draft can be edited and is not paid, sent or credited.
    const edited = await patchInvoiceRoute(request(`/api/invoices/${id}`, "PATCH", { subject: "Toiture (corrigé)" }), params({ id }));
    expect(edited.status, JSON.stringify(await edited.clone().json())).toBe(200);
    const paid = await paymentRoute(request(`/api/invoices/${id}/payments`, "POST", { amount: 1000, method: "bank_transfer" }), params({ id }));
    expect(paid.status).toBe(409);
    const creditDraft = await creditNoteRoute(request(`/api/invoices/${id}/credit-note`, "POST", { amountExclTax: 1000, reason: "test" }), params({ id }));
    expect(creditDraft.status).toBe(409);

    const issued = await issue(id);
    expect(issued.status, JSON.stringify(await issued.clone().json())).toBe(200);
    const number = (await issued.json()).data.invoiceNumber as string;
    expect(number).toMatch(/2026/);
    const stored = await Invoice.findOne({ _id: id }).lean<{ invoiceNumber: string; status: string; issuedAt: Date | null }>();
    expect(stored).toMatchObject({ invoiceNumber: number, status: "unpaid" });
    expect(stored?.issuedAt).toBeTruthy();

    // Issued: no edit, no delete, no second issue.
    expect((await patchInvoiceRoute(request(`/api/invoices/${id}`, "PATCH", { subject: "x" }), params({ id }))).status).toBe(409);
    expect((await deleteInvoiceRoute(request(`/api/invoices/${id}`, "DELETE"), params({ id }))).status).toBe(409);
    expect(await Invoice.countDocuments({ _id: id })).toBe(1);
    expect((await issue(id)).status).toBe(409);
  });

  it("numbers stay continuous: a deleted draft never uses a number; create → issue → credit", async () => {
    const first = await createDraft();
    const thrownAway = await createDraft();
    const second = await createDraft();
    expect((await deleteInvoiceRoute(request(`/api/invoices/${thrownAway}`, "DELETE"), params({ id: thrownAway }))).status).toBe(200);

    const a = (await (await issue(first)).json()).data.invoiceNumber as string;
    const b = (await (await issue(second)).json()).data.invoiceNumber as string;
    const seq = (value: string) => Number(value.match(/(\d+)\D*$/)?.[1]);
    expect(seq(b)).toBe(seq(a) + 1);

    const credit = await creditNoteRoute(request(`/api/invoices/${first}/credit-note`, "POST", { amountExclTax: 50_000, reason: "Geste commercial" }), params({ id: first }));
    expect(credit.status, JSON.stringify(await credit.clone().json())).toBe(201);
  });

  it("a client without an address blocks the issue until the user confirms", async () => {
    await Client.updateOne({ _id: W.client._id }, { $set: { address: "", addressDetails: { country: "LU" } } });
    const id = await createDraft();
    const refused = await issue(id);
    expect(refused.status).toBe(422);
    expect((await refused.json()).code).toBe("missing_client_address");
    expect((await Invoice.findOne({ _id: id }).where({ status: "draft" }).lean())).toBeTruthy();
    expect((await issue(id, { confirmMissingAddress: true })).status).toBe(200);
  });

  it("drafts stay out of the list totals, the client totals and the export", async () => {
    const id = await createDraft();
    const rows = await listRows();
    expect(rows.find((row) => row._id === id)?.status).toBe("draft");
    const clients = await listClients(W.tenant, { page: 1, limit: 50 } as never);
    const client = clients.items.find((row) => String(row._id) === String(W.client._id));
    expect(client?.totalInvoiced ?? 0).toBe(0);
    const csv = await (await exportRoute(request("/api/invoices/export?format=csv"))).text();
    expect(csv).not.toContain("DRAFT-");
  });
});

describe("I15: a credit note is subtracted everywhere", () => {
  it("list, client and CSV totals = invoices − credit note; remaining = TTC − credit − payments", async () => {
    const id = await createDraft();
    await issue(id);
    // 2 000,00 HT → 2 340,00 TTC; payment 1 000,00; credit note 200,00 HT → 234,00 TTC.
    await recordPayment(W, id, 100_000);
    const credit = await creditNoteRoute(request(`/api/invoices/${id}/credit-note`, "POST", { amountExclTax: 20_000, reason: "Remise" }), params({ id }));
    expect(credit.status, JSON.stringify(await credit.clone().json())).toBe(201);

    const rows = await listRows();
    const original = rows.find((row) => row._id === id)!;
    const note = rows.find((row) => row.invoiceKind === "credit_note")!;
    expect(original.remainingAmount).toBe(234_000 - 23_400 - 100_000);
    expect(note.remainingAmount).toBe(0);
    expect(note.paymentProgressPercent ?? null).toBeNull();

    const clients = await listClients(W.tenant, { page: 1, limit: 50 } as never);
    const client = clients.items.find((row) => String(row._id) === String(W.client._id))!;
    expect(client.totalInvoiced).toBe(234_000 - 23_400);
    expect(client.totalDue).toBe(234_000 - 23_400 - 100_000);

    const csv = await (await exportRoute(request("/api/invoices/export?format=csv"))).text();
    const noteLine = csv.split(/\r?\n/).find((row) => /Avoir|Credit note/.test(row));
    expect(noteLine, csv).toBeTruthy();
    expect(noteLine).toMatch(/-\s?234[.,]00|-234/);
  });

  it("the « Impayées » tab counts partly paid invoices and never a credit note (same as the KPI card)", async () => {
    const a = await createDraft();
    const b = await createDraft();
    await issue(a);
    await issue(b);
    await recordPayment(W, b, 50_000);
    await Invoice.updateOne({ _id: b }, { $set: { status: "partial_paid" } });
    await creditNoteRoute(request(`/api/invoices/${a}/credit-note`, "POST", { amountExclTax: 10_000, reason: "Remise" }), params({ id: a }));

    const unpaid = await listRows("&status=unpaid&includePartial=true");
    expect(unpaid.map((row) => row._id).sort()).toEqual([a, b].sort());
    const paidTab = await listRows("&status=paid");
    expect(paidTab.some((row) => row.invoiceKind === "credit_note")).toBe(false);
  });
});

describe("B5: the schedule step follows its invoice", () => {
  const project = () => ({ _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId });

  it("a deposit typed as an amount settles the 30 % step; a full credit note gives the step back", async () => {
    await InvoiceSchedule.create({
      companyId: W.companyId,
      projectId: W.projectId,
      entries: [{ type: "advance", mode: "percent", value: 30, label: "Acompte à la commande", plannedDate: new Date("2026-12-20T00:00:00Z"), status: "planned" }],
    });
    // Contract 10 000,00 HT → 30 % = 3 000,00 HT, typed as a fixed amount, without a scheduleEntryId.
    const issued = await issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project: project(), request: { kind: "advance", mode: "fixed", value: 300_000 }, locale: "fr" });
    let schedule = await getProjectSchedule({ companyId: W.companyId, projectId: W.projectId });
    expect(schedule.entries[0]).toMatchObject({ status: "issued", invoiceId: issued._id });

    await createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId: issued._id, input: { amountExclTax: 300_000, reason: "Annulation" }, locale: "fr" });
    schedule = await getProjectSchedule({ companyId: W.companyId, projectId: W.projectId });
    expect(schedule.entries[0]).toMatchObject({ status: "planned", invoiceId: null });
  });

  it("an already invoiced step is refused; a partial credit keeps the step invoiced", async () => {
    await InvoiceSchedule.create({
      companyId: W.companyId,
      projectId: W.projectId,
      entries: [{ type: "advance", mode: "percent", value: 30, plannedDate: new Date("2026-12-20T00:00:00Z"), status: "planned" }],
    });
    const stored = await InvoiceSchedule.findOne({ projectId: W.projectId }).lean<{ entries: Array<{ _id: mongoose.Types.ObjectId }> }>();
    const entryId = String(stored!.entries[0]._id);
    const issued = await issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project: project(), request: { scheduleEntryId: entryId }, locale: "fr" });
    await expect(
      issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project: project(), request: { scheduleEntryId: entryId }, locale: "fr" })
    ).rejects.toMatchObject({ status: 409 });
    await createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId: issued._id, input: { amountExclTax: 10_000, reason: "Remise" }, locale: "fr" });
    const schedule = await getProjectSchedule({ companyId: W.companyId, projectId: W.projectId });
    expect(schedule.entries[0]).toMatchObject({ status: "issued", invoiceId: issued._id });
  });

  it("a step whose date has come is « À émettre » as soon as the schedule is read", async () => {
    await InvoiceSchedule.create({
      companyId: W.companyId,
      projectId: W.projectId,
      entries: [
        { type: "advance", mode: "percent", value: 30, plannedDate: new Date("2026-12-17T00:00:00Z"), status: "planned" },
        { type: "advance", mode: "percent", value: 20, plannedDate: new Date("2027-01-15T00:00:00Z"), status: "planned" },
      ],
    });
    const schedule = await getProjectSchedule({ companyId: W.companyId, projectId: W.projectId });
    expect(schedule.entries.map((entry) => entry.status)).toEqual(["proposed", "planned"]);
  });
});
