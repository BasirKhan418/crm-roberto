/**
 * M10/B2: close the M01 transition (00-GROUND-RULES.md §9, M10-D2).
 *   1. verify: no legacy record without an ObjectId companyId (the M01 list of LEGACY_COLLECTIONS) and no duplicate
 *      (companyId, invoiceNumber) / (companyId, quoteNumber). Either problem → exit 2, NOTHING is changed
 *      ("run backfill first or resolve orphans");
 *   2. apply: drop the per-user unique indexes `unique_user_invoice_number`, `unique_user_quote_number`,
 *      `unique_user_invoice_number_sequence`, `unique_user_quote_number_sequence` (full key/options kept in the report),
 *      create the NON-partial uniques `unique_company_invoice_number_v2` { companyId, invoiceNumber } and
 *      `unique_company_quote_number_v2` { companyId, quoteNumber }, then drop the partial `unique_company_*` ones
 *      (MongoDB 8 lets the partial and the non-partial unique on the same key coexist, so this order is safe);
 *   3. rollback (--rollback <apply report>): recreates exactly the dropped indexes from the report, then drops the
 *      _v2 indexes this apply created.
 * Safety protocol:
 *   - prints the target DB host; refuses a production host unless --i-know-this-is-production,
 *   - dry run by default; --apply writes (requires --backup-path <existing path>),
 *   - idempotent (a second apply finds nothing to drop or create),
 *   - writes a JSON report to exports/migrations/finalize-company-scope-<timestamp>.json.
 * Run it only after `npm run migrate:company-id` reports 0 orphans and 0 number conflicts on the SAME database.
 *
 *   npm run migrate:finalize-company-scope                                   # dry run (report only)
 *   npm run migrate:finalize-company-scope -- --apply --backup-path <dir>    # write
 *   npm run migrate:finalize-company-scope -- --rollback <report.json>       # undo an apply
 *
 * Exit codes: 0 ok · 1 error/refused · 2 records without companyId or duplicate numbers (nothing changed).
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import { dbHostOf, isProductionUri, LEGACY_COLLECTIONS } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "finalize-company-scope";
const SAMPLE_IDS = 100;

type Mode = "dry-run" | "apply" | "rollback";

/** One listIndexes() entry, as MongoDB returns it (key, name, v, unique, partialFilterExpression, …). */
export type IndexSpec = { name: string; key: Record<string, unknown> } & Record<string, unknown>;

export type IndexTarget = { collection: "invoices" | "quotes"; name: string };

/** Indexes the apply drops, in this order (M10-D2). The partial ones go last, after the _v2 exist. */
export const PER_USER_INDEXES: IndexTarget[] = [
  { collection: "invoices", name: "unique_user_invoice_number" },
  { collection: "invoices", name: "unique_user_invoice_number_sequence" },
  { collection: "quotes", name: "unique_user_quote_number" },
  { collection: "quotes", name: "unique_user_quote_number_sequence" },
];
export const PARTIAL_COMPANY_INDEXES: IndexTarget[] = [
  { collection: "invoices", name: "unique_company_invoice_number" },
  { collection: "quotes", name: "unique_company_quote_number" },
];
export const V2_INDEXES: Array<IndexTarget & { key: Record<string, 1> }> = [
  { collection: "invoices", name: "unique_company_invoice_number_v2", key: { companyId: 1, invoiceNumber: 1 } },
  { collection: "quotes", name: "unique_company_quote_number_v2", key: { companyId: 1, quoteNumber: 1 } },
];

const NUMBER_FIELDS = [
  { collection: "invoices" as const, field: "invoiceNumber" },
  { collection: "quotes" as const, field: "quoteNumber" },
];

export type MissingCompany = { count: number; sampleIds: string[] };
export type DuplicateNumber = { collection: "invoices" | "quotes"; companyId: string | null; number: string | null; ids: string[] };

