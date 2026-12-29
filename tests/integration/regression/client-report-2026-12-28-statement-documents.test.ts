/**
 * Client report 28 Dec 2026 BUG-10 — statement files (« décomptes ») with the same name and version in the documents:
 *  - filling again (one after the other or at the same moment) adds versions to ONE document, named with the invoice;
 *  - two progress invoices give two names; the same template imported again is not kept twice;
 *  - scripts/migrations/20261228-statement-documents.ts merges the old copies (dry run, apply, second run, rollback).
 */
import { promises as fs } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import DocumentModel from "@/db/models/Document";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import StatementTemplate from "@/db/models/StatementTemplate";
import WorkItem from "@/db/models/WorkItem";
import { issueProjectInvoice } from "@/db/repository/project-billing";
import { getStorageDriver } from "@/lib/storage/driver";
import { runStatementDocumentsMigration } from "@/scripts/migrations/20261228-statement-documents";
import { makeDocument } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, params, request, type BillingWorld, type SessionUser } from "../construction/b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { PUT as templatePut } from "@/app/api/invoices/[id]/statement-template/route";
import { POST as templateFill } from "@/app/api/invoices/[id]/statement-template/fill/route";

type Doc = { _id: mongoose.Types.ObjectId; name: string; currentVersion: number; versions: Array<{ version: number; storageKey: string }>; originKey?: string | null };
let W: BillingWorld;

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await Promise.all([Invoice.init(), DocumentModel.init()]);
  W = await buildBillingWorld();
  session.user = W.admin;
  await InvoiceSchedule.create({ companyId: W.companyId, projectId: W.projectId, entries: [], retentionPercent: 5 });
});

const project = () => ({ _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id as mongoose.Types.ObjectId });
async function issueProgress(done: number) {
  await WorkItem.updateOne({ _id: W.wi1, companyId: W.companyId }, { $set: { completedQuantity: done } });
  return issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant, userId: W.admin.id, project: project(), request: { kind: "progress" }, locale: "fr" });
}
async function template(name: string, sha256 = "a".repeat(64), width = 595) {
  const pdf = await PDFDocument.create();
  pdf.addPage([width, 842]);
  const bytes = Buffer.from(await pdf.save());
  const storageKey = `companies/${String(W.companyId)}/documents/2026/12/${new mongoose.Types.ObjectId()}-modele.pdf`;
  await getStorageDriver().putObject({ key: storageKey, body: bytes, contentType: "application/pdf" });
  return makeDocument({ companyId: W.companyId, createdBy: W.admin.id, projectId: W.projectId, name, versions: [{ version: 1, storageKey, fileName: "modele.pdf", mimeType: "application/pdf", size: bytes.length, sha256, uploadedBy: W.admin.id, uploadedAt: new Date() }] } as never) as Promise<{ _id: mongoose.Types.ObjectId }>;
}
const ctx = (invoiceId: unknown) => params({ id: String(invoiceId) }) as never;
const put = (invoiceId: unknown, body: unknown) => templatePut(request("http://localhost/x", "PUT", body) as never, ctx(invoiceId));
const fill = (invoiceId: unknown) => templateFill(request("http://localhost/x", "POST", {}) as never, ctx(invoiceId));
const ZONES = [{ zoneId: "z1", kind: "free_text", page: 1, bbox: [400, 300, 120, 14], fontSize: null, text: "4 212,00 €" }];
const statements = () => DocumentModel.find({ companyId: W.companyId, name: /^Décompte/, deletedAt: null }).sort({ createdAt: 1 }).lean<Doc[]>();

