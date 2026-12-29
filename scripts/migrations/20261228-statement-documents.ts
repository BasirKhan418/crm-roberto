/**
 * Client report 28 Dec 2026 BUG-10 — tidies the statement files (« décomptes ») filed before the fix. PROPOSAL: the dry
 * run (default) only lists what it would change; the client decides before anything is written.
 *
 * What was wrong in the data:
 *   - until 24 Dec 2026 every « Remplir le modèle » created a new document, so one progress invoice has several records
 *     with the same name, all in version 1;
 *   - the same template imported for each situation was filed again each time under the same name.
 * What it does, for each project:
 *   - the filled copies of ONE progress invoice become the versions (v1, v2, v3… by date) of one document, named with
 *     the situation and the invoice number; every file stays downloadable;
 *   - the identical copies of a template (same name, same content) are reduced to the first one, still used by the
 *     situations; templates with the same name and another content get distinct names.
 * What it NEVER does alone (listed under « byHand »): a document shared by a link, quoted in a decision, used as a bank
 * guarantee or as a template, or locked; copies whose content cannot be compared. Files are never deleted from storage:
 * the merged records are only marked as deleted.
 *
 * Which invoice a document belongs to is read from the audit log (« statementTemplate » entries), never guessed from
 * its name.
 *
 * Safety protocol (same as the other migrations): target host printed, production refused without
 * --i-know-this-is-production (human only), dry run by default, --apply needs --backup-path <existing path>, idempotent,
 * JSON report in exports/migrations, --rollback <report.json> undoes an apply (a document changed since is skipped).
 *
 *   npm run migrate:statement-documents                                  # dry run
 *   npm run migrate:statement-documents -- --apply --backup-path <dir>   # write
 *   npm run migrate:statement-documents -- --rollback <report.json>      # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import DecisionLog from "@/db/models/DecisionLog";
import DocumentModel from "@/db/models/Document";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import ShareLink from "@/db/models/ShareLink";
import StatementTemplate from "@/db/models/StatementTemplate";
import { uniqueDocumentName } from "@/db/repository/document";
import { filledStatementName, formerStatementNames, statementOriginKey, statementTemplateLabel } from "@/lib/construction/statement-files";
import { MAX_DOCUMENT_VERSIONS } from "@/lib/documents/constants";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "statement-documents";

type ObjectIdT = mongoose.Types.ObjectId;
type Mode = "dry-run" | "apply" | "rollback";
type Version = { _id: ObjectIdT; version: number; storageKey: string; sha256?: string | null; uploadedAt: Date };
type Row = { _id: ObjectIdT; name: string; projectId?: ObjectIdT | null; versions: Version[]; currentVersion: number; immutable?: boolean; originKey?: string | null; createdAt: Date };
type State = { name: string; originKey: string | null; currentVersion: number; versionIds: Array<{ id: string; version: number }> };
type Change = {
  companyId: string;
  kind: "statement" | "template" | "rename";
  /** The document that stays. */
  documentId: string;
  before: State;
  after: State;
  /** Records merged into it (marked as deleted). */
  merged: Array<{ id: string; name: string }>;
  /** Situations that used a merged template. */
  repointed: Array<{ templateId: string; from: string }>;
};
type ByHand = { companyId: string; documentId: string; name: string; reason: string };
export type StatementDocumentsReport = { migration: string; mode: Mode; dbHost: string; at: string; changes: Change[]; byHand: ByHand[]; message: string };

const oid = (value: string) => new mongoose.Types.ObjectId(value);
const FIELDS = "name projectId versions currentVersion immutable originKey createdAt";
const stateOf = (row: Row): State => ({ name: row.name, originKey: row.originKey ?? null, currentVersion: row.currentVersion, versionIds: row.versions.map((version) => ({ id: String(version._id), version: version.version })) });
const currentSha = (row: Row) => row.versions.find((version) => version.version === row.currentVersion)?.sha256 ?? null;
const sameState = (a: State, b: State) => JSON.stringify(a) === JSON.stringify(b);

/** Why a record cannot be merged away, null when nothing points to it. */
async function heldBy(companyId: ObjectIdT, id: ObjectIdT, asTemplate: boolean): Promise<string | null> {
  if (await ShareLink.exists({ companyId, resourceType: "document", resourceId: id })) return "shared by a link";
  if (await DecisionLog.exists({ companyId, relatedDocumentIds: id })) return "quoted in a decision";
  if (await InvoiceSchedule.exists({ companyId, "bankGuarantee.documentId": id })) return "used as a bank guarantee";
  if (!asTemplate && (await StatementTemplate.exists({ companyId, sourceDocumentId: id }))) return "used as a template";
  return null;
}