export type FinalizeReport = {
  migration: typeof MIGRATION_NAME;
  mode: Mode;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  backupPath: string | null;
  verification: {
    /** Per legacy collection: records whose companyId is missing, null or not an ObjectId. */
    missingCompanyId: Record<string, MissingCompany>;
    totalMissingCompanyId: number;
    duplicateNumbers: DuplicateNumber[];
  };
  /** What an apply drops / creates on this database right now (a dry run stops here). */
  plan: { drop: IndexTarget[]; create: IndexTarget[] };
  /** listIndexes() of invoices and quotes before this run. */
  indexesBefore: Record<string, IndexSpec[]>;
  /** Full listIndexes() specs of every index this apply dropped (what --rollback recreates), in drop order. */
  droppedIndexes: Array<{ collection: string; spec: IndexSpec }>;
  /** Indexes this apply created (what --rollback drops). */
  createdIndexes: Array<{ collection: string; name: string; key: Record<string, unknown>; options: Record<string, unknown> }>;
  rollback?: { sourceReport: string; recreated: string[]; dropped: string[] };
  exitCode: 0 | 2;
  message: string;
};

export type RunOptions = {
  mode: Mode;
  backupPath?: string | null;
  rollbackReportPath?: string | null;
  reportDir?: string;
  dbHost?: string;
};

export type RunResult = { report: FinalizeReport; reportPath: string };

// ── Safety ────────────────────────────────────────────────────────────────────

/** Null when the target may be used; otherwise the refusal message (production host without the explicit flag). */
export function productionGuard(uri: string, argv: string[], productionHosts: string | undefined = process.env.PRODUCTION_DB_HOSTS): string | null {
  if (!isProductionUri(uri, productionHosts) || argv.includes("--i-know-this-is-production")) return null;
  return (
    `Refusing to run against a production host (${dbHostOf(uri)}). ` +
    "Set PRODUCTION_DB_HOSTS to the real production host(s) to unlock staging/local, or pass --i-know-this-is-production."
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function db() {
  const handle = mongoose.connection.db;
  if (!handle) throw new Error("Database connection is not ready");
  return handle;
}

/** listIndexes() of a collection; [] when the collection does not exist. */
export async function listIndexSpecs(collection: string): Promise<IndexSpec[]> {
  const exists = (await db().listCollections({ name: collection }, { nameOnly: true }).toArray()).length > 0;
  if (!exists) return [];
  return (await db().collection(collection).listIndexes().toArray()) as IndexSpec[];
}

const NOT_AN_OBJECT_ID = { companyId: { $not: { $type: "objectId" } } };

async function verify(): Promise<FinalizeReport["verification"]> {
  const missingCompanyId: Record<string, MissingCompany> = {};
  let totalMissingCompanyId = 0;
  for (const { collection } of LEGACY_COLLECTIONS) {
    const count = await db().collection(collection).countDocuments(NOT_AN_OBJECT_ID);
    if (count === 0) continue;
    const sample = await db()
      .collection(collection)
      .find(NOT_AN_OBJECT_ID, { projection: { _id: 1 } })
      .sort({ _id: 1 })
      .limit(SAMPLE_IDS)
      .toArray();
    missingCompanyId[collection] = { count, sampleIds: sample.map((doc) => String(doc._id)) };
    totalMissingCompanyId += count;
  }

  const duplicateNumbers: DuplicateNumber[] = [];
  for (const { collection, field } of NUMBER_FIELDS) {
    const groups = await db()
      .collection(collection)
      .aggregate<{ _id: { companyId: unknown; number: unknown }; ids: unknown[]; count: number }>(
        [
          { $group: { _id: { companyId: "$companyId", number: `$${field}` }, ids: { $push: "$_id" }, count: { $sum: 1 } } },
          { $match: { count: { $gt: 1 } } },
          { $sort: { "_id.companyId": 1, "_id.number": 1 } },
        ],
        { allowDiskUse: true }
      )
      .toArray();
    for (const group of groups) {
      duplicateNumbers.push({
        collection,
        companyId: group._id.companyId == null ? null : String(group._id.companyId),
        number: group._id.number == null ? null : String(group._id.number),
        ids: group.ids.map(String).sort(),
      });
    }
  }
  return { missingCompanyId, totalMissingCompanyId, duplicateNumbers };
}

function plan(indexesBefore: Record<string, IndexSpec[]>): FinalizeReport["plan"] {
  const has = (target: IndexTarget) => (indexesBefore[target.collection] ?? []).some((spec) => spec.name === target.name);
  return {
    drop: [...PER_USER_INDEXES, ...PARTIAL_COMPANY_INDEXES].filter(has),
    create: V2_INDEXES.filter((target) => !has(target)).map(({ collection, name }) => ({ collection, name })),
  };
}

/** createIndex options that reproduce a listIndexes() spec exactly (everything except key, v and ns). */
export function optionsFromSpec(spec: IndexSpec): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(spec)) {
    if (field === "key" || field === "v" || field === "ns") continue;
    options[field] = value;
  }
  return options;
}

