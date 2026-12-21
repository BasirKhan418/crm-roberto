/**
 * Client spec 21 Dec 2026 §4 (invoicing) through the repositories and the real routes:
 *  - retention released « à la réception + X mois »: no date before the PV, PV date + months after it;
 *  - bank guarantee instead of the retention: nothing withheld on the situation;
 *  - « Rappel automatique à cette date »: one reminder on the release day, never twice;
 *  - « Demander la libération »: an e-mail to À + Cc, kept in the send history;
 *  - situation PDF: « Avancement global » and « Cumul des retenues »; sent « comme décompte » → « DÉCOMPTE N° 1 »;
 *  - VAT summary « Classer dans Documents › TVA » → a company document in TVA › Déclarations {year};
 *  - the general contractor's template: zones → filled copy filed with the site documents (template untouched).
 */
import mongoose from "mongoose";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import DocumentModel from "@/db/models/Document";
import DocumentCategoryModel from "@/db/models/DocumentCategory";
import DocumentSend from "@/db/models/DocumentSend";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Notification from "@/db/models/Notification";
import WorkItem from "@/db/models/WorkItem";
import { getProjectSchedule, issueProjectInvoice } from "@/db/repository/project-billing";
import { runRetentionReminderPass } from "@/lib/construction/retention-reminder-pass";
import { renderInvoicePdf } from "@/lib/pdf/render-invoice";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeCompletionReport, makeDocument } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { extractPdfText } from "@/tests/setup/pdf-text";

import { buildBillingWorld, params, request, type BillingWorld, type SessionUser } from "../construction/b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as requestReleaseRoute } from "@/app/api/projects/[id]/billing/retention/request-release/route";
import { POST as fileVatRoute } from "@/app/api/exports/vat-summary/file/route";
import { GET as templateGet, PUT as templatePut } from "@/app/api/invoices/[id]/statement-template/route";
import { POST as templateFill } from "@/app/api/invoices/[id]/statement-template/fill/route";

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
  clearOutbox();
  W = await buildBillingWorld();
  session.user = W.admin;
});

const project = () => ({ _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId });

async function issueProgress(schedule: Record<string, unknown>) {
  await InvoiceSchedule.create({ companyId: W.companyId, projectId: W.projectId, entries: [], ...schedule });
  await WorkItem.updateOne({ _id: W.wi1, companyId: W.companyId }, { $set: { completedQuantity: 40 } });
  return issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project: project(), request: { kind: "progress" }, locale: "fr" });
}