/** Filled copies by progress invoice (audit log + the one each situation points to). */
async function filledByInvoice(companyId: ObjectIdT): Promise<Map<string, Set<string>>> {
  const groups = new Map<string, Set<string>>();
  const add = (invoiceId: string, documentId: unknown) => {
    if (!documentId || !mongoose.isValidObjectId(documentId)) return;
    if (!groups.has(invoiceId)) groups.set(invoiceId, new Set());
    groups.get(invoiceId)!.add(String(documentId));
  };
  const logs = await AuditLog.find({ companyId, entityType: "invoice", fieldName: "statementTemplate" }).select("entityId newValue").lean<Array<{ entityId: string; newValue?: { filledDocumentId?: string } | null }>>();
  for (const log of logs) add(String(log.entityId), log.newValue?.filledDocumentId);
  const templates = await StatementTemplate.find({ companyId, filledDocumentId: { $ne: null } }).select("invoiceId filledDocumentId").lean<Array<{ invoiceId: ObjectIdT; filledDocumentId: ObjectIdT }>>();
  for (const template of templates) add(String(template.invoiceId), template.filledDocumentId);
  return groups;
}

async function planStatements(companyId: ObjectIdT, byHand: ByHand[]): Promise<Change[]> {
  const changes: Change[] = [];
  for (const [invoiceId, ids] of await filledByInvoice(companyId)) {
    const rows = await DocumentModel.find({ _id: { $in: [...ids].map(oid) }, companyId, deletedAt: null }).select(FIELDS).sort({ createdAt: 1, _id: 1 }).lean<Row[]>();
    if (rows.length === 0) continue;
    const template = await StatementTemplate.findOne({ companyId, invoiceId: oid(invoiceId) }).select("filledDocumentId sourceDocumentId").lean<{ filledDocumentId?: ObjectIdT | null; sourceDocumentId?: ObjectIdT | null } | null>();
    const keep = rows.find((row) => String(row._id) === String(template?.filledDocumentId ?? "")) ?? rows[rows.length - 1];
    if (keep.immutable) {
      byHand.push({ companyId: String(companyId), documentId: String(keep._id), name: keep.name, reason: "locked document" });
      continue;
    }
    const merged: Row[] = [];
    for (const row of rows) {
      if (row === keep) continue;
      const reason = row.immutable ? "locked document" : String(row.projectId ?? "") !== String(keep.projectId ?? "") ? "moved to another project" : await heldBy(companyId, row._id, false);
      if (reason) byHand.push({ companyId: String(companyId), documentId: String(row._id), name: row.name, reason });
      else merged.push(row);
    }
    const versions = [...merged, keep].flatMap((row) => row.versions).sort((a, b) => new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime() || a.version - b.version);
    if (versions.length > MAX_DOCUMENT_VERSIONS) {
      byHand.push({ companyId: String(companyId), documentId: String(keep._id), name: keep.name, reason: `${versions.length} versions: more than a document can hold` });
      continue;
    }
    const current = keep.versions.find((version) => version.version === keep.currentVersion) ?? keep.versions[keep.versions.length - 1];
    const invoice = await Invoice.findOne({ _id: oid(invoiceId), companyId }).select("invoiceNumber billingSnapshot.sequence").lean<{ invoiceNumber: string; billingSnapshot?: { sequence?: number | null } | null } | null>();
    const source = template?.sourceDocumentId ? await DocumentModel.findOne({ _id: template.sourceDocumentId, companyId }).select("name").lean<{ name: string } | null>() : null;
    let name = keep.name;
    if (invoice && source) {
      const naming = { sequence: invoice.billingSnapshot?.sequence ?? null, invoiceNumber: invoice.invoiceNumber, templateName: source.name };
      const locale = /^statement\b/i.test(keep.name) ? "en" : "fr";
      const plain = keep.name.replace(/ \(\d+\)$/, "").toLowerCase();
      const wanted = filledStatementName(locale, naming);
      if (plain !== wanted.toLowerCase() && formerStatementNames(naming).some((former) => former.toLowerCase() === plain)) name = await uniqueDocumentName({ companyId, projectId: keep.projectId ?? null, name: wanted, exceptId: keep._id });
    }
    const after: State = {
      name,
      originKey: statementOriginKey(invoiceId),
      currentVersion: versions.indexOf(current) + 1,
      versionIds: versions.map((version, index) => ({ id: String(version._id), version: index + 1 })),
    };
    const before = stateOf(keep);
    if (merged.length === 0 && sameState(before, after)) continue;
    changes.push({ companyId: String(companyId), kind: "statement", documentId: String(keep._id), before, after, merged: merged.map((row) => ({ id: String(row._id), name: row.name })), repointed: [] });
  }
  return changes;
}