async function writeReport(reportDir: string, report: FinalizeReport): Promise<string> {
  await fs.mkdir(reportDir, { recursive: true });
  const stamp = report.startedAt.replace(/[:.]/g, "-");
  const suffix = report.mode === "apply" ? "" : `-${report.mode}`;
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${stamp}${suffix}.json`);
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return reportPath;
}

// ── Core ──────────────────────────────────────────────────────────────────────

export async function runFinalizeCompanyScope(options: RunOptions): Promise<RunResult> {
  db();
  const started = Date.now();
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");

  if (options.mode === "rollback") return rollback(options, reportDir, started);
  if (options.mode === "apply") {
    if (!options.backupPath) throw new Error("--apply requires --backup-path <path> (run npm run backup:json first)");
    if (!existsSync(options.backupPath)) throw new Error(`Backup path does not exist: ${options.backupPath}`);
  }

  const indexesBefore: Record<string, IndexSpec[]> = {
    invoices: await listIndexSpecs("invoices"),
    quotes: await listIndexSpecs("quotes"),
  };
  const verification = await verify();
  const planned = plan(indexesBefore);
  const blocked = verification.totalMissingCompanyId > 0 || verification.duplicateNumbers.length > 0;

  const droppedIndexes: FinalizeReport["droppedIndexes"] = [];
  const createdIndexes: FinalizeReport["createdIndexes"] = [];
  if (options.mode === "apply" && !blocked) {
    const specOf = (target: IndexTarget) => indexesBefore[target.collection].find((spec) => spec.name === target.name);
    const dropIfPresent = async (target: IndexTarget) => {
      const spec = specOf(target);
      if (!spec) return;
      await db().collection(target.collection).dropIndex(target.name);
      droppedIndexes.push({ collection: target.collection, spec });
    };

    for (const target of PER_USER_INDEXES) await dropIfPresent(target);
    for (const target of V2_INDEXES) {
      if (specOf(target)) continue;
      const indexOptions = { unique: true, name: target.name };
      await db().collection(target.collection).createIndex(target.key, indexOptions);
      createdIndexes.push({ collection: target.collection, name: target.name, key: target.key, options: indexOptions });
    }
    for (const target of PARTIAL_COMPANY_INDEXES) await dropIfPresent(target);
  }

  const exitCode: 0 | 2 = blocked ? 2 : 0;
  const report: FinalizeReport = {
    migration: MIGRATION_NAME,
    mode: options.mode,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dbHost: options.dbHost ?? "unknown",
    backupPath: options.backupPath ?? null,
    verification,
    plan: planned,
    indexesBefore,
    droppedIndexes,
    createdIndexes,
    exitCode,
    message: blocked
      ? "Nothing changed: records without companyId or duplicate numbers exist. Run the backfill first (npm run migrate:company-id) or resolve the orphans/duplicates listed in this report."
      : options.mode === "apply"
        ? droppedIndexes.length + createdIndexes.length === 0
          ? "Already applied: nothing to drop or create."
          : "Applied."
        : "Dry run: nothing was written (plan shows what --apply would drop and create).",
  };
  const reportPath = await writeReport(reportDir, report);
  return { report, reportPath };
}

async function rollback(options: RunOptions, reportDir: string, started: number): Promise<RunResult> {
  if (!options.rollbackReportPath) throw new Error("--rollback requires a report file");
  const source = JSON.parse(await fs.readFile(options.rollbackReportPath, "utf8")) as FinalizeReport;
  if (source.migration !== MIGRATION_NAME || source.mode !== "apply") {
    throw new Error("--rollback needs the report of an --apply run of this migration");
  }

  const known = new Set(["invoices", "quotes"]);
  const recreated: string[] = [];
  const dropped: string[] = [];
  // 1. recreate the dropped indexes with their exact key and options (the partial and the _v2 may coexist).
  for (const { collection, spec } of source.droppedIndexes ?? []) {
    if (!known.has(collection)) throw new Error(`Unknown collection in report: ${collection}`);
    const existing = await listIndexSpecs(collection);
    if (existing.some((index) => index.name === spec.name)) continue;
    await db().collection(collection).createIndex(spec.key as Record<string, 1 | -1>, optionsFromSpec(spec));
    recreated.push(`${collection}.${spec.name}`);
  }
  // 2. drop the _v2 indexes the apply created.
  for (const { collection, name } of source.createdIndexes ?? []) {
    if (!known.has(collection)) throw new Error(`Unknown collection in report: ${collection}`);
    const existing = await listIndexSpecs(collection);
    if (!existing.some((index) => index.name === name)) continue;
    await db().collection(collection).dropIndex(name);
    dropped.push(`${collection}.${name}`);
  }

  const report: FinalizeReport = {
    migration: MIGRATION_NAME,
    mode: "rollback",
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dbHost: options.dbHost ?? "unknown",
    backupPath: source.backupPath,
    verification: { missingCompanyId: {}, totalMissingCompanyId: 0, duplicateNumbers: [] },
    plan: { drop: [], create: [] },
    indexesBefore: { invoices: [], quotes: [] },
    droppedIndexes: [],
    createdIndexes: [],
    rollback: { sourceReport: options.rollbackReportPath, recreated, dropped },
    exitCode: 0,
    message:
      "Rollback applied: the dropped indexes are back with their exact key/options and the _v2 indexes are gone. " +
      "Deploy the pre-M10 code (or set LEGACY_SCOPE_FALLBACK=\"true\") only if records without companyId must be readable again.",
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

  const refusal = productionGuard(uri, argv);
  if (refusal) {
    console.error(`[${MIGRATION_NAME}] ${refusal}`);
    process.exit(1);
  }

  await mongoose.connect(uri);
  try {
    const { report, reportPath } = await runFinalizeCompanyScope({
      mode,
      backupPath: argValue(argv, "--backup-path"),
      rollbackReportPath,
      dbHost: host,
    });
    for (const [collection, missing] of Object.entries(report.verification.missingCompanyId)) {
      console.log(`  missing companyId  ${collection.padEnd(18)} ${missing.count} (first ids: ${missing.sampleIds.slice(0, 5).join(", ")})`);
    }
    for (const duplicate of report.verification.duplicateNumbers) {
      console.log(`  duplicate number   ${duplicate.collection} company ${duplicate.companyId} ${duplicate.number}: ${duplicate.ids.join(", ")}`);
    }
    if (mode !== "rollback") {
      console.log(`  plan: drop ${report.plan.drop.map((t) => `${t.collection}.${t.name}`).join(", ") || "-"}`);
      console.log(`        create ${report.plan.create.map((t) => `${t.collection}.${t.name}`).join(", ") || "-"}`);
    }
    if (report.rollback) console.log("  rollback:", JSON.stringify({ recreated: report.rollback.recreated, dropped: report.rollback.dropped }));
    console.log(`[${MIGRATION_NAME}] ${report.message}`);
    console.log(`[${MIGRATION_NAME}] report: ${path.relative(process.cwd(), reportPath)}`);
    await mongoose.disconnect();
    process.exit(report.exitCode);
  } catch (error) {
    console.error(`[${MIGRATION_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /20261206-finalize-company-scope\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