describe("FA1 — retention from the PV de réception, bank guarantee, reminder, release request", () => {
  it("no release date before the PV; PV date + months once it is signed", async () => {
    await InvoiceSchedule.create({ companyId: W.companyId, projectId: W.projectId, entries: [], retentionPercent: 5, retentionMonths: 12 });
    const before = await getProjectSchedule({ companyId: W.companyId, tenant: W.tenant, projectId: W.projectId });
    expect(before.retentionRelease).toEqual({ releaseDay: null, basis: "awaitingReception" });

    await makeCompletionReport({ companyId: W.companyId, projectId: W.projectId, clientId: W.client._id, createdBy: W.admin.id, status: "signed", completionDate: new Date("2027-01-15T00:00:00.000Z") });
    const after = await getProjectSchedule({ companyId: W.companyId, tenant: W.tenant, projectId: W.projectId });
    expect(after.receptionDate).toBe("2027-01-15");
    expect(after.retentionRelease).toEqual({ releaseDay: "2028-01-15", basis: "reception" });
  });

  it("a bank guarantee replaces the retention: the situation withholds nothing", async () => {
    const progress = await issueProgress({ retentionPercent: 5, retentionMode: "bank_guarantee", bankGuarantee: { number: "BG-77", bank: "BCEE", amount: 2_000_000, expiryDate: new Date("2028-06-30T00:00:00.000Z") } });
    const stored = await Invoice.findOne({ _id: progress._id }).lean<{ retention?: { amount?: number } | null }>();
    expect(stored?.retention?.amount ?? 0).toBe(0);
  });

  it("reminds the managers once on the release day, and the client e-mail goes to À + Cc", async () => {
    await issueProgress({ retentionPercent: 5, retentionMonths: 0 });
    await makeCompletionReport({ companyId: W.companyId, projectId: W.projectId, clientId: W.client._id, createdBy: W.admin.id, status: "signed", completionDate: new Date("2026-12-01T00:00:00.000Z") });

    const first = await runRetentionReminderPass(new Date("2026-12-04T10:00:00Z"));
    expect(first.notified).toBe(1);
    expect(await Notification.countDocuments({ companyId: W.companyId, type: "retention_release_due" })).toBeGreaterThan(0);
    const again = await runRetentionReminderPass(new Date("2026-12-05T10:00:00Z"));
    expect(again.notified).toBe(0);

    const response = await requestReleaseRoute(
      request(`http://localhost/api/projects/${W.projectId}/billing/retention/request-release`, "POST", {
        to: "moa@client.test",
        cc: ["archi@client.test", "eg@client.test"],
        subject: "Libération de la retenue de garantie – Résidence Test",
        message: "Bonjour,\nmerci de libérer la retenue.",
      }) as never,
      params({ id: String(W.projectId) }) as never
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const recipients = getOutbox().flatMap((message) => [...message.to, ...message.cc]);
    expect(recipients).toEqual(expect.arrayContaining(["moa@client.test", "archi@client.test", "eg@client.test"]));
    expect(await DocumentSend.countDocuments({ companyId: W.companyId, docType: "retention_release", docId: W.projectId })).toBe(1);
  });
});

describe("FA2 — situation PDF and décompte", () => {
  it("prints the overall progress and the cumulative retentions; « Décompte n° 1 » when sent as a statement", async () => {
    const progress = await issueProgress({ retentionPercent: 5 });
    const rendered = await renderInvoicePdf({ tenant: W.tenant as never, companyId: String(W.companyId), invoiceId: String(progress._id), locale: "fr", appUrl: "http://localhost", asStatement: true });
    expect(rendered).not.toBeNull();
    // The title is drawn letter-spaced: compare without spaces.
    const text = (await extractPdfText(rendered!.buffer)).join(" ").replace(/\s+/g, "");
    expect(text).toContain("DÉCOMPTEN°1");
    expect(text).toContain("Avancementglobaldestravaux");
    expect(text).toContain("40%");
    expect(text).toContain("Cumuldesretenuesdegarantie");
    const plain = await renderInvoicePdf({ tenant: W.tenant as never, companyId: String(W.companyId), invoiceId: String(progress._id), locale: "fr", appUrl: "http://localhost" });
    expect((await extractPdfText(plain!.buffer)).join(" ").replace(/\s+/g, "")).toContain("SITUATIONDETRAVAUXN°1");
  });

  it("fills the general contractor's template on a copy filed with the site documents", async () => {
    const progress = await issueProgress({ retentionPercent: 5 });
    const pdf = await PDFDocument.create();
    pdf.addPage([595, 842]);
    const bytes = Buffer.from(await pdf.save());
    const storageKey = `companies/${String(W.companyId)}/documents/2026/12/${new mongoose.Types.ObjectId()}-modele-eg.pdf`;
    await getStorageDriver().putObject({ key: storageKey, body: bytes, contentType: "application/pdf" });
    const template = await makeDocument({ companyId: W.companyId, createdBy: W.admin.id, projectId: W.projectId, name: "Modèle EG", versions: [{ storageKey, fileName: "modele-eg.pdf", mimeType: "application/pdf", size: bytes.length }] } as never);

    const ctx = params({ id: String(progress._id) }) as never;
    const put = (body: unknown) => templatePut(request("http://localhost/x", "PUT", body) as never, ctx);
    expect((await put({ sourceDocumentId: String(template._id) })).status).toBe(200);
    const saved = await put({ zones: [{ zoneId: "z1", kind: "free_text", page: 1, bbox: [400, 300, 120, 14], fontSize: null, text: "4 212,00 €" }] });
    expect(saved.status).toBe(200);

    const filled = await templateFill(request("http://localhost/x", "POST", {}) as never, ctx);
    const body = (await filled.json()) as { item: { filled: { documentId: string; name: string } | null; values: Array<{ key: string }> } };
    expect(filled.status, JSON.stringify(body)).toBe(200);
    expect(body.item.filled?.name).toContain("Décompte n° 1");
    expect(body.item.values.map((value) => value.key)).toEqual(expect.arrayContaining(["number", "excl", "netToPay", "overallPercent"]));
    const copy = await DocumentModel.findOne({ _id: body.item.filled!.documentId, companyId: W.companyId }).lean<{ projectId: mongoose.Types.ObjectId }>();
    expect(String(copy?.projectId)).toBe(String(W.projectId));
    // The template itself never changes (still one version).
    const source = await DocumentModel.findOne({ _id: template._id }).lean<{ versions: unknown[] }>();
    expect(source?.versions).toHaveLength(1);

    const view = await templateGet(request("http://localhost/x") as never, ctx);
    expect(view.status).toBe(200);
  });
});

describe("FA3 — VAT summary filed in Documents › TVA", () => {
  it("creates TVA › Déclarations 2026 and files the quarter's PDF in it", async () => {
    await issueProgress({ retentionPercent: 0 });
    const response = await fileVatRoute(request("http://localhost/api/exports/vat-summary/file?period=quarter&year=2026&quarter=4&locale=fr", "POST") as never);
    const body = (await response.json()) as { item?: { documentId: string; name: string; categoryLabel: string } };
    expect(response.status, JSON.stringify(body)).toBe(201);
    expect(body.item?.name).toBe("Récapitulatif TVA – 4e trimestre 2026");
    expect(body.item?.categoryLabel).toBe("Documents › TVA › Déclarations 2026");
    const document = await DocumentModel.findOne({ _id: body.item!.documentId, companyId: W.companyId }).lean<{ categoryId: mongoose.Types.ObjectId; projectId: unknown }>();
    expect(document?.projectId ?? null).toBeNull();
    const category = await DocumentCategoryModel.findOne({ _id: document!.categoryId }).lean<{ name: string; parentId: mongoose.Types.ObjectId }>();
    expect(category?.name).toBe("Déclarations 2026");
    const parent = await DocumentCategoryModel.findOne({ _id: category!.parentId }).lean<{ systemKey: string }>();
    expect(parent?.systemKey).toBe("vat");

    // Filing a second time reuses the year's sub-category.
    const second = await fileVatRoute(request("http://localhost/api/exports/vat-summary/file?period=quarter&year=2026&quarter=4&locale=fr", "POST") as never);
    expect(second.status).toBe(201);
    expect(await DocumentCategoryModel.countDocuments({ companyId: W.companyId, name: "Déclarations 2026" })).toBe(1);
  });
});
