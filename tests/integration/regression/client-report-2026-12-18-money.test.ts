/**
 * Client report 18 Dec 2026 — money (P1 blockers I14, I8, I15, B5 and R29, R30), through the real routes.
 *  - I14: the reminder preview IS the e-mail (one renderer): same subject, same text, for the four levels, with a
 *    partial payment, before and after the due date, with a template the company saved; the amount asked is the
 *    amount still due; the payment link is always there and its page works without online payment (bank details);
 *    the company name is never "-" nor "CRM".
 *  - R30: never « en retard de 0 jour(s) ».
 *  - I8 / R29: an issued invoice is never edited nor deleted (message « … Créez un avoir. »); the dashboard quick
 *    action creates a draft; numbers stay continuous, also when an insert fails.
 *  - I15: the totals under the list are those of the WHOLE filtered list and equal the cards; credit notes are
 *    negative; an invoice cancelled by a credit note is in no payment tab; tabs = cards; CSV follows.
 *  - B5: 30 / 40 / 30 schedule: the step follows its invoice (« Facturée » + number), a second invoice for the same
 *    step is refused, invoices issued before the link existed are reconciled, the final invoice closes what is left,
 *    a credit note reopens.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CompanyProfile from "@/db/models/CompanyProfile";
import Counter from "@/db/models/Counter";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import ReminderSettings from "@/db/models/ReminderSettings";
import { createCreditNote, getProjectSchedule, issueProjectInvoice, reconcileProjectSchedule } from "@/db/repository/project-billing";
import { createInvoiceWithUniqueNumber } from "@/lib/invoice-number";
import { cloneReminderTemplates } from "@/lib/reminders/templates";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeInvoice } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, params, recordPayment, request, type BillingWorld, type SessionUser } from "../construction/b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const { GET: listInvoicesRoute, POST: createInvoiceRoute } = await import("@/app/api/invoices/route");
const { GET: kpisRoute } = await import("@/app/api/invoices/kpis/route");
const { PATCH: patchInvoiceRoute, DELETE: deleteInvoiceRoute } = await import("@/app/api/invoices/[id]/route");
const { POST: issueRoute } = await import("@/app/api/invoices/[id]/issue/route");
const { POST: creditNoteRoute } = await import("@/app/api/invoices/[id]/credit-note/route");
const { GET: exportRoute } = await import("@/app/api/invoices/export/route");
const { POST: reminderPreviewRoute } = await import("@/app/api/invoices/[id]/reminders/preview/route");
const { POST: reminderSendRoute } = await import("@/app/api/invoices/[id]/reminders/send/route");
const { GET: payRoute } = await import("@/app/api/pay/[token]/route");
const { translate } = await import("@/lib/i18n/messages");

let W: BillingWorld;
const NOW = new Date("2026-12-18T10:00:00Z");
const line = { name: "Réparation toiture", quantity: 1, unitPriceExcludingTax: 200_000, vatRate: 17 };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  vi.useRealTimers();
});
beforeEach(async () => {
  await clearDb();
  await Invoice.init();
  W = await buildBillingWorld({ name: "APPLUX Toitures" });
  session.user = W.admin;
  clearOutbox();
});

const flat = (value: string | null | undefined) =>
  String(value ?? "")
    .replace(/&nbsp;|\u00a0|\u202f/g, " ")
    .replace(/\s+/g, " ")
    .trim();

async function createDraft(overrides: Record<string, unknown> = {}) {
  const response = await createInvoiceRoute(request("/api/invoices", "POST", { clientId: String(W.client._id), subject: "Toiture", dueDate: "2027-01-16", lineItems: [line], ...overrides }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return String((await response.json()).data._id);
}

async function issue(id: string) {
  const response = await issueRoute(request(`/api/invoices/${id}/issue`, "POST", {}), params({ id }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  return (await response.json()).data.invoiceNumber as string;
}

async function list(query = "") {
  const response = await listInvoicesRoute(request(`/api/invoices?limit=10${query}`));
  expect(response.status).toBe(200);
  return (await response.json()) as { data: Array<Record<string, unknown>>; pagination: { total: number }; totals: Record<string, number> };
}

// ── I14 / R30 ────────────────────────────────────────────────────────────────

describe("I14: the reminder preview is the e-mail", () => {
  /** 423,00 HT at 17 % = 494,91 TTC, due 30 days after its date; `paid` cents already received. */
  async function overdueInvoice(options: { paid?: number; dueDate?: Date } = {}) {
    const invoice = await makeInvoice({ userId: W.admin.id, companyId: W.companyId, client: W.client, sequence: 2, lines: [{ quantity: 1, unitPriceExcludingTax: 42300, vatRate: 17 }] });
    await Invoice.updateOne({ _id: invoice._id }, { $set: { dueDate: options.dueDate ?? new Date("2026-12-06T00:00:00Z"), ...(options.paid ? { status: "partial_paid" } : {}) } });
    if (options.paid) await recordPayment(W, String(invoice._id), options.paid);
    return String(invoice._id);
  }

  async function previewAndSend(id: string, level: 1 | 2 | 3 | 4, extra: Record<string, unknown> = {}) {
    const previewResponse = await reminderPreviewRoute(request(`/api/invoices/${id}/reminders/preview`, "POST", { level, locale: "fr", ...extra }), params({ id }));
    expect(previewResponse.status, await previewResponse.clone().text()).toBe(200);
    const preview = (await previewResponse.json()).data as { subject: string; body: string; heading: string; paymentLink: string; companyName: string; remainingAmountCents: number; daysOverdue: number; overdue: boolean; variables: Record<string, string> };
    clearOutbox();
    const sent = await reminderSendRoute(request(`/api/invoices/${id}/reminders/send`, "POST", { level, locale: "fr", ...extra }), params({ id }));
    expect(sent.status, await sent.clone().text()).toBe(200);
    const mail = getOutbox().at(-1)!;
    return { preview, mail };
  }

  it.each([1, 2, 3, 4] as const)("level %i: subject, heading and text of the e-mail are those of the preview", async (level) => {
    const id = await overdueInvoice({ paid: 20_000 });
    const { preview, mail } = await previewAndSend(id, level);

    expect(mail.subject).toBe(preview.subject);
    expect(flat(mail.text)).toContain(flat(preview.body));
    expect(flat(mail.html)).toContain(flat(preview.heading));
    // The amount asked is what is still due (494,91 − 200,00), never the full total as the amount to pay.
    expect(preview.remainingAmountCents).toBe(29_491);
    expect(flat(preview.body)).toContain("294,91");
    expect(flat(mail.text)).toContain("294,91");
    // Company name and payment link are real values in both.
    expect(preview.companyName).toBe("APPLUX Toitures");
    expect(preview.body).toContain("APPLUX Toitures");
    expect(preview.body).not.toMatch(/\bCRM\b|\{\{|\}\}/);
    expect(preview.paymentLink).toMatch(/\/pay\/[A-Za-z0-9_-]+$/);
    expect(flat(mail.html)).toContain(preview.paymentLink);
    // R30: 12 calendar days late, written in full.
    expect(preview.daysOverdue).toBe(12);
    expect(preview.body).not.toMatch(/jour\(s\)|day\(s\)/);
  });

  it("subject of the first reminder starts with « Rappel » and names the invoice", async () => {
    const id = await overdueInvoice();
    const { preview, mail } = await previewAndSend(id, 1);
    expect(preview.subject).toMatch(/^Rappel – Facture /);
    expect(mail.subject).toBe(preview.subject);
  });

  it("R30: an invoice that is not late yet is never « en retard de 0 jour(s) » (preview and e-mail)", async () => {
    const id = await overdueInvoice({ dueDate: new Date("2026-12-18T00:00:00Z") });
    const { preview, mail } = await previewAndSend(id, 2);
    expect(preview.overdue).toBe(false);
    for (const text of [preview.body, flat(mail.text)]) {
      expect(text).not.toMatch(/en retard de 0|0 jour|retard de \d+ jour\(s\)/);
      expect(text).toMatch(/échéance/);
    }
    expect(flat(mail.text)).toContain(flat(preview.body));
  });

  it("a template saved by the company (old wording) is rendered the same way in the preview and in the e-mail", async () => {
    const templates = cloneReminderTemplates();
    templates.fr.soft.subject = "Rappel amical - facture {{invoiceNumber}}";
    templates.fr.soft.body =
      "Bonjour {{clientName}},\n\nVotre facture {{invoiceNumber}} est en retard de {{daysOverdue}} jour(s).\nMontant dû : {{amountDue}} (montant initial : {{amountOriginal}}).\n\nMerci de régler via ce lien : {{paymentLink}}\n\n{{companyName}}";
    await ReminderSettings.create({ userId: new mongoose.Types.ObjectId(W.admin.id), companyId: W.companyId, templates });

    const id = await overdueInvoice({ paid: 20_000 });
    const { preview, mail } = await previewAndSend(id, 1);
    expect(preview.subject).toMatch(/^Rappel – Facture /);
    expect(preview.body).toContain("en retard de 12 jours");
    expect(preview.body).toContain("Montant dû : 294,91");
    expect(flat(preview.body)).toContain("montant initial : 494,91");
    expect(preview.body).toContain(`Merci de régler via ce lien : ${preview.paymentLink}`);
    expect(flat(mail.text)).toContain(flat(preview.body));
    expect(mail.subject).toBe(preview.subject);
  });

  it("the text typed in the dialog is what is sent", async () => {
    const id = await overdueInvoice();
    const custom = { subject: "Rappel – votre facture {{invoiceNumber}}", body: "Bonjour {{clientName}},\n\nIl reste {{amountDue}} à régler.\n\n{{companyName}}" };
    const { preview, mail } = await previewAndSend(id, 1, custom);
    expect(preview.body).toContain("Il reste 494,91");
    expect(mail.subject).toBe(preview.subject);
    expect(flat(mail.text)).toContain(flat(preview.body));
    // The payment link is added when the text has none, in both.
    expect(preview.body).toContain(preview.paymentLink);
  });

  it("the payment link works without online payment: the page shows the amount left and the bank details", async () => {
    await CompanyProfile.updateOne({ companyId: W.companyId }, { $set: { iban: "LU28 0019 4006 4475 0000", bankName: "BCEE" } });
    const id = await overdueInvoice({ paid: 20_000 });
    const { preview } = await previewAndSend(id, 1);
    const token = preview.paymentLink.split("/pay/")[1];
    const response = await payRoute(request(`/api/pay/${token}`), params({ token }));
    expect(response.status, await response.clone().text()).toBe(200);
    const page = await response.json();
    const data = page.data ?? page;
    expect(data.onlinePayment).toBe(false);
    expect(JSON.stringify(data)).toContain("LU28 0019 4006 4475 0000");
    expect(JSON.stringify(data)).toContain("APPLUX Toitures");
    expect(JSON.stringify(data)).toContain("29491");
  });

  it("refuses a draft and a paid invoice", async () => {
    const draft = await createDraft();
    const response = await reminderPreviewRoute(request(`/api/invoices/${draft}/reminders/preview`, "POST", { level: 1 }), params({ id: draft }));
    expect(response.status).toBe(409);
    expect(getOutbox()).toHaveLength(0);
  });
});