async function planTemplates(companyId: ObjectIdT, byHand: ByHand[]): Promise<Change[]> {
  const changes: Change[] = [];
  const rows = await DocumentModel.find({ companyId, projectId: { $ne: null }, deletedAt: null, originKey: null }).select(FIELDS).sort({ createdAt: 1, _id: 1 }).lean<Row[]>();
  const groups = new Map<string, Row[]>();
  // Only the documents imported on the statement screen (« Modèle de décompte – … »).
  for (const row of rows) if (statementTemplateLabel(row.name) !== row.name.trim()) groups.set(`${String(row.projectId)}|${row.name.trim().toLowerCase()}`, [...(groups.get(`${String(row.projectId)}|${row.name.trim().toLowerCase()}`) ?? []), row]);
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const kept: Row[] = [];
    const mergedInto = new Map<Row, Row[]>();
    for (const row of group) {
      const sha = currentSha(row);
      const twin = sha && !row.immutable && row.versions.length === 1 ? kept.find((other) => currentSha(other) === sha) : undefined;
      const reason = twin ? await heldBy(companyId, row._id, true) : null;
      if (reason) byHand.push({ companyId: String(companyId), documentId: String(row._id), name: row.name, reason });
      if (twin && !reason) mergedInto.set(twin, [...(mergedInto.get(twin) ?? []), row]);
      else kept.push(row);
    }
    for (const [index, keep] of kept.entries()) {
      const merged = mergedInto.get(keep) ?? [];
      const before = stateOf(keep);
      const after = { ...before };
      if (index > 0 && !keep.immutable) {
        // Same name, other content: told apart by the situation that uses it, else by a number.
        const used = await StatementTemplate.findOne({ companyId, sourceDocumentId: keep._id }).sort({ createdAt: 1 }).select("invoiceId").lean<{ invoiceId: ObjectIdT } | null>();
        const invoice = used ? await Invoice.findOne({ _id: used.invoiceId, companyId }).select("billingSnapshot.sequence").lean<{ billingSnapshot?: { sequence?: number | null } | null } | null>() : null;
        const sequence = invoice?.billingSnapshot?.sequence;
        after.name = sequence ? await uniqueDocumentName({ companyId, projectId: keep.projectId ?? null, name: `${keep.name} (situation n° ${sequence})`, exceptId: keep._id }) : `${keep.name.slice(0, 190)} (${index + 1})`;
      }
      if (merged.length === 0 && after.name === before.name) continue;
      const users = merged.length ? await StatementTemplate.find({ companyId, sourceDocumentId: { $in: merged.map((row) => row._id) } }).select("_id sourceDocumentId").lean<Array<{ _id: ObjectIdT; sourceDocumentId: ObjectIdT }>>() : [];
      changes.push({
        companyId: String(companyId),
        kind: merged.length ? "template" : "rename",
        documentId: String(keep._id),
        before,
        after,
        merged: merged.map((row) => ({ id: String(row._id), name: row.name })),
        repointed: users.map((row) => ({ templateId: String(row._id), from: String(row.sourceDocumentId) })),
      });
    }
  }
  return changes;
}

async function transaction(work: (session: mongoose.ClientSession) => Promise<void>) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

/** Puts a document in a state: its versions are taken from it and from the records merged into it. */
async function writeState(change: Change, state: State, session: mongoose.ClientSession): Promise<void> {
  const companyId = oid(change.companyId);
  const rows = await DocumentModel.find({ _id: { $in: [oid(change.documentId), ...change.merged.map((row) => oid(row.id))] }, companyId }).select("versions").session(session).lean<Row[]>();
  const versions = new Map(rows.flatMap((row) => row.versions).map((version) => [String(version._id), version]));
  const next = state.versionIds.map((entry) => ({ ...versions.get(entry.id)!, version: entry.version }));
  await DocumentModel.updateOne({ _id: oid(change.documentId), companyId }, { $set: { name: state.name, originKey: state.originKey, currentVersion: state.currentVersion, versions: next } }, { session, timestamps: false });
}

const loadState = async (change: Change, session: mongoose.ClientSession) => {
  const row = await DocumentModel.findOne({ _id: oid(change.documentId), companyId: oid(change.companyId), deletedAt: null }).select(FIELDS).session(session).lean<Row | null>();
  return row ? stateOf(row) : null;
};

