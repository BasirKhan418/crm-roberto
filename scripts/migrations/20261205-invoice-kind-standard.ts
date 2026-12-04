/**
 * M07/B1: make the M07 defaults explicit on existing records (00-GROUND-RULES.md §9).
 *   - invoices without invoiceKind            → invoiceKind "standard" (readers already treat missing = standard);
 *   - work items without originalContractQuantity (missing or null) → = contractQuantity (no amendment exists before
 *     M07, so the current quantity IS the accepted quote's quantity);
 *   - work items without source               → "quote" (amendment-born items only exist from M07 on).
 * Safety protocol:
 *   1. prints the target DB host; refuses a production host unless --i-know-this-is-production,
 *   2. dry run by default; --apply writes (requires --backup-path <existing path>),
 *   3. idempotent (only documents still missing the field are touched),
 *   4. writes a JSON report to exports/migrations/invoice-kind-standard-<timestamp>.json,
 *   5. --rollback <report.json> undoes exactly what that report lists (field missing → unset, null → null again),
 *   6. run `npm run export:mongodb-json` (or mongodump) BEFORE --apply and pass its path.
 *
 *   npm run migrate:invoice-kind                                   # dry run (report only)
 *   npm run migrate:invoice-kind -- --apply --backup-path <dir>    # write
 *   npm run migrate:invoice-kind -- --rollback <report.json>       # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "invoice-kind-standard";
const ID_CHUNK_SIZE = 1000;

type Mode = "dry-run" | "apply" | "rollback";
type ObjectId = mongoose.Types.ObjectId;

/** One change set: the ids changed, split by the previous state of the field (missing or null). */
export type ChangeSet = { missing: string[][]; null: string[][] };

export type InvoiceKindReport = {
  migration: typeof MIGRATION_NAME;
  mode: Mode;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  backupPath: string | null;
  counts: {
    invoices: { scanned: number; updated: number; alreadySet: number };
    workItemOriginalQuantity: { scanned: number; updated: number; alreadySet: number };
    workItemSource: { scanned: number; updated: number; alreadySet: number };
  };
  changes: {
    invoiceKind: ChangeSet;
    workItemOriginalQuantity: ChangeSet;
    workItemSource: ChangeSet;
  };
  rollback?: { sourceReport: string; restored: Record<string, number> };
  message: string;
};

export type RunOptions = {
  mode: Mode;
  backupPath?: string | null;
  rollbackReportPath?: string | null;
  reportDir?: string;
  dbHost?: string;
};

export type RunResult = { report: InvoiceKindReport; reportPath: string };

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

const emptyChange = (): ChangeSet => ({ missing: [], null: [] });
const oids = (ids: string[]) => ids.map((id) => new mongoose.Types.ObjectId(id));

/** Ids where `field` is missing and where it is null (in that order). `extra` narrows the scan. */
async function findTargets(collection: string, field: string, extra: Record<string, unknown> = {}) {
  const db = mongoose.connection.db!;
  const missing: ObjectId[] = [];
  const nulls: ObjectId[] = [];
  for await (const doc of db.collection(collection).find({ ...extra, [field]: null }, { projection: { _id: 1, [field]: 1 } })) {
    if (Object.prototype.hasOwnProperty.call(doc, field)) nulls.push(doc._id as ObjectId);
    else missing.push(doc._id as ObjectId);
  }
  return { missing, nulls };
}

export async function runInvoiceKindStandard(options: RunOptions): Promise<RunResult> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  const started = Date.now();
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");

  if (options.mode === "rollback") return rollback(options, reportDir, started);
  if (options.mode === "apply") {
    if (!options.backupPath) throw new Error("--apply requires --backup-path <path> (run npm run export:mongodb-json first)");
    if (!existsSync(options.backupPath)) throw new Error(`Backup path does not exist: ${options.backupPath}`);
  }
  const apply = options.mode === "apply";

  // 1. invoices.invoiceKind
  const invoiceTargets = await findTargets("invoices", "invoiceKind");
  const invoiceTotal = await db.collection("invoices").countDocuments({});
  if (apply) {
    for (const ids of chunk([...invoiceTargets.missing, ...invoiceTargets.nulls], ID_CHUNK_SIZE)) {
      await db.collection("invoices").updateMany({ _id: { $in: ids }, invoiceKind: null }, { $set: { invoiceKind: "standard" } });
    }
  }

  // 2. workitems.originalContractQuantity = contractQuantity (pipeline update reads the document's own value)
  const quantityTargets = await findTargets("workitems", "originalContractQuantity");
  const workItemTotal = await db.collection("workitems").countDocuments({});
  if (apply) {
    for (const ids of chunk([...quantityTargets.missing, ...quantityTargets.nulls], ID_CHUNK_SIZE)) {
      await db
        .collection("workitems")
        .updateMany({ _id: { $in: ids }, originalContractQuantity: null }, [
          { $set: { originalContractQuantity: { $ifNull: ["$contractQuantity", 0] } } },
        ]);
    }
  }

  // 3. workitems.source = "quote" (only items that did not come from an amendment)
  const sourceTargets = await findTargets("workitems", "source", { sourceAmendmentId: null });
  if (apply) {
    for (const ids of chunk([...sourceTargets.missing, ...sourceTargets.nulls], ID_CHUNK_SIZE)) {
      await db.collection("workitems").updateMany({ _id: { $in: ids }, source: null }, { $set: { source: "quote" } });
    }
  }

  const toChange = (targets: { missing: ObjectId[]; nulls: ObjectId[] }): ChangeSet =>
    apply
      ? { missing: chunk(targets.missing.map(String), ID_CHUNK_SIZE), null: chunk(targets.nulls.map(String), ID_CHUNK_SIZE) }
      : emptyChange();
  const count = (targets: { missing: ObjectId[]; nulls: ObjectId[] }, total: number) => {
    const pending = targets.missing.length + targets.nulls.length;
    return { scanned: total, updated: pending, alreadySet: total - pending };
  };

  const report: InvoiceKindReport = {
    migration: MIGRATION_NAME,
    mode: options.mode,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dbHost: options.dbHost ?? "unknown",
    backupPath: options.backupPath ?? null,
    counts: {
      invoices: count(invoiceTargets, invoiceTotal),
      workItemOriginalQuantity: count(quantityTargets, workItemTotal),
      workItemSource: count(sourceTargets, workItemTotal),
    },
    changes: {
      invoiceKind: toChange(invoiceTargets),
      workItemOriginalQuantity: toChange(quantityTargets),
      workItemSource: toChange(sourceTargets),
    },
    message: apply ? "Applied." : "Dry run: nothing was written (counts show what --apply would update).",
  };
  const reportPath = await writeReport(reportDir, report);
  return { report, reportPath };
}