describe("BUG-10 — one document per statement", () => {
  it("filling again adds a version; the name carries the invoice number", async () => {
    const invoice = await issueProgress(40);
    const source = await template("Modèle de décompte – EG Dupont");
    expect((await put(invoice._id, { sourceDocumentId: String(source._id) })).status).toBe(200);
    expect((await put(invoice._id, { zones: ZONES })).status).toBe(200);
    expect((await fill(invoice._id)).status).toBe(200);
    expect((await fill(invoice._id)).status).toBe(200);
    const rows = await statements();
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe(`Décompte n° 1 – ${invoice.invoiceNumber} – EG Dupont`);
    expect(rows[0].versions.map((version) => version.version)).toEqual([1, 2]);
    expect(rows[0].currentVersion).toBe(2);
  });

  it("filled three times at the same moment: still one document", async () => {
    const invoice = await issueProgress(40);
    const source = await template("Modèle de décompte – EG Dupont");
    await put(invoice._id, { sourceDocumentId: String(source._id), zones: ZONES });
    const answers = await Promise.all([fill(invoice._id), fill(invoice._id), fill(invoice._id)]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    const rows = await statements();
    expect(rows).toHaveLength(1);
    expect(rows[0].versions.map((version) => version.version).sort()).toEqual([1, 2, 3]);
  });

  it("the same template imported for the next situation is reused; another file gets its own name; two statements, two names", async () => {
    const first = await issueProgress(40);
    const source = await template("Modèle de décompte – EG Dupont");
    await put(first._id, { sourceDocumentId: String(source._id), zones: ZONES });
    await fill(first._id);
    const second = await issueProgress(60);
    const again = await template("Modèle de décompte – EG Dupont");
    const answer = (await (await put(second._id, { sourceDocumentId: String(again._id), zones: ZONES })).json()) as { item: { source: { documentId: string } } };
    expect(answer.item.source.documentId).toBe(String(source._id));
    expect(await DocumentModel.countDocuments({ companyId: W.companyId, name: /^Modèle/, deletedAt: null })).toBe(1);
    await fill(second._id);
    const names = (await statements()).map((row) => row.name);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);

    const other = await template("Modèle de décompte – EG Dupont", "b".repeat(64), 600);
    await put(second._id, { sourceDocumentId: String(other._id) });
    const models = await DocumentModel.find({ companyId: W.companyId, name: /^Modèle/, deletedAt: null }).sort({ createdAt: 1 }).lean<Doc[]>();
    expect(models.map((row) => row.name)).toEqual(["Modèle de décompte – EG Dupont", "Modèle de décompte – EG Dupont (situation n° 2)"]);
  });
});

describe("BUG-10 — migrate:statement-documents", () => {
  it("dry run, apply, second run without effect, rollback", async () => {
    const reportDir = await fs.mkdtemp(path.join(os.tmpdir(), "statement-documents-"));
    const invoice = await issueProgress(40);
    const source = await template("Modèle de décompte – EG Dupont");
    const twin = await template("Modèle de décompte – EG Dupont");
    const old: string[] = [];
    // As before 24 Dec 2026: one more document at each « Remplir le modèle ».
    for (let index = 0; index < 3; index += 1) {
      const copy = (await makeDocument({ companyId: W.companyId, createdBy: W.admin.id, projectId: W.projectId, name: "Décompte n° 1 – Modèle de décompte – EG Dupont", versions: [{ version: 1, storageKey: `companies/x/documents/${index}.pdf`, fileName: "d.pdf", mimeType: "application/pdf", size: 10, uploadedBy: W.admin.id, uploadedAt: new Date(Date.UTC(2026, 11, 22, 8 + index)) }] } as never)) as { _id: mongoose.Types.ObjectId };
      old.push(String(copy._id));
      await AuditLog.create({ entityType: "invoice", entityId: String(invoice._id), companyId: W.companyId, action: "updated", fieldName: "statementTemplate", newValue: { filledDocumentId: String(copy._id), zones: 1 }, performedBy: W.admin.id });
    }
    await StatementTemplate.create({ companyId: W.companyId, projectId: W.projectId, invoiceId: invoice._id, sourceDocumentId: twin._id, zones: ZONES, filledDocumentId: old[2], createdBy: W.admin.id });
    const run = (mode: "dry-run" | "apply" | "rollback", extra: Record<string, string> = {}) => runStatementDocumentsMigration({ mode, dbHost: "test", reportDir, ...extra });
    const live = () => DocumentModel.find({ companyId: W.companyId, deletedAt: null }).sort({ name: 1, createdAt: 1 }).lean<Doc[]>();
    const before = await live();

    const dry = await run("dry-run");
    expect(dry.report.changes.map((change) => change.kind).sort()).toEqual(["statement", "template"]);
    expect(await live()).toEqual(before);
    await expect(run("apply")).rejects.toThrow(/backup-path/);

    const applied = await run("apply", { backupPath: reportDir });
    const after = await live();
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({ name: `Décompte n° 1 – ${invoice.invoiceNumber} – EG Dupont`, currentVersion: 3, originKey: `statement:${String(invoice._id)}` });
    expect(after[0].versions.map((version) => [version.version, version.storageKey])).toEqual([[1, "companies/x/documents/0.pdf"], [2, "companies/x/documents/1.pdf"], [3, "companies/x/documents/2.pdf"]]);
    expect(String((await StatementTemplate.findOne({ invoiceId: invoice._id }).lean())?.sourceDocumentId)).toBe(String(source._id));

    expect((await run("apply", { backupPath: reportDir })).report.changes).toHaveLength(0);

    const undone = await run("rollback", { rollbackReportPath: applied.reportPath });
    expect(undone.report.byHand).toHaveLength(0);
    expect(await live()).toEqual(before);
    expect(String((await StatementTemplate.findOne({ invoiceId: invoice._id }).lean())?.sourceDocumentId)).toBe(String(twin._id));
  });
});