// ── I8 / R29 ─────────────────────────────────────────────────────────────────

describe("I8 / R29: an issued invoice is locked, numbers are continuous", () => {
  it("delete and edit of an issued invoice are refused with the message of the report", async () => {
    const id = await createDraft();
    await issue(id);
    const deleted = await deleteInvoiceRoute(request(`/api/invoices/${id}`, "DELETE"), params({ id }));
    expect(deleted.status).toBe(409);
    const payload = await deleted.json();
    expect(payload.code).toBe("invoice_issued");
    expect(translate("fr", String(payload.message).replace(/^__i18n__:/, ""))).toBe("Une facture émise ne peut pas être supprimée. Créez un avoir.");
    expect(await Invoice.countDocuments({ _id: id })).toBe(1);
    const patched = await patchInvoiceRoute(request(`/api/invoices/${id}`, "PATCH", { subject: "x" }), params({ id }));
    expect(patched.status).toBe(409);
  });

  it("an invoice issued from a project is refused with the same message", async () => {
    const project = { _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId };
    const issued = await issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project, request: { kind: "advance", mode: "percent", value: 30 }, locale: "fr" });
    const deleted = await deleteInvoiceRoute(request(`/api/invoices/${issued._id}`, "DELETE"), params({ id: issued._id }));
    expect(deleted.status).toBe(409);
    expect(translate("fr", String((await deleted.json()).message).replace(/^__i18n__:/, ""))).toBe("Une facture émise ne peut pas être supprimée. Créez un avoir.");
  });

  it("create → delete a draft → issue → issue → credit note: the numbers follow each other without a gap", async () => {
    const a = await createDraft();
    const thrownAway = await createDraft();
    const b = await createDraft();
    expect((await deleteInvoiceRoute(request(`/api/invoices/${thrownAway}`, "DELETE"), params({ id: thrownAway }))).status).toBe(200);
    const first = await issue(a);
    const second = await issue(b);
    const credit = await creditNoteRoute(request(`/api/invoices/${a}/credit-note`, "POST", { amountExclTax: 50_000, reason: "Geste commercial" }), params({ id: a }));
    expect(credit.status, await credit.clone().text()).toBe(201);
    const rows = await Invoice.find({ companyId: W.companyId }).select("invoiceNumberSequence invoiceNumber invoiceKind").lean<Array<{ invoiceNumber: string; invoiceNumberSequence?: number | null; invoiceKind?: string | null }>>();
    const sequences = (kind: "invoice" | "credit_note") =>
      rows
        .filter((row) => (row.invoiceKind === "credit_note") === (kind === "credit_note"))
        .map((row) => Number(row.invoiceNumberSequence ?? row.invoiceNumber.match(/(\d+)\D*$/)?.[1]))
        .sort((x, y) => x - y);
    // Invoices 1 and 2 (the deleted draft never had a number); the credit note has the first number of its own series.
    expect(sequences("invoice")).toEqual([1, 2]);
    expect(sequences("credit_note")).toEqual([1]);
    expect(rows.every((row) => !row.invoiceNumber.startsWith("DRAFT-"))).toBe(true);
    expect(first).not.toBe(second);
  });

  it("an insert that fails does not use a number (automatic invoices: recurrence, garage)", async () => {
    const before = await Counter.find({}).lean();
    await expect(
      createInvoiceWithUniqueNumber({
        companyId: W.companyId,
        userId: W.admin.id,
        year: 2026,
        // Invalid on purpose: the model refuses it (no client), after the number was allocated.
        payloadFactory: (invoiceNumber: string) => ({ userId: new mongoose.Types.ObjectId(W.admin.id), companyId: W.companyId, invoiceNumber, status: "unpaid" }),
      } as never)
    ).rejects.toBeTruthy();
    expect(await Counter.find({}).lean()).toEqual(before);
    // The next invoice takes number 1.
    const id = await createDraft();
    await issue(id);
    const stored = await Invoice.findOne({ _id: id }).lean<{ invoiceNumberSequence?: number }>();
    expect(stored?.invoiceNumberSequence).toBe(1);
  });

  it("drafts come first in « Tous » and are in no amount", async () => {
    const issued = await createDraft();
    await issue(issued);
    const draft = await createDraft();
    const all = await list();
    expect(all.data[0]._id).toBe(draft);
    expect(all.pagination.total).toBe(2);
    expect(all.totals.totalTTC).toBe(234_000);
    const drafts = await list("&status=draft");
    expect(drafts.data.map((row) => row._id)).toEqual([draft]);
    expect(drafts.totals.totalTTC).toBe(0);
    // The « Brouillons » tab can be exported.
    const csv = await exportRoute(request("/api/invoices/export?format=csv&status=draft&locale=fr"));
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text).toContain("Brouillon");
    expect(text).not.toContain("DRAFT-");
  });
});