async function writeReport(reportDir: string, report: InvoiceKindReport): Promise<string> {
  await fs.mkdir(reportDir, { recursive: true });
  const stamp = report.startedAt.replace(/[:.]/g, "-");
  const suffix = report.mode === "apply" ? "" : `-${report.mode}`;
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${stamp}${suffix}.json`);
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return reportPath;
}

const ROLLBACK_TARGETS = {
  invoiceKind: { collection: "invoices", field: "invoiceKind" },
  workItemOriginalQuantity: { collection: "workitems", field: "originalContractQuantity" },
  workItemSource: { collection: "workitems", field: "source" },
} as const;

async function rollback(options: RunOptions, reportDir: string, started: number): Promise<RunResult> {
  const db = mongoose.connection.db!;
  if (!options.rollbackReportPath) throw new Error("--rollback requires a report file");
  const source = JSON.parse(await fs.readFile(options.rollbackReportPath, "utf8")) as InvoiceKindReport;
  if (source.migration !== MIGRATION_NAME || source.mode !== "apply") {
    throw new Error("--rollback needs the report of an --apply run of this migration");
  }

  const restored: Record<string, number> = {};
  for (const [name, target] of Object.entries(ROLLBACK_TARGETS) as Array<[keyof typeof ROLLBACK_TARGETS, (typeof ROLLBACK_TARGETS)[keyof typeof ROLLBACK_TARGETS]]>) {
    const change = source.changes?.[name] ?? emptyChange();
    let total = 0;
    for (const ids of change.missing) {
      const result = await db.collection(target.collection).updateMany({ _id: { $in: oids(ids) } }, { $unset: { [target.field]: "" } });
      total += result.modifiedCount;
    }
    for (const ids of change.null) {
      const result = await db.collection(target.collection).updateMany({ _id: { $in: oids(ids) } }, { $set: { [target.field]: null } });
      total += result.modifiedCount;
    }
    restored[name] = total;
  }

  const report: InvoiceKindReport = {
    migration: MIGRATION_NAME,
    mode: "rollback",
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dbHost: options.dbHost ?? "unknown",
    backupPath: source.backupPath,
    counts: {
      invoices: { scanned: 0, updated: 0, alreadySet: 0 },
      workItemOriginalQuantity: { scanned: 0, updated: 0, alreadySet: 0 },
      workItemSource: { scanned: 0, updated: 0, alreadySet: 0 },
    },
    changes: { invoiceKind: emptyChange(), workItemOriginalQuantity: emptyChange(), workItemSource: emptyChange() },
    rollback: { sourceReport: options.rollbackReportPath, restored },
    message: "Rollback applied: every field listed in the source report is back to its previous state (missing or null).",
  };
  const reportPath = await writeReport(reportDir, report);
  return { report, reportPath };
}

// ── CLI ───────────────────────────────────────────────────────────────────────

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
    console.error(
      `[${MIGRATION_NAME}] Refusing to run against a production host (${host}). ` +
        "Set PRODUCTION_DB_HOSTS to the real production host(s) to unlock staging/local, or pass --i-know-this-is-production."
    );
    process.exit(1);
  }

  await mongoose.connect(uri);
  try {
    const { report, reportPath } = await runInvoiceKindStandard({
      mode,
      backupPath: argValue(argv, "--backup-path"),
      rollbackReportPath,
      dbHost: host,
    });
    for (const [name, c] of Object.entries(report.counts)) {
      console.log(`  ${name.padEnd(26)} scanned ${c.scanned} · ${mode === "apply" ? "updated" : "would update"} ${c.updated} · already set ${c.alreadySet}`);
    }
    if (report.rollback) console.log("  rollback:", JSON.stringify(report.rollback.restored));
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

const invokedDirectly = process.argv[1] && /20261205-invoice-kind-standard\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
