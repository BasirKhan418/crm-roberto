/**
 * Client report 27/28 Dec 2026 (tenders), through the route handlers:
 *  - an accepted offer becomes an accepted quote with the payment terms, the schedule and the retention chosen in the
 *    window, or a draft to complete;
 *  - the datasheets of 8.6 / 8.7 are filed under « Fiches techniques » of the project: at the conversion, when the quote
 *    becomes a project, and when one is added afterwards — never twice;
 *  - the acceptance keeps what the way of answering asks for; the offer letter is signed by the person chosen;
 *  - « À vérifier » lists only the tenders with lines left to check.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import TenderDocument from "@/db/models/TenderDocument";
import User from "@/db/models/User";
import { categoryCondition, categoriesOfCompany } from "@/db/repository/document-category";
import { getTender, listTenders } from "@/db/repository/tender";
import { createProjectFromQuote } from "@/db/repository/work-item";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { offerLetterData } from "@/lib/tenders/answer";
import { runTenderDatasheetsMigration } from "@/scripts/migrations/20261228-tender-datasheets";
import { makeClient, makeProject, makeTender } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { tenderListQuerySchema } from "@/validators/tender.schema";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const session: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as attachmentsRoute } from "@/app/api/tenders/[id]/attachments/route";
import { PUT as pricingRoute } from "@/app/api/tenders/[id]/pricing/route";
import { POST as statusRoute } from "@/app/api/tenders/[id]/response-status/route";
import { POST as validateRoute } from "@/app/api/tenders/[id]/validate/route";
import { GET as signatoriesRoute } from "@/app/api/tenders/signatories/route";

const PDF = "application/pdf";
const ORIGINAL_DRIVER = process.env.STORAGE_DRIVER;
let A: Tenant;
let clientId: string;

const request = (method: string, url: string, body?: unknown) =>
  new NextRequest(new URL(url, "http://localhost"), { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function stored(fileName: string) {
  const storageKey = buildCompanyStorageKey({ companyId: A.companyId, area: "tenders", fileName });
  const bytes = Buffer.from("%PDF-1.4 test");
  await getStorageDriver().putObject({ key: storageKey, body: bytes, contentType: PDF });
  return { storageKey, fileName, mimeType: PDF, sizeBytes: bytes.length };
}

/** A priced, checked tender with the datasheets of 8.6 and 8.7 and one plan. */
async function pricedTender(response: Record<string, unknown> = {}) {
  const sheet = async (fileName: string, rowId: string | null, kind = "datasheet") => ({ attachmentId: new mongoose.Types.ObjectId().toString(), ...(await stored(fileName)), kind, rowId, uploadedAt: new Date(), uploadedBy: new mongoose.Types.ObjectId(A.admin.id) });
  const doc = await makeTender({
    companyId: A.companyId,
    createdBy: A.admin.id,
    title: "Lot 8 Étanchéité",
    original: { ...(await stored("bordereau.pdf")), sha256: "a".repeat(64) },
    sourceType: "pdf_text",
    clientId,
    rows: [
      { rowId: "s8", kind: "section", number: "8", level: 0, description: "ÉTANCHÉITÉ" },
      { rowId: "r86", kind: "item", number: "8.6", level: 1, description: "Relevés", unit: "ml", unitNormalized: "ml", quantity: 10, unitPriceExcludingTax: 4500 },
      { rowId: "r87", kind: "item", number: "8.7", level: 1, description: "Isolation", unit: "m²", unitNormalized: "m2", quantity: 20, unitPriceExcludingTax: 3000 },
    ],
  });
  await TenderDocument.updateOne(
    { _id: doc._id },
    { $set: { responseStatus: "answered", answeredAt: new Date(), response: { ...response, attachments: [await sheet("Fiche Sika.pdf", "r86"), await sheet("Fiche Kingspan.pdf", "r87"), await sheet("plan.pdf", null, "plan")] } } }
  );
  return String(doc._id);
}

const accept = (id: string, acceptance: Record<string, unknown>) => statusRoute(request("POST", `/api/tenders/${id}/response-status`, { status: "accepted", acceptance: { date: "2026-12-21", ...acceptance } }), ctx(id));
const convert = (id: string, body: Record<string, unknown> = {}) => validateRoute(request("POST", `/api/tenders/${id}/validate`, { clientId, defaultVatRate: 17, ...body }), ctx(id));

/** What the « Fiches techniques » tab of the project shows. */
async function datasheetNames(projectId: unknown): Promise<string[]> {
  const categories = await categoriesOfCompany(A.companyId);
  const tab = categories.find((row) => row.scope === "project" && row.systemKey === "datasheets")!;
  const rows = await DocumentModel.find({ companyId: A.companyId, projectId, deletedAt: null, ...categoryCondition(categories, "project", String(tab._id)) }).sort({ name: 1 }).lean<Array<{ name: string }>>();
  return rows.map((row) => row.name);
}