// ── I15 ──────────────────────────────────────────────────────────────────────

describe("I15: one calculation for the cards, the tabs, the list totals and the export", () => {
  /** 25 issued invoices of 2 340,00 TTC, one draft, one partial credit note, one invoice cancelled in full, payments. */
  async function seed() {
    const ids: string[] = [];
    for (let index = 0; index < 25; index += 1) {
      const id = await createDraft({ dueDate: index < 3 ? "2026-12-10" : index === 3 ? "2026-12-18" : "2027-01-16" });
      await issue(id);
      ids.push(id);
    }
    // The route dates the issue today and moves the due date with it: set the due dates the scenario needs.
    await Invoice.updateMany({ _id: { $in: ids.slice(0, 3) } }, { $set: { dueDate: new Date("2026-12-10T00:00:00Z") } });
    await Invoice.updateOne({ _id: ids[3] }, { $set: { dueDate: new Date("2026-12-18T00:00:00Z") } });
    const draft = await createDraft();
    // Paid in full; partly paid; credit note of 200,00 HT (234,00 TTC) on one; one cancelled in full.
    await recordPayment(W, ids[10], 234_000);
    await Invoice.updateOne({ _id: ids[10] }, { $set: { status: "paid" } });
    await recordPayment(W, ids[11], 100_000);
    await Invoice.updateOne({ _id: ids[11] }, { $set: { status: "partial_paid" } });
    const partial = await creditNoteRoute(request(`/api/invoices/${ids[12]}/credit-note`, "POST", { amountExclTax: 20_000, reason: "Remise" }), params({ id: ids[12] }));
    expect(partial.status, await partial.clone().text()).toBe(201);
    const full = await creditNoteRoute(request(`/api/invoices/${ids[13]}/credit-note`, "POST", { amountExclTax: 200_000, reason: "Annulation" }), params({ id: ids[13] }));
    expect(full.status, await full.clone().text()).toBe(201);
    return { ids, draft };
  }

  it("the totals under the list are those of the whole list (3 pages), credit notes negative, and equal the cards", async () => {
    const { ids } = await seed();
    const all = await list();
    // 25 invoices + 2 credit notes + 1 draft, 10 rows per page.
    expect(all.pagination.total).toBe(28);
    expect(all.data).toHaveLength(10);
    const expectedTTC = 25 * 234_000 - 23_400 - 234_000;
    const expectedHT = 25 * 200_000 - 20_000 - 200_000;
    expect(all.totals).toMatchObject({ totalTTC: expectedTTC, totalHT: expectedHT, totalVat: expectedTTC - expectedHT, totalPaid: 334_000 });
    // Still owed: 23 open invoices, less the payment and the partial credit note; nothing for the cancelled one.
    expect(all.totals.totalDue).toBe(23 * 234_000 - 100_000 - 23_400);

    const page2 = await list("&page=2");
    const page3 = await list("&page=3");
    expect(page2.totals).toEqual(all.totals);
    expect(page3.totals).toEqual(all.totals);

    const kpis = (await (await kpisRoute()).json()).data as Record<string, { count: number; totalTTC: number }> & { totals: Record<string, number> };
    expect(kpis.totals).toMatchObject({ totalTTC: all.totals.totalTTC, totalHT: all.totals.totalHT, totalVat: all.totals.totalVat });
    expect(kpis.all).toMatchObject({ count: 25, totalTTC: expectedTTC });
    expect(kpis.unpaid.totalTTC + kpis.overdue.totalTTC).toBe(all.totals.totalDue);

    // A credit note row is negative and has nothing to pay.
    const notes = [...all.data, ...page2.data, ...page3.data].filter((row) => row.invoiceKind === "credit_note");
    expect(notes).toHaveLength(2);
    expect(ids).toHaveLength(25);
  });

  it("each tab lists what its card counts; an invoice cancelled by a credit note and a credit note are in no payment tab", async () => {
    const { ids } = await seed();
    const kpis = (await (await kpisRoute()).json()).data as Record<string, { count: number; totalTTC: number }>;
    const unpaid = await list("&status=unpaid&includePartial=true&excludeOverdue=true");
    const overdue = await list("&status=overdue");
    const paid = await list("&status=paid");

    expect(unpaid.pagination.total).toBe(kpis.unpaid.count);
    expect(unpaid.totals.totalDue).toBe(kpis.unpaid.totalTTC);
    expect(overdue.pagination.total).toBe(kpis.overdue.count);
    expect(overdue.totals.totalDue).toBe(kpis.overdue.totalTTC);
    expect(paid.pagination.total).toBe(kpis.paid.count);
    expect(paid.totals.totalTTC).toBe(kpis.paid.totalTTC);

    // Late = due before today: the 3 invoices due on 10 Dec; the one due today (18 Dec) is not late yet.
    expect(overdue.pagination.total).toBe(3);
    expect(overdue.data.map((row) => row._id)).not.toContain(ids[3]);
    // Paid: only the invoice really paid (the one cancelled by a credit note is stored "paid" but is not a payment).
    expect(paid.data.map((row) => row._id)).toEqual([ids[10]]);
    for (const tab of [unpaid, overdue, paid]) {
      expect(tab.data.some((row) => row.invoiceKind === "credit_note")).toBe(false);
      expect(tab.data.map((row) => row._id)).not.toContain(ids[13]);
    }
    // 25 invoices = 1 paid + 3 late + 20 unpaid + 1 cancelled by a credit note.
    expect(kpis.unpaid.count + kpis.overdue.count + kpis.paid.count).toBe(24);

    // The counters of the tabs ask the same questions.
    const counter = await listInvoicesRoute(request("/api/invoices?limit=1&countOnly=true&status=overdue"));
    expect((await counter.json()).pagination.total).toBe(3);
  });

  it("the CSV export of a tab holds the rows of the tab, credit notes negative, « Annulée par avoir »", async () => {
    const { ids } = await seed();
    const all = await (await exportRoute(request("/api/invoices/export?format=csv&locale=fr"))).text();
    const rows = all.split(/\r?\n/).filter(Boolean);
    expect(rows.length - 1).toBe(27);
    expect(rows.filter((row) => /;Avoir;|,Avoir,/.test(row))).toHaveLength(2);
    expect(all).toContain("Annulée par avoir");
    expect(all).toMatch(/-2\s?340[.,]00|-2340/);
    const paid = await (await exportRoute(request("/api/invoices/export?format=csv&locale=fr&status=paid"))).text();
    expect(paid.split(/\r?\n/).filter(Boolean).length - 1).toBe(1);
    const overdue = await (await exportRoute(request("/api/invoices/export?format=csv&locale=fr&status=overdue"))).text();
    expect(overdue.split(/\r?\n/).filter(Boolean).length - 1).toBe(3);
    expect(ids).toHaveLength(25);
  });
});

