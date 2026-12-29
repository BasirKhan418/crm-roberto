/**
 * Client report 27 Dec 2026, quotes and invoices, server side: no double send, sending status in the list, due date in
 * the e-mail, default notes of the company (quote, invoice, credit note), notes of a draft made from a quote.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import DocumentSend from "@/db/models/DocumentSend";
import Invoice from "@/db/models/Invoice";
import SendLock from "@/db/models/SendLock";
import { updateDocumentTexts } from "@/db/repository/company-settings";
import { withSendLock } from "@/db/repository/send-lock";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient, makeCompany, makeCompanyProfile, makeInvoice, makeQuote, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const session: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as getDocumentNotes } from "@/app/api/document-notes/route";
import { POST as creditNoteRoute } from "@/app/api/invoices/[id]/credit-note/route";
import { PATCH as patchInvoice } from "@/app/api/invoices/[id]/route";
import { POST as sendInvoiceRoute } from "@/app/api/invoices/[id]/send/route";
import { GET as listInvoices, POST as createInvoice } from "@/app/api/invoices/route";

const savedMode = process.env.PDF_RENDER_MODE;
const request = (url: string, method = "GET", body?: unknown) => new NextRequest(new URL(url, "http://localhost"), { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
const params = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });

let W: { companyId: mongoose.Types.ObjectId; adminId: mongoose.Types.ObjectId; client: Awaited<ReturnType<typeof makeClient>> };

beforeAll(async () => {
  await startMongo();
}, 120_000);
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  process.env.PDF_RENDER_MODE = "inline";
  const company = await makeCompany({ name: "Bâti SARL" });
  const companyId = company._id as mongoose.Types.ObjectId;
  const admin = await makeUser({ companyId, role: "administrator", locale: "fr" });
  await setCompanyOwner(companyId, admin._id);
  await makeCompanyProfile({ ownerUserId: admin._id, companyId, companyName: "Bâti SARL" });
  const client = await makeClient({ userId: admin._id, companyId, email: "client@eg.lu" });
  W = { companyId, adminId: admin._id as mongoose.Types.ObjectId, client };
  session.user = { id: String(admin._id), name: admin.name, email: admin.email, role: "administrator", companyId: String(companyId), locale: "fr" };
}, 60_000);
afterEach(() => {
  if (savedMode === undefined) delete process.env.PDF_RENDER_MODE;
  else process.env.PDF_RENDER_MODE = savedMode;
});

const invoice = (sequence: number) => makeInvoice({ userId: W.adminId, companyId: W.companyId, client: W.client, sequence });
const send = (id: unknown) => sendInvoiceRoute(request(`/api/invoices/${id}/send`, "POST", { to: ["client@eg.lu"], cc: ["chef@eg.lu"], locale: "fr", sendMode: "normal" }), params(id));
const setNotes = (documentTexts: Record<string, unknown>) => updateDocumentTexts({ companyId: W.companyId, userId: String(W.adminId), documentTexts: documentTexts as never });
const list = async (query: string) => (await (await listInvoices(request(`/api/invoices?page=1&limit=20${query}`))).json()) as { data: Array<{ _id: string; sendState?: { status: string; to: string | null; ccCount: number } }> };

describe("duplicate-send protection", () => {
  it("two sends at the same time: one e-mail, the other gets 409", async () => {
    const doc = await invoice(1);
    const answers = await Promise.all([send(doc._id), send(doc._id)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    const refused = await answers.find((answer) => answer.status === 409)!.json();
    expect(refused).toMatchObject({ success: false, code: "already_sending" });
    expect(getOutbox().filter((mail) => mail.to.includes("client@eg.lu"))).toHaveLength(1);
    // The lock is given back: sending again on purpose works.
    expect(await SendLock.countDocuments({})).toBe(0);
    expect((await send(doc._id)).status).toBe(200);
  }, 60_000);

  it("the lock is given back after an error, and an old one expires", async () => {
    await expect(withSendLock("invoice", "x", async () => Promise.reject(new Error("smtp")))).rejects.toThrow("smtp");
    expect(await withSendLock("invoice", "x", async () => "ok")).toEqual({ ran: true, result: "ok" });
    await SendLock.create({ _id: "invoice:y", owner: "dead", lockedUntil: new Date(Date.now() + 60_000) });
    expect(await withSendLock("invoice", "y", async () => "ok")).toEqual({ ran: false });
    expect(await withSendLock("invoice", "y", async () => "ok", new Date(Date.now() + 120_000))).toEqual({ ran: true, result: "ok" });
  });
});

describe("sending status in the list, due date in the e-mail", () => {
  it("shows and filters sent / not sent / failed", async () => {
    const [sent, notSent, failed] = [await invoice(1), await invoice(2), await invoice(3)];
    await Invoice.updateMany({ _id: { $in: [sent._id, notSent._id, failed._id] } }, { $set: { sentAt: null } });
    expect((await send(sent._id)).status).toBe(200);
    await DocumentSend.create({ companyId: W.companyId, docType: "invoice", docId: failed._id, recipients: [{ email: "client@eg.lu", role: "to", tokenHash: "hash-3" }], sentAt: new Date(), sentBy: W.adminId, status: "failed" } as never);

    const all = new Map((await list("")).data.map((row) => [row._id, row.sendState]));
    expect(all.get(String(sent._id))).toMatchObject({ status: "sent", to: "client@eg.lu", ccCount: 1 });
    expect(all.get(String(notSent._id))).toMatchObject({ status: "not_sent" });
    expect(all.get(String(failed._id))).toMatchObject({ status: "failed" });
    const ids = async (status: string) => (await list(`&sendStatus=${status}`)).data.map((row) => row._id).sort();
    expect(await ids("sent")).toEqual([String(sent._id)]);
    expect(await ids("failed")).toEqual([String(failed._id)]);
    expect(await ids("not_sent")).toContain(String(notSent._id));
    expect(await ids("not_sent")).not.toContain(String(sent._id));

    const mail = getOutbox().find((entry) => entry.to.includes("client@eg.lu"))!;
    const due = (await Invoice.findOne({ _id: sent._id }).lean<{ dueDate: Date }>())!.dueDate;
    expect(mail.text).toContain(`Date d’échéance: ${new Intl.DateTimeFormat("fr-FR").format(due)}`);
  }, 60_000);
});

describe("default notes", () => {
  it("are given to the forms per kind of document", async () => {
    await setNotes({ quoteNotes: { fr: "Devis gratuit", en: null }, invoiceNotes: { fr: "Paiement 30 jours", en: null } });
    const notes = async (kind: string) => (await (await getDocumentNotes(request(`/api/document-notes?kind=${kind}`))).json()).notes;
    expect([await notes("quote"), await notes("invoice"), await notes("creditNote")]).toEqual(["Devis gratuit", "Paiement 30 jours", null]);
    expect((await getDocumentNotes(request("/api/document-notes?kind=other"))).status).toBe(400);
  });

  it("fill an invoice made from a quote without notes; the notes of that draft stay editable, its subject does not", async () => {
    await setNotes({ invoiceNotes: { fr: "Paiement 30 jours", en: null } });
    const quote = await makeQuote({ userId: W.adminId, companyId: W.companyId, client: W.client, sequence: 1, status: "accepted" });
    const created = await createInvoice(request("/api/invoices", "POST", { quoteId: String(quote._id) }));
    expect(created.status).toBe(201);
    const id = (await created.json()).data._id as string;
    const read = () => Invoice.findOne({ _id: id }).lean<{ notes?: string | null; subject?: string | null; status: string }>();
    expect(await read()).toMatchObject({ status: "draft", notes: "Paiement 30 jours" });
    expect((await patchInvoice(request(`/api/invoices/${id}`, "PATCH", { notes: "Acompte déduit" }), params(id))).status).toBe(200);
    expect((await read())?.notes).toBe("Acompte déduit");
    expect((await patchInvoice(request(`/api/invoices/${id}`, "PATCH", { notes: "x", subject: "Autre" }), params(id))).status).toBe(403);
    await Invoice.updateOne({ _id: id }, { $set: { status: "unpaid" } });
    expect((await patchInvoice(request(`/api/invoices/${id}`, "PATCH", { notes: "trop tard" }), params(id))).status).toBe(409);
  }, 60_000);

  it("are kept on a credit note as edited in its window", async () => {
    const doc = await invoice(5);
    const response = await creditNoteRoute(request(`/api/invoices/${doc._id}/credit-note`, "POST", { amountExclTax: 1000, reason: "Remise", notes: "Avoir à valoir" }), params(doc._id));
    expect(response.status).toBe(201);
    const id = (await response.json()).item._id;
    expect(await Invoice.findOne({ _id: id }).lean()).toMatchObject({ invoiceKind: "credit_note", notes: "Avoir à valoir" });
  }, 60_000);
});
