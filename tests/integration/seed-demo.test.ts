/**
 * M10/B5: scripts/seed-demo.ts (npm run seed:demo) on the in-memory replica set, AI_MOCK=1 (vitest setup).
 *   - runs twice idempotently: the second run recreates ONLY the "etancheite-demo" company with the same record
 *     counts per collection; another company is untouched (byte-identical documents);
 *   - the quote generated from the tender keeps the tender rows' structure and order (= the fixture's expected rows);
 *   - project financial totals (lib/construction/project-finance.ts) = signed quote + accepted amendment;
 *     remaining-to-invoice = contract total − invoiced;
 *   - the finished project's completion report is signed with a stored PDF (storage key) archived for the project
 *     AND the customer;
 *   - plus the demo-script prerequisites (M10 §9): users / roles, plan business, planning, absences, PO partially
 *     received, today's checklist, 12 media + incident, internal and external messages, invoices, schedule.
 */
import { promises as fs } from "fs";
import os from "os";
import path from "path";

import argon2 from "argon2";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import AbsenceRequest from "@/db/models/AbsenceRequest";
import Account from "@/db/models/Account";
import Amendment from "@/db/models/Amendment";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import CompletionReport from "@/db/models/CompletionReport";
import DocumentModel from "@/db/models/Document";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import ProjectMedia from "@/db/models/ProjectMedia";
import ProjectMessage from "@/db/models/ProjectMessage";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import Quote from "@/db/models/Quote";
import TenderDocument from "@/db/models/TenderDocument";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { getProjectFinancials, loadProjectFinanceInputs } from "@/db/repository/project-billing";
import { getStorageDriver } from "@/lib/storage/driver";
import { assertDemoTargetAllowed, DEMO_SLUG, DEMO_USERS, DemoSeedError, seedDemo, type DemoSeedResult } from "@/scripts/seed-demo";
import { makeClient, makeCompany, makeUser } from "@/tests/setup/factories";
import { startMongo, stopMongo } from "@/tests/setup/mongo";

const PASSWORD = "Demo-Seed-2026!";
const silent = () => undefined;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
let first: DemoSeedResult;
let second: DemoSeedResult;
let firstCounts: Record<string, number>;
let otherBefore: string;
let otherCompanyId: mongoose.Types.ObjectId;

/** Documents per collection carrying the company id (+ the company itself). */
async function countsFor(companyId: string): Promise<Record<string, number>> {
  const db = mongoose.connection.db!;
  const result: Record<string, number> = {};
  for (const collection of await db.collections()) {
    const filter = collection.collectionName === "companies" ? { _id: new mongoose.Types.ObjectId(companyId) } : { companyId: new mongoose.Types.ObjectId(companyId) };
    const count = await collection.countDocuments(filter);
    if (count > 0) result[collection.collectionName] = count;
  }
  return result;
}

async function snapshotOf(companyId: mongoose.Types.ObjectId): Promise<string> {
  const db = mongoose.connection.db!;
  const parts: string[] = [];
  for (const collection of (await db.collections()).sort((a, b) => a.collectionName.localeCompare(b.collectionName))) {
    const filter = collection.collectionName === "companies" ? { _id: companyId } : { companyId };
    const docs = await collection.find(filter).sort({ _id: 1 }).toArray();
    // Collections created by the seed (empty for this company) are not a change of this company's data.
    if (docs.length > 0) parts.push(`${collection.collectionName}:${JSON.stringify(docs)}`);
  }
  return parts.join("\n");
}

beforeAll(async () => {
  await startMongo();
  storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "seed-demo-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  const other = await makeCompany({ name: "Autre Entreprise SARL", slug: "autre-entreprise" });
  otherCompanyId = other._id as mongoose.Types.ObjectId;
  const owner = await makeUser({ companyId: otherCompanyId, role: "administrator" });
  await makeClient({ userId: owner._id, companyId: otherCompanyId, fullName: "Client de l'autre entreprise" });
  otherBefore = await snapshotOf(otherCompanyId);

  first = await seedDemo({ password: PASSWORD, log: silent, baseUrl: "https://demo.roby.test" });
  firstCounts = await countsFor(first.companyId);
  second = await seedDemo({ password: PASSWORD, log: silent, baseUrl: "https://demo.roby.test" });
}, 600_000);

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await fs.rm(storageDir, { recursive: true, force: true });
});