async function applyChange(change: Change): Promise<void> {
  const companyId = oid(change.companyId);
  await transaction(async (session) => {
    const now = await loadState(change, session);
    if (!now || !sameState(now, change.before)) throw new Error(`« ${change.before.name} » changed during the run`);
    const merged = await DocumentModel.updateMany({ _id: { $in: change.merged.map((row) => oid(row.id)) }, companyId, deletedAt: null }, { $set: { deletedAt: new Date() } }, { session, timestamps: false });
    if (merged.modifiedCount !== change.merged.length) throw new Error(`a copy of « ${change.before.name} » changed during the run`);
    await writeState(change, change.after, session);
    for (const row of change.repointed) await StatementTemplate.updateOne({ _id: oid(row.templateId), companyId }, { $set: { sourceDocumentId: oid(change.documentId) } }, { session, timestamps: false });
  });
}

async function undoChange(change: Change): Promise<boolean> {
  const companyId = oid(change.companyId);
  let undone = false;
  await transaction(async (session) => {
    const now = await loadState(change, session);
    undone = Boolean(now && sameState(now, change.after));
    if (!undone) return;
    await writeState(change, change.before, session);
    await DocumentModel.updateMany({ _id: { $in: change.merged.map((row) => oid(row.id)) }, companyId }, { $set: { deletedAt: null } }, { session, timestamps: false });
    for (const row of change.repointed) await StatementTemplate.updateOne({ _id: oid(row.templateId), companyId }, { $set: { sourceDocumentId: oid(row.from) } }, { session, timestamps: false });
  });
  return undone;
}

export async function runStatementDocumentsMigration(options: { mode: Mode; backupPath?: string | null; rollbackReportPath?: string | null; dbHost: string; reportDir?: string }): Promise<{ report: StatementDocumentsReport; reportPath: string }> {
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  await fs.mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const report: StatementDocumentsReport = { migration: MIGRATION_NAME, mode: options.mode, dbHost: options.dbHost, at: new Date().toISOString(), changes: [], byHand: [], message: "" };
  const save = () => fs.writeFile(reportPath, JSON.stringify(report, null, 2));

  if (options.mode === "rollback") {
    const previous = JSON.parse(await fs.readFile(options.rollbackReportPath as string, "utf8")) as StatementDocumentsReport;
    for (const change of [...previous.changes].reverse()) {
      if (await undoChange(change)) report.changes.push(change);
      else report.byHand.push({ companyId: change.companyId, documentId: change.documentId, name: change.after.name, reason: "changed since the apply: not undone" });
    }
    report.message = `Rolled back ${report.changes.length} document(s); ${report.byHand.length} changed since and left as they are.`;
    await save();
    return { report, reportPath };
  }
  if (options.mode === "apply" && (!options.backupPath || !existsSync(options.backupPath))) throw new Error("--apply requires --backup-path <existing path> (run npm run export:mongodb-json first)");

  const companies = await Company.find({ deletedAt: null }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
  for (const company of companies) {
    for (const plan of [planStatements, planTemplates]) {
      for (const change of await plan(company._id, report.byHand)) {
        if (options.mode === "apply") {
          await applyChange(change);
          report.changes.push(change);
          await save(); // the report always holds what was written, even if a later document fails
        } else report.changes.push(change);
      }
    }
  }
  const merged = report.changes.reduce((sum, change) => sum + change.merged.length, 0);
  report.message = `${options.mode === "apply" ? "Tidied" : "Dry run: would tidy"} ${report.changes.length} document(s), ${merged} duplicate record(s) merged; ${report.byHand.length} case(s) to decide by hand.${options.mode === "apply" ? "" : " Nothing written."}`;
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
    const { report, reportPath } = await runStatementDocumentsMigration({ mode, backupPath: argValue(argv, "--backup-path"), rollbackReportPath, dbHost: host });
    for (const change of report.changes) {
      const versions = change.before.versionIds.length === change.after.versionIds.length ? "" : `, ${change.before.versionIds.length} → ${change.after.versionIds.length} version(s)`;
      console.log(`  ${change.before.name}${change.after.name === change.before.name ? "" : ` → ${change.after.name}`}: ${change.merged.length} copy(ies) merged${versions}`);
    }
    for (const row of report.byHand) console.log(`  BY HAND ${row.name}: ${row.reason}`);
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

if (process.argv[1] && /20261228-statement-documents/.test(process.argv[1])) void main();