beforeAll(async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_STORAGE_DIR = `${process.cwd()}/.local-storage/test-tender-conversion`;
  await startMongo();
});
afterAll(async () => {
  process.env.STORAGE_DRIVER = ORIGINAL_DRIVER;
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Conversion");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
  session.user = { ...A.admin, locale: "fr" };
  clientId = String((await makeClient({ userId: A.admin.id, companyId: A.companyId }))._id);
});

describe("conversion of an accepted offer", () => {
  const schedule = [
    { label: "Acompte à la commande", percent: 30, type: "advance" },
    { label: "Situation", percent: 60, type: "progress" },
    { label: "Solde à la réception", percent: 10, type: "final" },
  ];

  it("the accepted quote has the terms chosen in the window", async () => {
    const id = await pricedTender();
    expect((await accept(id, { channel: "phone" })).status).toBe(200);
    const response = await convert(id, { paymentTerms: "30 jours date de facture", paymentSchedule: schedule, retentionPercent: 5, retentionMonths: 12 });
    expect(response.status).toBe(201);
    const quote = await Quote.findById(((await response.json()) as { quote: { _id: string } }).quote._id).lean<Record<string, unknown> & { paymentSchedule: unknown[] }>();
    expect(quote).toMatchObject({ status: "accepted", paymentTerms: "30 jours date de facture", retentionPercent: 5, retentionMonths: 12 });
    expect(quote!.paymentSchedule).toMatchObject(schedule);
  });

  it("can also give a draft, to complete and accept later", async () => {
    const id = await pricedTender();
    await accept(id, { channel: "phone" });
    const response = await convert(id, { asDraft: true });
    expect(response.status).toBe(201);
    const quote = await Quote.findById(((await response.json()) as { quote: { _id: string } }).quote._id).lean<{ status: string; acceptedAt?: Date | null }>();
    expect(quote!.status).toBe("draft");
    expect(quote!.acceptedAt ?? null).toBeNull();
  });

  it("refuses a schedule that is not 100 %, and creates nothing", async () => {
    const id = await pricedTender();
    await accept(id, { channel: "phone" });
    const response = await convert(id, { paymentSchedule: [{ label: "Acompte", percent: 30 }] });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { errors: Array<{ field: string }> }).errors.map((error) => error.field)).toContain("paymentSchedule");
    expect(await Quote.countDocuments({})).toBe(0);
  });
});

describe("BUG-09: datasheets in the project", () => {
  it("are filed at the conversion into an existing project, and once", async () => {
    const id = await pricedTender();
    await accept(id, { channel: "phone" });
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId, number: "CH-2026-0900" });
    expect((await convert(id, { projectId: String(project._id) })).status).toBe(201);
    expect(await datasheetNames(project._id)).toEqual(["8.6 – Fiche Sika.pdf", "8.7 – Fiche Kingspan.pdf"]);

    // Added afterwards: filed at once in the same project.
    const added = await attachmentsRoute(request("POST", `/api/tenders/${id}/attachments`, { attachments: [{ ...(await stored("Fiche colle.pdf")), kind: "datasheet", rowId: "r86" }] }), ctx(id));
    expect(added.status).toBe(201);
    expect(await datasheetNames(project._id)).toEqual(["8.6 – Fiche colle.pdf", "8.6 – Fiche Sika.pdf", "8.7 – Fiche Kingspan.pdf"].sort());
  });

  it("are filed when the accepted quote becomes a project", async () => {
    const id = await pricedTender();
    await accept(id, { channel: "phone" });
    const quoteId = ((await (await convert(id)).json()) as { quote: { _id: string } }).quote._id;
    const created = await createProjectFromQuote({ companyId: A.companyId, scope: A.scope, access: { userId: A.admin.id, role: "administrator", canViewAll: true } as never, userId: A.admin.id, quoteId, input: {}, customFields: {} });
    expect(created.success).toBe(true);
    const project = await Project.findOne({ companyId: A.companyId, sourceQuoteId: quoteId }).lean<{ _id: unknown }>();
    expect(await datasheetNames(project!._id)).toEqual(["8.6 – Fiche Sika.pdf", "8.7 – Fiche Kingspan.pdf"]);
  });

  it("are not filed while the offer is only being priced", async () => {
    const id = await pricedTender();
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId, number: "CH-2026-0900" });
    await TenderDocument.updateOne({ _id: id }, { $set: { projectId: project._id } });
    await attachmentsRoute(request("POST", `/api/tenders/${id}/attachments`, { attachments: [{ ...(await stored("Fiche colle.pdf")), kind: "datasheet", rowId: "r86" }] }), ctx(id));
    expect(await datasheetNames(project._id)).toEqual([]);
  });

  it("the script for existing projects lists, adds, and undoes", async () => {
    const id = await pricedTender();
    await accept(id, { channel: "phone" });
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId, number: "CH-2026-0900" });
    await convert(id, { projectId: String(project._id) });
    // As before the fix: 8.6 was never filed, 8.7 was taken out by somebody.
    await DocumentModel.deleteOne({ name: "8.6 – Fiche Sika.pdf" });
    await DocumentModel.updateOne({ name: "8.7 – Fiche Kingspan.pdf" }, { $set: { deletedAt: new Date() } });

    const reportDir = `${process.env.LOCAL_STORAGE_DIR}/reports`;
    const dry = await runTenderDatasheetsMigration({ mode: "dry-run", dbHost: "test", reportDir });
    expect(dry.report.changes.map((change) => change.name)).toEqual(["8.6 – Fiche Sika.pdf"]);
    expect(await datasheetNames(project._id)).toEqual([]);

    const applied = await runTenderDatasheetsMigration({ mode: "apply", backupPath: process.cwd(), dbHost: "test", reportDir });
    expect(await datasheetNames(project._id)).toEqual(["8.6 – Fiche Sika.pdf"]);
    expect((await runTenderDatasheetsMigration({ mode: "dry-run", dbHost: "test", reportDir })).report.changes).toEqual([]);

    await runTenderDatasheetsMigration({ mode: "rollback", rollbackReportPath: applied.reportPath, dbHost: "test", reportDir });
    expect(await datasheetNames(project._id)).toEqual([]);
  });
});