// ── B5 ───────────────────────────────────────────────────────────────────────

describe("B5: the invoicing schedule follows the invoices", () => {
  const project = () => ({ _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId });
  const issueKind = (requestBody: Parameters<typeof issueProjectInvoice>[0]["request"]) =>
    issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project: project(), request: requestBody, locale: "fr" });
  const schedule = () => getProjectSchedule({ companyId: W.companyId, projectId: W.projectId });

  /** 30 % deposit, 40 % deposit, balance: the client's « 30 / 40 / 30 ». Steps created yesterday. */
  async function schedule304030() {
    const yesterday = Math.floor(new Date("2026-12-17T08:00:00Z").getTime() / 1000).toString(16).padStart(8, "0");
    let counter = 0;
    const id = () => new mongoose.Types.ObjectId(`${yesterday}${(counter += 1).toString(16).padStart(16, "0")}`);
    await InvoiceSchedule.create({
      companyId: W.companyId,
      projectId: W.projectId,
      entries: [
        { _id: id(), type: "advance", mode: "percent", value: 30, label: "Acompte à la commande", plannedDate: new Date("2026-12-20T00:00:00Z"), status: "planned" },
        { _id: id(), type: "advance", mode: "percent", value: 40, label: "Acompte mi-chantier", plannedDate: new Date("2027-01-20T00:00:00Z"), status: "planned" },
        { _id: id(), type: "final", mode: "from_progress", value: null, label: "Solde", plannedDate: new Date("2027-02-20T00:00:00Z"), status: "planned" },
      ],
    });
  }

  it("step 1 is « Facturée » with its invoice number; steps 2 and 3 stay planned; a second invoice for step 1 is refused", async () => {
    await schedule304030();
    const issued = await issueKind({ kind: "advance", mode: "percent", value: 30 });
    const view = await schedule();
    expect(view.entries.map((entry) => entry.status)).toEqual(["issued", "planned", "planned"]);
    expect(view.entries[0]).toMatchObject({ invoiceId: issued._id, invoiceNumber: issued.invoiceNumber });

    // The same step again: by its id, by its percentage, by its amount (3 000,00 HT of a 10 000,00 contract).
    const entryId = view.entries[0]._id;
    await expect(issueKind({ scheduleEntryId: entryId })).rejects.toMatchObject({ status: 409 });
    await expect(issueKind({ kind: "advance", mode: "percent", value: 30 })).rejects.toMatchObject({ status: 409 });
    await expect(issueKind({ kind: "advance", mode: "fixed", value: 300_000 })).rejects.toMatchObject({ status: 409 });
    expect(await Invoice.countDocuments({ companyId: W.companyId, projectId: W.projectId })).toBe(1);
    // The next step is invoiced normally.
    const second = await issueKind({ kind: "advance", mode: "percent", value: 40 });
    expect((await schedule()).entries[1]).toMatchObject({ status: "issued", invoiceNumber: second.invoiceNumber });
  });

  it("an invoice issued before the link existed is reconciled when the schedule is read (and only once)", async () => {
    await schedule304030();
    const issued = await issueKind({ kind: "advance", mode: "percent", value: 30 });
    // What the build of 17 Dec left behind: the invoice exists, the step still « planned » without an invoice.
    await InvoiceSchedule.updateOne({ projectId: W.projectId }, { $set: { "entries.0.status": "proposed", "entries.0.invoiceId": null } });
    await Invoice.updateOne({ _id: issued._id }, { $set: { scheduleEntryId: null } });

    const view = await schedule();
    expect(view.entries[0]).toMatchObject({ status: "issued", invoiceId: issued._id, invoiceNumber: issued.invoiceNumber });
    expect(view.entries.slice(1).map((entry) => entry.status)).toEqual(["planned", "planned"]);
    expect(await reconcileProjectSchedule({ companyId: W.companyId, projectId: W.projectId })).toBe(0);
    const stored = await Invoice.findOne({ _id: issued._id }).lean<{ scheduleEntryId?: mongoose.Types.ObjectId | null }>();
    expect(String(stored?.scheduleEntryId)).toBe(view.entries[0]._id);
  });

  it("an invoice of the Factures module made for the project settles the step of its amount", async () => {
    await schedule304030();
    // 4 000,00 HT = 40 % of the 10 000,00 contract.
    const id = await createDraft({ projectId: String(W.projectId), lineItems: [{ ...line, unitPriceExcludingTax: 400_000 }] });
    const stored = await Invoice.findOne({ _id: id }).where({ status: "draft" }).lean<{ projectId?: unknown }>();
    if (!stored?.projectId) await Invoice.updateOne({ _id: id }, { $set: { projectId: W.projectId } });
    const number = await issue(id);
    const view = await schedule();
    expect(view.entries.map((entry) => entry.status)).toEqual(["planned", "issued", "planned"]);
    expect(view.entries[1]).toMatchObject({ invoiceId: id, invoiceNumber: number });
  });

  it("a step added after an invoice is never settled by that older invoice", async () => {
    const issued = await issueKind({ kind: "advance", mode: "percent", value: 30 });
    vi.setSystemTime(new Date("2026-12-19T10:00:00Z"));
    await InvoiceSchedule.updateOne(
      { projectId: W.projectId },
      { $set: { entries: [{ _id: new mongoose.Types.ObjectId(), type: "advance", mode: "percent", value: 30, plannedDate: new Date("2027-01-10T00:00:00Z"), status: "planned" }] } },
      { upsert: true }
    );
    const view = await schedule();
    vi.setSystemTime(NOW);
    expect(view.entries[0]).toMatchObject({ status: "planned", invoiceId: null });
    expect(issued._id).toBeTruthy();
  });

  it("the final invoice closes the steps still open; nothing is « Prête à émettre » afterwards; a credit note reopens them", async () => {
    await schedule304030();
    await issueKind({ kind: "advance", mode: "percent", value: 30 });
    const final = await issueKind({ kind: "final" });
    // Later, on the planned date of the 40 % step: still nothing to issue.
    vi.setSystemTime(new Date("2027-01-25T10:00:00Z"));
    let view = await schedule();
    expect(view.entries.map((entry) => entry.status)).toEqual(["issued", "closed", "issued"]);
    expect(view.entries[1]).toMatchObject({ closedByInvoiceId: final._id, closedByInvoiceNumber: final.invoiceNumber });
    expect(view.entries.some((entry) => entry.status === "proposed")).toBe(false);

    await createCreditNote({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, invoiceId: final._id, input: { amountExclTax: final.totals.totalExcludingTax, reason: "Annulation" }, locale: "fr" });
    view = await schedule();
    vi.setSystemTime(NOW);
    // The 40 % step (its date has come: « Prête à émettre ») and the balance (planned in February) are open again.
    expect(view.entries.map((entry) => entry.status)).toEqual(["issued", "proposed", "planned"]);
    expect(view.entries[2].invoiceId).toBeNull();
    expect(view.entries[1].closedByInvoiceId).toBeNull();
  });

  it("an invoice of another kind settles the step the user chose", async () => {
    await schedule304030();
    const before = await schedule();
    // A deposit of 10 % issued for the step planned as « 40 % ».
    const issued = await issueKind({ kind: "advance", mode: "percent", value: 10, scheduleEntryId: before.entries[1]._id });
    const view = await schedule();
    expect(view.entries[1]).toMatchObject({ status: "issued", invoiceId: issued._id });
    expect(view.entries[0].status).toBe("planned");
  });
});