describe("M10/B5 seed:demo", () => {
  it("is idempotent: the second run recreates only the demo company with the same counts; other companies untouched", async () => {
    expect(await Company.countDocuments({ slug: DEMO_SLUG })).toBe(1);
    expect(second.companyId).not.toBe(first.companyId);
    expect(await countsFor(first.companyId)).toEqual({});
    expect(await countsFor(second.companyId)).toEqual(firstCounts);
    expect(await snapshotOf(otherCompanyId)).toBe(otherBefore);
    expect(await User.countDocuments({ email: { $in: DEMO_USERS.map((user) => user.email) } })).toBe(DEMO_USERS.length);
    await expect(fs.access(path.join(storageDir, "companies", first.companyId))).rejects.toThrow();
  });

  it("creates the users and roles of the spec, all active with the DEMO_SEED_PASSWORD, plan business (manual, active) and the construction template", async () => {
    const companyId = new mongoose.Types.ObjectId(second.companyId);
    const users = await User.find({ companyId }).select("email role invitationStatus account_status").lean<Array<{ email: string; role: string; invitationStatus: string; account_status: string }>>();
    expect(users.map((user) => [user.email, user.role]).sort()).toEqual(DEMO_USERS.map((user) => [user.email, user.role]).sort());
    expect(users.every((user) => user.invitationStatus === "accepted" && user.account_status === "active")).toBe(true);
    const admin = await Account.findOne({ email: "demo.admin@roby.lu" }).select("+password").lean<{ password: string }>();
    expect(await argon2.verify(admin!.password, `${PASSWORD}${process.env.PASSWORD_PEPPER || ""}`)).toBe(true);
    expect(await CompanySubscription.findOne({ companyId }).lean()).toMatchObject({ planKey: "business", status: "active", source: "manual" });
    expect(await Company.findOne({ _id: companyId }).lean()).toMatchObject({ name: "Étanchéité & Rénovation Démo", industryKey: "construction" });
  });

  it("keeps the tender structure and order in the quote (sections, numbers, units, quantities)", async () => {
    const companyId = new mongoose.Types.ObjectId(second.companyId);
    const tender = await TenderDocument.findOne({ _id: second.tenderId, companyId }).lean<{ rows: Array<{ kind: string; number: string | null; description: string; unit: string | null; quantity: number | null; hidden?: boolean; rowId: string }>; status: string; quoteId: mongoose.Types.ObjectId }>();
    expect(tender?.status).toBe("validated");
    const expected = JSON.parse(await fs.readFile(path.join(process.cwd(), "tests/fixtures/tenders/demo-dpgf-etancheite.pdf.expected.json"), "utf8")) as { rows: Array<{ kind: string; number: string | null; unit: string | null; quantity: number | null }> };
    expect(tender!.rows.map((row) => [row.kind, row.number, row.unit, row.quantity])).toEqual(expected.rows.map((row) => [row.kind, row.number, row.unit, row.quantity]));
    expect(expected.rows.filter((row) => row.kind === "item").length).toBe(22);
    expect(expected.rows.some((row) => row.unit === "m²") && expected.rows.some((row) => row.unit === "ml") && expected.rows.some((row) => row.unit === "ens") && expected.rows.some((row) => row.unit === "U")).toBe(true);

    const quote = await Quote.findOne({ _id: second.quotes.main, companyId }).lean<{ status: string; signedStatus: string; lineItems: Array<{ name: string; kind: string; number: string | null; unit: string | null; quantity: number; sourceRowId: string; unitPriceExcludingTax: number }> }>();
    expect(String(tender!.quoteId)).toBe(second.quotes.main);
    expect(quote).toMatchObject({ status: "accepted", signedStatus: "signed" });
    const visible = tender!.rows.filter((row) => !row.hidden);
    expect(quote!.lineItems.map((line) => line.sourceRowId)).toEqual(visible.map((row) => row.rowId));
    expect(quote!.lineItems.map((line) => [line.kind, line.number, line.name])).toEqual(visible.map((row) => [row.kind, row.number, row.description]));
    expect(quote!.lineItems.filter((line) => line.kind === "item").every((line) => line.unitPriceExcludingTax > 0)).toBe(true);
  });

  it("project financial totals = signed quote + accepted amendment; remaining-to-invoice = contract − invoiced", async () => {
    const companyId = new mongoose.Types.ObjectId(second.companyId);
    const projectId = new mongoose.Types.ObjectId(second.projects.main);
    const quote = await Quote.findOne({ _id: second.quotes.main, companyId }).lean<{ totalExcludingTax: number }>();
    const amendment = await Amendment.findOne({ _id: second.amendmentId, companyId }).lean<{ status: string; totals: { netExclTax: number }; reportMediaIds?: unknown[] }>();
    expect(amendment?.status).toBe("accepted");
    expect(amendment!.totals.netExclTax).toBe(12 * 8500 + 12 * 2400);
    const financials = getProjectFinancials(await loadProjectFinanceInputs({ companyId, tenant: { companyId, companyUserIds: [] }, projectId }));
    expect(financials.C0).toBe(quote!.totalExcludingTax);
    expect(financials.A).toBe(amendment!.totals.netExclTax);
    expect(financials.CT).toBe(quote!.totalExcludingTax + amendment!.totals.netExclTax);
    expect(financials.I).toBeGreaterThan(0);
    expect(financials.R).toBe(financials.CT - financials.I);
    const project = await Project.findOne({ _id: projectId, companyId }).lean<{ status: string; siteAddress: { country: string; city: string }; supervisorId: unknown; teamUserIds: unknown[] }>();
    expect(project).toMatchObject({ status: "in_progress", siteAddress: { country: "LU", city: "Bettembourg" } });
    expect(project!.teamUserIds).toHaveLength(3);

    const advance = await Invoice.findOne({ _id: second.invoices.advance, companyId }).lean<{ invoiceKind: string; status: string }>();
    const progress = await Invoice.findOne({ _id: second.invoices.progress, companyId }).lean<{ invoiceKind: string; status: string }>();
    expect(advance).toMatchObject({ invoiceKind: "advance", status: "paid" });
    expect(progress).toMatchObject({ invoiceKind: "progress", status: "partial_paid" });
    const schedule = await InvoiceSchedule.findOne({ companyId, projectId }).lean<{ entries: Array<{ type: string }> }>();
    expect(schedule!.entries.map((entry) => entry.type)).toEqual(expect.arrayContaining(["progress", "final"]));
  });

  it("the finished project has a signed completion report whose PDF is stored and archived in project + customer records", async () => {
    const companyId = new mongoose.Types.ObjectId(second.companyId);
    const report = await CompletionReport.findOne({ _id: second.completionReportId, companyId }).lean<{ status: string; pdfStorageKey: string | null; projectId: mongoose.Types.ObjectId; archivedDocumentIds: { project: unknown; client: unknown } }>();
    expect(report?.status).toBe("signed");
    expect(report!.pdfStorageKey).toMatch(/^companies\/.+\/completion\/.+\/report\.pdf$/);
    const pdf = await getStorageDriver().getObjectStream(report!.pdfStorageKey!);
    const chunks: Buffer[] = [];
    for await (const chunk of pdf) chunks.push(Buffer.from(chunk as Uint8Array));
    expect(Buffer.concat(chunks).subarray(0, 4).toString()).toBe("%PDF");
    const archived = await DocumentModel.findOne({ _id: report!.archivedDocumentIds.project, companyId }).lean<{ projectId: unknown; clientId: unknown }>();
    expect(String(archived!.projectId)).toBe(second.projects.finished);
    expect(archived!.clientId).toBeTruthy();
    expect(String(report!.archivedDocumentIds.client)).toBe(String(report!.archivedDocumentIds.project));
    expect(await Project.findOne({ _id: second.projects.finished, companyId }).lean()).toMatchObject({ status: "completed" });
    expect(await Project.findOne({ _id: second.projects.upcoming, companyId }).lean()).toMatchObject({ status: "planned" });
  });

  it("has completed works with a DRAFT completion report ready to be sent / signed live (M10 §9 min 36–39)", async () => {
    const companyId = new mongoose.Types.ObjectId(second.companyId);
    const live = second.liveCompletion;
    expect(await Quote.findOne({ _id: live.quoteId, companyId }).lean()).toMatchObject({ status: "accepted", signedStatus: "signed" });
    expect(await Project.findOne({ _id: live.projectId, companyId }).lean()).toMatchObject({ status: "completed", name: "Résidence Les Glycines - Réfection étanchéité terrasse" });
    const items = await WorkItem.find({ companyId, projectId: live.projectId, kind: "item" }).lean<Array<{ completedPercent: number }>>();
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.completedPercent === 100)).toBe(true);
    const report = await CompletionReport.findOne({ _id: live.reportId, companyId }).lean<{ status: string; pdfStorageKey: string | null; projectId: unknown }>();
    expect(report).toMatchObject({ status: "draft", pdfStorageKey: null });
    expect(String(report!.projectId)).toBe(live.projectId);
    // The already signed report of the other finished project is kept.
    expect(await CompletionReport.countDocuments({ companyId, status: "signed" })).toBe(1);
    expect(await CompletionReport.countDocuments({ companyId })).toBe(2);
  });

  it("holds the demo-script prerequisites: planning, absences, PO, checklist, media, incident, chat", async () => {
    const companyId = new mongoose.Types.ObjectId(second.companyId);
    expect(new Set((await ProjectAssignment.find({ companyId }).lean<Array<{ projectId: unknown }>>()).map((row) => String(row.projectId))).size).toBe(4);
    const absences = await AbsenceRequest.find({ companyId }).lean<Array<{ type: string; status: string }>>();
    expect(absences.map((row) => [row.type, row.status]).sort()).toEqual([["holiday", "approved"], ["sickness", "pending"]]);
    expect(await PurchaseOrder.findOne({ _id: second.purchaseOrderId, companyId }).lean()).toMatchObject({ status: "partially_received" });
    expect(await ProjectChecklist.findOne({ companyId, projectId: second.projects.main }).lean()).toMatchObject({ status: "completed" });
    const media = await ProjectMedia.find({ companyId, projectId: second.projects.main }).lean<Array<{ phase: string; category: string; processingStatus: string }>>();
    expect(media.filter((row) => row.category === "progress")).toHaveLength(12);
    expect(new Set(media.map((row) => row.phase))).toEqual(new Set(["before", "during", "after"]));
    expect(media.filter((row) => row.category === "incident")).toHaveLength(1);
    const messages = await ProjectMessage.find({ companyId }).lean<Array<{ author: { type: string } }>>();
    expect(messages.some((row) => row.author?.type === "external")).toBe(true);
    expect(messages.filter((row) => row.author?.type === "user").length).toBeGreaterThanOrEqual(3);
  });

  it("refuses a non-local database without --i-know-this-is-production and a missing password", async () => {
    expect(() => assertDemoTargetAllowed("mongodb+srv://u:p@cluster0.example.mongodb.net/roby", false)).toThrow(DemoSeedError);
    expect(() => assertDemoTargetAllowed("mongodb://127.0.0.1:27017/roby", false)).not.toThrow();
    await expect(seedDemo({ password: "", log: silent })).rejects.toThrow(/DEMO_SEED_PASSWORD/);
  });
});