describe("answer of the client and signatory", () => {
  it("keeps the details of the way the client answered", async () => {
    const id = await pricedTender();
    await accept(id, { channel: "written_order", contactName: "Marc Weber", orderReference: "BC-2026-118" });
    const tender = await getTender({ companyId: A.companyId, id });
    expect(tender!.acceptance).toMatchObject({ channel: "written_order", contactName: "Marc Weber", orderReference: "BC-2026-118", contactPhone: null, contactEmail: null, location: null });
  });

  it("offers the team as signatories and prints the one chosen with the position", async () => {
    await User.updateOne({ _id: A.admin.id }, { $set: { name: "Roberto Borges", jobTitle: "Gérant" } });
    const people = (await (await signatoriesRoute()).json()) as { items: Array<{ name: string; jobTitle: string | null }> };
    expect(people.items).toContainEqual(expect.objectContaining({ name: "Roberto Borges", jobTitle: "Gérant" }));

    const id = await pricedTender();
    const saved = await pricingRoute(request("PUT", `/api/tenders/${id}/pricing`, { signatoryName: "Ana Silva", signatoryTitle: "Directrice technique" }), ctx(id));
    expect(saved.status).toBe(200);
    const letter = (await getTender({ companyId: A.companyId, id }))!;
    const company = { name: "Alpha", rows: [], logoUrl: null, city: null };
    const base = { company, client: null, signatory: "Roberto Borges", signatoryTitle: "Gérant", locale: "fr" as const, now: new Date() };
    expect(offerLetterData({ tender: letter, ...base })).toMatchObject({ signatory: "Ana Silva", signatoryTitle: "Directrice technique" });
    // Nobody chosen: the person who makes the letter.
    expect(offerLetterData({ tender: { ...letter, pricing: null }, ...base })).toMatchObject({ signatory: "Roberto Borges", signatoryTitle: "Gérant" });
  });
});

describe("BUG-02: list filter", () => {
  it("« À vérifier » has the tenders with lines left to check, « Lignes vérifiées » the others", async () => {
    const make = async (title: string, issueCount: number, responseStatus: string) => {
      const doc = await makeTender({ companyId: A.companyId, createdBy: A.admin.id, title, original: { ...(await stored("bordereau.pdf")), sha256: "b".repeat(64) }, sourceType: "pdf_text" });
      await TenderDocument.updateOne({ _id: doc._id }, { $set: { status: "review", responseStatus, stats: { rowCount: 5, itemCount: 4, sectionCount: 1, issueCount } } });
    };
    await make("to check", 2, "received");
    await make("checked", 0, "pricing");
    await make("accepted", 3, "accepted");
    const titles = async (query: Record<string, string>) => (await listTenders({ companyId: A.companyId, query: tenderListQuerySchema.parse(query) })).items.map((item) => item.title).sort();
    expect(await titles({ status: "review", check: "to_check" })).toEqual(["to check"]);
    expect(await titles({ status: "review", check: "checked" })).toEqual(["accepted", "checked"]);
    expect(await titles({ status: "review" })).toHaveLength(3);
  });
});
