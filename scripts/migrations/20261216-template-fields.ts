/**
 * Test report v3 (I23, I8): two custom fields of the "Construction & waterproofing" template duplicated built-in
 * fields. For every company that has them:
 *   - quote "validity_days": its value becomes the quote's validityDays (the one the PDF, the e-mail and the signing
 *     page use), when it is a whole number of days between 1 and 365;
 *   - project "site_access_info": its text is added to the chantier's access notes (siteAddress.notes) unless they
 *     already contain it;
 * then both definitions are archived (hidden from forms; values stay stored on the records).
 * Test report v3 I7: the project "waterproofing_system" field is also shown as a column of the chantier list
 * (showInList), as the template now does for new companies.
 *
 * Safety protocol (same as 20261211-project-steps.ts):
 *   1. prints the target DB host; refuses a production host unless --i-know-this-is-production (human only),
 *   2. dry run by default; --apply writes (requires --backup-path <existing path>),
 *   3. idempotent (a second run finds nothing to change),
 *   4. writes a JSON report to exports/migrations/template-fields-<timestamp>.json,
 *   5. --rollback <report.json> puts every listed record and definition back as it was (unless it changed since).
 *
 *   npm run migrate:template-fields                                  # dry run (report only)
 *   npm run migrate:template-fields -- --apply --backup-path <dir>   # write
 *   npm run migrate:template-fields -- --rollback <report.json>      # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "template-fields";

type Mode = "dry-run" | "apply" | "rollback";
export type TemplateFieldChange =
  | { kind: "quote"; id: string; companyId: string; before: { validityDays: number | null }; after: { validityDays: number } }
  | { kind: "project"; id: string; companyId: string; before: { notes: string | null }; after: { notes: string } }
  | { kind: "definition"; id: string; companyId: string; key: string; before: { archivedAt: null }; after: { archivedAt: string } }
  | { kind: "listColumn"; id: string; companyId: string; key: string; before: { showInList: boolean }; after: { showInList: true } };
export type TemplateFieldsReport = {
  migration: typeof MIGRATION_NAME;
  mode: Mode;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  backupPath: string | null;
  counts: { definitions: number; quotes: number; projects: number };
  changes: TemplateFieldChange[];
  rollback?: { sourceReport: string; restored: number };
  message: string;
};

/** A whole number of days from 1 to 365, else null. */
export function validityFromField(value: unknown): number | null {
  const number = typeof value === "string" ? Number(value.replace(",", ".").trim()) : typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(number)) return null;
  const days = Math.round(number);
  return days >= 1 && days <= 365 ? days : null;
}

/** The access notes with the field's text added (null = nothing to add). */
export function notesWithAccess(notes: unknown, access: unknown): string | null {
  const text = typeof access === "string" ? access.trim() : "";
  if (!text) return null;
  const current = typeof notes === "string" ? notes.trim() : "";
  if (current.includes(text)) return null;
  return (current ? `${current}\n${text}` : text).slice(0, 1000);
}

