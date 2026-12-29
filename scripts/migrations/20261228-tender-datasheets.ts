/**
 * Client report 28 Dec 2026 BUG-09 — files the technical datasheets of the tenders already turned into a project
 * (positions 8.6, 8.7…) under « Fiches techniques » of that project. PROPOSAL: the dry run (default) only lists what it
 * would add; the client decides before anything is written.
 *
 * What it does: for each tender with its quote and its project, one document per datasheet that the project does not
 * have. It only adds documents: the tender, the files and the existing documents are never touched. A datasheet the
 * project once had and somebody deleted is not filed again.
 *
 * Safety protocol (same as the other migrations): target host printed, production refused without
 * --i-know-this-is-production (human only), dry run by default, --apply needs --backup-path <existing path>, idempotent,
 * JSON report in exports/migrations, --rollback <report.json> undoes an apply (a document changed since is skipped).
 *
 *   npm run migrate:tender-datasheets                                  # dry run
 *   npm run migrate:tender-datasheets -- --apply --backup-path <dir>   # write
 *   npm run migrate:tender-datasheets -- --rollback <report.json>      # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import DocumentModel from "@/db/models/Document";
import Project from "@/db/models/Project";
import TenderDocument from "@/db/models/TenderDocument";
import { datasheetCategoryId, datasheetDocumentName, datasheetsOf, fileTenderDatasheets, type DatasheetAttachment } from "@/db/repository/tender-datasheets";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "tender-datasheets";

type ObjectIdT = mongoose.Types.ObjectId;
type Mode = "dry-run" | "apply" | "rollback";
type Change = { companyId: string; tenderId: string; projectId: string; project: string; name: string; storageKey: string; documentId: string | null };
export type TenderDatasheetsReport = { migration: string; mode: Mode; dbHost: string; at: string; changes: Change[]; skipped: Array<{ documentId: string; name: string; reason: string }>; message: string };

type TenderRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId?: ObjectIdT | null;
  quoteId?: ObjectIdT | null;
  clientId?: ObjectIdT | null;
  validatedBy?: ObjectIdT | null;
  createdBy: ObjectIdT;
  response?: { attachments?: DatasheetAttachment[] } | null;
  rows?: Array<{ rowId: string; number?: string | null }>;
};

export async function runTenderDatasheetsMigration(options: { mode: Mode; backupPath?: string | null; rollbackReportPath?: string | null; dbHost: string; reportDir?: string }): Promise<{ report: TenderDatasheetsReport; reportPath: string }> {
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  await fs.mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const report: TenderDatasheetsReport = { migration: MIGRATION_NAME, mode: options.mode, dbHost: options.dbHost, at: new Date().toISOString(), changes: [], skipped: [], message: "" };
  const save = () => fs.writeFile(reportPath, JSON.stringify(report, null, 2));

  if (options.mode === "rollback") {
    const previous = JSON.parse(await fs.readFile(options.rollbackReportPath as string, "utf8")) as TenderDatasheetsReport;
    for (const change of previous.changes) {
      if (!change.documentId) continue;
      // Untouched since: still one version, with the same file.
      const undone = await DocumentModel.updateOne({ _id: change.documentId, companyId: change.companyId, deletedAt: null, currentVersion: 1, "versions.0.storageKey": change.storageKey, name: change.name }, { $set: { deletedAt: new Date() } });
      if (undone.modifiedCount === 1) report.changes.push(change);
      else report.skipped.push({ documentId: change.documentId, name: change.name, reason: "changed or deleted since the apply: left as it is" });
    }
    report.message = `Removed ${report.changes.length} document(s); ${report.skipped.length} changed since and left as they are.`;
    await save();
    return { report, reportPath };
  }
  if (options.mode === "apply" && (!options.backupPath || !existsSync(options.backupPath))) throw new Error("--apply requires --backup-path <existing path> (run npm run export:mongodb-json first)");

  const tenders = TenderDocument.find({ deletedAt: null, status: "validated", "response.attachments.kind": "datasheet" })
    .select("_id companyId projectId quoteId clientId validatedBy createdBy response.attachments rows.rowId rows.number")
    .lean<TenderRow[]>()
    .cursor();
  for await (const row of tenders) {
    const tender = row as unknown as TenderRow;
    const project = await Project.findOne({ companyId: tender.companyId, deletedAt: null, $or: [...(tender.projectId ? [{ _id: tender.projectId }] : []), ...(tender.quoteId ? [{ sourceQuoteId: tender.quoteId }] : []), { tenderDocumentId: tender._id }] })
      .select("_id number name clientId")
      .lean<{ _id: ObjectIdT; number?: string; name?: string; clientId?: ObjectIdT | null } | null>();
    if (!project) continue;
    for (const sheet of datasheetsOf(tender.response?.attachments)) {
      // A deleted one counts: somebody took it out of the project.
      if (await DocumentModel.exists({ companyId: tender.companyId, projectId: project._id, "versions.storageKey": sheet.storageKey })) continue;
      const change: Change = {
        companyId: String(tender.companyId),
        tenderId: String(tender._id),
        projectId: String(project._id),
        project: [project.number, project.name].filter(Boolean).join(" "),
        name: datasheetDocumentName(sheet, tender.rows ?? []),
        storageKey: sheet.storageKey,
        documentId: null,
      };
      if (options.mode === "apply") {
        await fileTenderDatasheets({ companyId: tender.companyId, userId: String(tender.validatedBy ?? tender.createdBy), projectId: project._id, clientId: project.clientId ?? tender.clientId ?? null, attachments: [sheet], rows: tender.rows, categoryId: await datasheetCategoryId(tender.companyId) });
        const filed = await DocumentModel.findOne({ companyId: tender.companyId, projectId: project._id, "versions.storageKey": sheet.storageKey, deletedAt: null }).select("_id").lean<{ _id: ObjectIdT } | null>();
        change.documentId = filed ? String(filed._id) : null;
      }
      report.changes.push(change);
      if (options.mode === "apply") await save(); // the report always holds what was written, even if a later one fails
    }
  }
  report.message = `${options.mode === "apply" ? "Filed" : "Dry run: would file"} ${report.changes.length} datasheet(s).${options.mode === "apply" ? "" : " Nothing written."}`;
  await save();
  return { report, reportPath };
}

function argValue(argv: string[], flag: string): string | null {
  const index = argv.indexOf(flag);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : null;
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
  const argv = process.argv.slice(2);
  const uri = process.env.MONGO_URI || "";
  if (!uri) {
    console.error("MONGO_URI is not set in .env or .env.local");
    process.exit(1);
  }
  const host = dbHostOf(uri);
  const rollbackReportPath = argValue(argv, "--rollback");
  const mode: Mode = rollbackReportPath ? "rollback" : argv.includes("--apply") ? "apply" : "dry-run";
  console.log(`[${MIGRATION_NAME}] target DB host: ${host} · mode: ${mode}`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error(`[${MIGRATION_NAME}] Refusing to run against a production host (${host}). Pass --i-know-this-is-production (human only).`);
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const { report, reportPath } = await runTenderDatasheetsMigration({ mode, backupPath: argValue(argv, "--backup-path"), rollbackReportPath, dbHost: host });
    for (const change of report.changes) console.log(`  ${change.project}: ${change.name}`);
    for (const row of report.skipped) console.log(`  SKIPPED ${row.name}: ${row.reason}`);
    console.log(`[${MIGRATION_NAME}] ${report.message}`);
    console.log(`[${MIGRATION_NAME}] report: ${path.relative(process.cwd(), reportPath)}`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error(`[${MIGRATION_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

if (process.argv[1] && /20261228-tender-datasheets/.test(process.argv[1])) void main();