export async function runTemplateFields(options: {
  mode: Mode;
  backupPath?: string | null;
  rollbackReportPath?: string | null;
  reportDir?: string;
  dbHost?: string;
  now?: Date;
}): Promise<{ report: TemplateFieldsReport; reportPath: string }> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  const started = Date.now();
  const now = options.now ?? new Date();
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  const quotes = db.collection("quotes");
  const projects = db.collection("projects");
  const definitions = db.collection("customfielddefinitions");
  const base = { migration: MIGRATION_NAME, mode: options.mode, startedAt: new Date(started).toISOString(), dbHost: options.dbHost ?? "unknown" } as const;
  const oid = (value: string) => new mongoose.Types.ObjectId(value);

  if (options.mode === "rollback") {
    if (!options.rollbackReportPath) throw new Error("--rollback requires a report file");
    const source = JSON.parse(await fs.readFile(options.rollbackReportPath, "utf8")) as TemplateFieldsReport;
    if (source.migration !== MIGRATION_NAME || source.mode !== "apply") throw new Error("--rollback needs the report of an --apply run of this migration");
    let restored = 0;
    for (const change of source.changes) {
      const filter = { _id: oid(change.id), companyId: oid(change.companyId) };
      const result =
        change.kind === "quote"
          ? await quotes.updateOne({ ...filter, validityDays: change.after.validityDays }, change.before.validityDays === null ? { $unset: { validityDays: "" } } : { $set: { validityDays: change.before.validityDays } })
          : change.kind === "project"
            ? await projects.updateOne({ ...filter, "siteAddress.notes": change.after.notes }, { $set: { "siteAddress.notes": change.before.notes } })
            : change.kind === "listColumn"
              ? await definitions.updateOne({ ...filter, showInList: true }, { $set: { showInList: change.before.showInList } })
              : await definitions.updateOne({ ...filter, archivedAt: new Date(change.after.archivedAt) }, { $set: { archivedAt: null } });
      restored += result.modifiedCount;
    }
    return finish({ ...base, durationMs: Date.now() - started, backupPath: source.backupPath, counts: { definitions: 0, quotes: 0, projects: 0 }, changes: [], rollback: { sourceReport: options.rollbackReportPath, restored }, message: `Rollback applied: ${restored} of ${source.changes.length} changes undone.` }, reportDir);
  }

  const apply = options.mode === "apply";
  if (apply) {
    if (!options.backupPath) throw new Error("--apply requires --backup-path <path> (run npm run export:mongodb-json first)");
    if (!existsSync(options.backupPath)) throw new Error(`Backup path does not exist: ${options.backupPath}`);
  }

  const changes: TemplateFieldChange[] = [];
  const counts = { definitions: 0, quotes: 0, projects: 0 };
  const targets = await definitions
    .find({ archivedAt: null, $or: [{ entity: "quote", key: "validity_days" }, { entity: "project", key: "site_access_info" }] })
    .project({ _id: 1, companyId: 1, entity: 1, key: 1 })
    .toArray();

  for (const definition of targets) {
    const companyId = definition.companyId as mongoose.Types.ObjectId;
    if (definition.entity === "quote") {
      for await (const quote of quotes.find({ companyId, "customFields.validity_days": { $exists: true } }, { projection: { _id: 1, validityDays: 1, "customFields.validity_days": 1 } })) {
        const days = validityFromField((quote.customFields as Record<string, unknown> | undefined)?.validity_days);
        const before = typeof quote.validityDays === "number" ? quote.validityDays : null;
        if (days === null || days === before) continue;
        if (apply) {
          const result = await quotes.updateOne({ _id: quote._id, companyId, validityDays: before === null ? { $exists: false } : before }, { $set: { validityDays: days } });
          if (result.modifiedCount !== 1) continue;
        }
        counts.quotes += 1;
        changes.push({ kind: "quote", id: String(quote._id), companyId: String(companyId), before: { validityDays: before }, after: { validityDays: days } });
      }
    } else {
      for await (const project of projects.find({ companyId, "customFields.site_access_info": { $exists: true } }, { projection: { _id: 1, "siteAddress.notes": 1, "customFields.site_access_info": 1 } })) {
        const before = typeof project.siteAddress?.notes === "string" ? (project.siteAddress.notes as string) : null;
        const after = notesWithAccess(before, (project.customFields as Record<string, unknown> | undefined)?.site_access_info);
        if (after === null) continue;
        if (apply) {
          const result = await projects.updateOne({ _id: project._id, companyId, "siteAddress.notes": before }, { $set: { "siteAddress.notes": after } });
          if (result.modifiedCount !== 1) continue;
        }
        counts.projects += 1;
        changes.push({ kind: "project", id: String(project._id), companyId: String(companyId), before: { notes: before }, after: { notes: after } });
      }
    }
    if (apply) {
      const result = await definitions.updateOne({ _id: definition._id, archivedAt: null }, { $set: { archivedAt: now } });
      if (result.modifiedCount !== 1) continue;
    }
    counts.definitions += 1;
    changes.push({ kind: "definition", id: String(definition._id), companyId: String(companyId), key: String(definition.key), before: { archivedAt: null }, after: { archivedAt: now.toISOString() } });
  }

  for (const definition of await definitions
    .find({ archivedAt: null, entity: "project", key: "waterproofing_system", showInList: { $ne: true } })
    .project({ _id: 1, companyId: 1, showInList: 1 })
    .toArray()) {
    if (apply) {
      const result = await definitions.updateOne({ _id: definition._id, showInList: { $ne: true } }, { $set: { showInList: true } });
      if (result.modifiedCount !== 1) continue;
    }
    counts.definitions += 1;
    changes.push({ kind: "listColumn", id: String(definition._id), companyId: String(definition.companyId), key: "waterproofing_system", before: { showInList: Boolean(definition.showInList) }, after: { showInList: true } });
  }

  return finish(
    {
      ...base,
      durationMs: Date.now() - started,
      backupPath: options.backupPath ?? null,
      counts,
      changes,
      message: apply ? "Applied." : "Dry run: nothing was written (the list shows what --apply would change).",
    },
    reportDir
  );
}

async function finish(report: TemplateFieldsReport, reportDir: string) {
  await fs.mkdir(reportDir, { recursive: true });
  const suffix = report.mode === "apply" ? "" : `-${report.mode}`;
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${report.startedAt.replace(/[:.]/g, "-")}${suffix}.json`);
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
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
    const { report, reportPath } = await runTemplateFields({ mode, backupPath: argValue(argv, "--backup-path"), rollbackReportPath, dbHost: host });
    for (const change of report.changes.slice(0, 100)) {
      const detail =
        change.kind === "quote"
          ? `validity ${change.before.validityDays ?? "-"} → ${change.after.validityDays} days`
          : change.kind === "project"
            ? "access notes completed"
            : change.kind === "listColumn"
              ? `definition ${change.key} shown in the list`
              : `definition ${change.key} archived`;
      console.log(`  ${change.kind} ${change.id}: ${detail}`);
    }
    console.log(`[${MIGRATION_NAME}] definitions ${report.counts.definitions} · quotes ${report.counts.quotes} · projects ${report.counts.projects} (${mode === "apply" ? "changed" : "would change"})`);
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

if (process.argv[1] && /20261216-template-fields\.ts$/.test(process.argv[1])) void main();
