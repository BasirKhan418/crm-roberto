/**
 * M01/B3: backfill `companyId` on legacy records (00-GROUND-RULES.md §9).
 *
 * Legacy records (clients, quotes, invoices, …) are owned by a user field. This script resolves the
 * owner's company and sets `companyId` where it is missing. Safety protocol:
 *   1. prints the target DB host; refuses a production host unless --i-know-this-is-production,
 *   2. dry run by default; --apply writes (requires --backup-path <existing path>),
 *   3. idempotent (only documents without companyId are touched),
 *   4. writes a JSON report to exports/migrations/backfill-company-id-<timestamp>.json,
 *   5. --rollback <report.json> undoes exactly what that report lists,
 *   6. run `npm run export:mongodb-json` (or mongodump) BEFORE --apply and pass its path.
 *
 *   npm run migrate:company-id                                   # dry run (report only)
 *   npm run migrate:company-id -- --apply --backup-path <dir>    # write
 *   npm run migrate:company-id -- --rollback <report.json>       # undo an apply
 *
 * Production detection: hosts listed in PRODUCTION_DB_HOSTS (comma separated) are production.
 * When PRODUCTION_DB_HOSTS is not set, EVERY non-local host is treated as production.
 *
 * Exit codes: 0 ok · 1 error/refused · 2 invoice/quote number conflicts need a human decision.
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import Counter from "@/db/models/Counter";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import { ensureSequenceAtLeast } from "@/db/repository/counter";
import { parseInvoiceNumber } from "@/lib/invoice-number";

export const MIGRATION_NAME = "backfill-company-id";
const BATCH_SIZE = 1000;
const ID_CHUNK_SIZE = 1000;

/** Raw collection names (Mongoose default plurals of the model names) and their owner field. */
export const LEGACY_COLLECTIONS = [
  { collection: "clients", ownerField: "user" },
  { collection: "suppliers", ownerField: "user" },
  { collection: "catalogues", ownerField: "user" }, // model "Catalogue" (db/models/Catelogue.ts)
  { collection: "notes", ownerField: "user" },
  { collection: "quotes", ownerField: "user" },
  { collection: "quotesequences", ownerField: "user" },
  { collection: "quotesignatures", ownerField: "userId" },
  { collection: "invoices", ownerField: "userId" },
  { collection: "payments", ownerField: "userId" },
  { collection: "reminderlogs", ownerField: "userId" },
  { collection: "remindersettings", ownerField: "userId" },
  { collection: "companyprofiles", ownerField: "user" },
  { collection: "stripeconnects", ownerField: "userId" },
  { collection: "interactions", ownerField: "user" },
  { collection: "clientattachments", ownerField: "user" },
  { collection: "activitylogs", ownerField: "user" }, // model "ActivityLog" (db/models/Activity.ts)
  { collection: "notifications", ownerField: "userId" },
] as const;

type ObjectId = mongoose.Types.ObjectId;
type Mode = "dry-run" | "apply" | "rollback";

export type CollectionCounts = { scanned: number; updated: number; alreadySet: number; orphans: number; conflicts: number };
export type Orphan = { collection: string; _id: string; owner: string | null; reason: "owner-missing" | "owner-has-no-company" | "no-owner" };
export type NumberConflict = {
  collection: "invoices" | "quotes";
  companyId: string;
  number: string;
  documents: Array<{ _id: string; owner: string | null; date: string | null; createdAt: string | null; companyIdAlreadySet: boolean }>;
};
export type CounterSeed = { companyId: string; key: string; previous: number | null; value: number };

export type BackfillReport = {
  migration: typeof MIGRATION_NAME;
  mode: Mode;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  backupPath: string | null;
  counts: Record<string, CollectionCounts>;
  orphans: Orphan[];
  numberConflicts: NumberConflict[];
  countersSeeded: CounterSeed[];
  indexes: { synced: boolean; skippedReason: string | null };
  /** Ids set by this apply, per collection, in chunks of 1000 (what --rollback unsets). */
  updatedIds: Record<string, string[][]>;
  /** Present on a rollback report. */
  rollback?: { sourceReport: string; unset: Record<string, number>; countersRestored: number };
  exitCode: 0 | 2;
  message: string;
};

// ── Safety ────────────────────────────────────────────────────────────────────

export function dbHostOf(uri: string): string {
  try {
    return new URL(uri.replace(/^mongodb(\+srv)?:\/\//, "http://")).host || "unknown";
  } catch {
    return "unknown";
  }
}

function isLocalHost(host: string, uri: string): boolean {
  const hostnames = host.split(",").map((part) => part.split(":")[0]);
  return !uri.startsWith("mongodb+srv://") && hostnames.every((name) => name === "localhost" || name === "127.0.0.1");
}

/** True when the URI targets production (see PRODUCTION_DB_HOSTS in the file header). */
export function isProductionUri(uri: string, productionHosts: string | undefined = process.env.PRODUCTION_DB_HOSTS): boolean {
  const host = dbHostOf(uri);
  const listed = (productionHosts || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (listed.length > 0) {
    return listed.some((entry) => uri.toLowerCase().includes(entry));
  }
  return !isLocalHost(host, uri);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

function asObjectId(value: unknown): ObjectId | null {
  if (value instanceof mongoose.Types.ObjectId) return value;
  if (typeof value === "string" && /^[a-f0-9]{24}$/i.test(value)) return new mongoose.Types.ObjectId(value);
  return null;
}

function isoOrNull(value: unknown): string | null {
  return value instanceof Date ? value.toISOString() : null;
}

const QUOTE_NUMBER_REGEX = /^DEV-(\d{4})-(\d+)$/i;

function parseQuoteNumber(value: unknown): { year: number; sequence: number } | null {
  if (typeof value !== "string") return null;
  const match = QUOTE_NUMBER_REGEX.exec(value.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const sequence = Number.parseInt(match[2], 10);
  return Number.isFinite(year) && Number.isFinite(sequence) && sequence > 0 ? { year, sequence } : null;
}

const MISSING_COMPANY = { $or: [{ companyId: { $exists: false } }, { companyId: null }] };

// ── Core ──────────────────────────────────────────────────────────────────────

export type RunOptions = {
  mode: Mode;
  /** Required for apply (an existing backup file or directory). */
  backupPath?: string | null;
  /** Required for rollback. */
  rollbackReportPath?: string | null;
  /** Where to write the report (default exports/migrations). */
  reportDir?: string;
  /** For the report only. */
  dbHost?: string;
};

export type RunResult = { report: BackfillReport; reportPath: string };

type Planned = { collection: string; ids: ObjectId[] };

export async function runBackfillCompanyId(options: RunOptions): Promise<RunResult> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  const started = Date.now();
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");

  if (options.mode === "rollback") {
    return rollback(options, reportDir, started);
  }

  if (options.mode === "apply") {
    if (!options.backupPath) throw new Error("--apply requires --backup-path <path> (run npm run export:mongodb-json first)");
    if (!existsSync(options.backupPath)) throw new Error(`Backup path does not exist: ${options.backupPath}`);
  }

  // 1. user → company map (users whose company exists)
  const companyIds = new Set<string>();
  for await (const company of db.collection("companies").find({}, { projection: { _id: 1 } })) {
    companyIds.add(String(company._id));
  }
  const companyByUser = new Map<string, ObjectId | null>();
  for await (const user of db.collection("users").find({}, { projection: { companyId: 1 } })) {
    const companyId = asObjectId(user.companyId);
    companyByUser.set(String(user._id), companyId && companyIds.has(String(companyId)) ? companyId : null);
  }

  const counts: Record<string, CollectionCounts> = {};
  const orphans: Orphan[] = [];
  const toUpdate = new Map<string, Map<string, ObjectId[]>>(); // collection → companyId → ids

  // 2. scan every legacy collection
  for (const { collection, ownerField } of LEGACY_COLLECTIONS) {
    const c: CollectionCounts = { scanned: 0, updated: 0, alreadySet: 0, orphans: 0, conflicts: 0 };
    counts[collection] = c;
    const byCompany = new Map<string, ObjectId[]>();
    toUpdate.set(collection, byCompany);

    for await (const doc of db.collection(collection).find({}, { projection: { _id: 1, companyId: 1, [ownerField]: 1 } })) {
      c.scanned += 1;
      if (asObjectId(doc.companyId)) {
        c.alreadySet += 1;
        continue;
      }
      const owner = asObjectId(doc[ownerField]);
      if (!owner) {
        c.orphans += 1;
        orphans.push({ collection, _id: String(doc._id), owner: null, reason: "no-owner" });
        continue;
      }
      if (!companyByUser.has(String(owner))) {
        c.orphans += 1;
        orphans.push({ collection, _id: String(doc._id), owner: String(owner), reason: "owner-missing" });
        continue;
      }
      const companyId = companyByUser.get(String(owner));
      if (!companyId) {
        c.orphans += 1;
        orphans.push({ collection, _id: String(doc._id), owner: String(owner), reason: "owner-has-no-company" });
        continue;
      }
      const list = byCompany.get(String(companyId)) ?? [];
      list.push(doc._id as ObjectId);
      byCompany.set(String(companyId), list);
    }
  }

  // 3. number conflicts: duplicates of (companyId, number) after the backfill
  const numberConflicts: NumberConflict[] = [];
  const excluded = new Map<string, Set<string>>(); // collection → ids not to update
  for (const spec of [
    { collection: "invoices" as const, ownerField: "userId", numberField: "invoiceNumber" },
    { collection: "quotes" as const, ownerField: "user", numberField: "quoteNumber" },
  ]) {
    const pending = new Map<string, string>(); // id → companyId (to be set)
    for (const [companyId, ids] of toUpdate.get(spec.collection) ?? []) {
      for (const id of ids) pending.set(String(id), companyId);
    }
    const groups = new Map<string, NumberConflict["documents"]>();
    const projection = { _id: 1, companyId: 1, [spec.ownerField]: 1, [spec.numberField]: 1, date: 1, createdAt: 1 };
    for await (const doc of db.collection(spec.collection).find({}, { projection })) {
      const alreadySet = asObjectId(doc.companyId);
      const companyId = alreadySet ? String(alreadySet) : pending.get(String(doc._id));
      const number = typeof doc[spec.numberField] === "string" ? (doc[spec.numberField] as string).trim() : "";
      if (!companyId || !number) continue;
      const key = `${companyId}|${number}`;
      const docs = groups.get(key) ?? [];
      docs.push({
        _id: String(doc._id),
        owner: doc[spec.ownerField] ? String(doc[spec.ownerField]) : null,
        date: isoOrNull(doc.date),
        createdAt: isoOrNull(doc.createdAt),
        companyIdAlreadySet: Boolean(alreadySet),
      });
      groups.set(key, docs);
    }
    const skip = new Set<string>();
    for (const [key, docs] of groups) {
      if (docs.length < 2) continue;
      const [companyId, number] = key.split("|");
      numberConflicts.push({ collection: spec.collection, companyId, number, documents: docs });
      for (const doc of docs) if (!doc.companyIdAlreadySet) skip.add(doc._id);
    }
    excluded.set(spec.collection, skip);
    if (skip.size > 0) {
      counts[spec.collection].conflicts = skip.size;
      for (const [companyId, ids] of toUpdate.get(spec.collection) ?? []) {
        toUpdate.get(spec.collection)!.set(
          companyId,
          ids.filter((id) => !skip.has(String(id)))
        );
      }
    }
  }

  // 4. apply
  const updatedIds: Record<string, string[][]> = {};
  const planned: Planned[] = [];
  for (const { collection } of LEGACY_COLLECTIONS) {
    let total = 0;
    const ids: ObjectId[] = [];
    for (const [companyId, list] of toUpdate.get(collection) ?? []) {
      total += list.length;
      ids.push(...list);
      if (options.mode !== "apply" || list.length === 0) continue;
      const companyObjectId = new mongoose.Types.ObjectId(companyId);
      for (const batch of chunk(list, BATCH_SIZE)) {
        await db.collection(collection).bulkWrite(
          batch.map((_id) => ({
            // Re-check "missing" in the filter so a concurrent write is never overwritten.
            updateOne: { filter: { _id, ...MISSING_COMPANY }, update: { $set: { companyId: companyObjectId } } },
          })),
          { ordered: false }
        );
      }
    }
    counts[collection].updated = total;
    planned.push({ collection, ids });
    if (options.mode === "apply" && ids.length > 0) {
      updatedIds[collection] = chunk(ids.map(String), ID_CHUNK_SIZE);
    }
  }

  // 5. counters: at least the highest existing number per company and year
  const countersSeeded = await seedCounters(options.mode === "apply", toUpdate);

  // 6. indexes (only when there are no conflicts)
  let indexes: BackfillReport["indexes"] = { synced: false, skippedReason: "dry run" };
  if (options.mode === "apply") {
    if (numberConflicts.length > 0) {
      indexes = { synced: false, skippedReason: "number conflicts (see numberConflicts)" };
    } else {
      await Invoice.syncIndexes();
      await Quote.syncIndexes();
      indexes = { synced: true, skippedReason: null };
    }
  }

  const exitCode: 0 | 2 = numberConflicts.length > 0 ? 2 : 0;
  const report: BackfillReport = {
    migration: MIGRATION_NAME,
    mode: options.mode,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dbHost: options.dbHost ?? "unknown",
    backupPath: options.backupPath ?? null,
    counts,
    orphans,
    numberConflicts,
    countersSeeded,
    indexes,
    updatedIds,
    exitCode,
    message:
      exitCode === 2
        ? "Number conflicts need a human decision. See report."
        : options.mode === "apply"
          ? "Backfill applied."
          : "Dry run: nothing was written.",
  };
  void planned;
  const reportPath = await writeReport(reportDir, report);
  return { report, reportPath };
}

/**
 * Max sequence per company and year for invoices (parseInvoiceNumber + invoiceNumberYear/Sequence)
 * and quotes (DEV-YYYY-NNN, quoteNumberYear/Sequence, QuoteSequence.lastCounter). Uses the company the
 * document has, or the one it gets in this run.
 */
async function seedCounters(apply: boolean, toUpdate: Map<string, Map<string, ObjectId[]>>): Promise<CounterSeed[]> {
  const db = mongoose.connection.db!;
  const pendingCompany = (collection: string) => {
    const map = new Map<string, string>();
    for (const [companyId, ids] of toUpdate.get(collection) ?? []) for (const id of ids) map.set(String(id), companyId);
    return map;
  };
  const maxima = new Map<string, number>(); // "companyId|key" → max
  const bump = (companyId: string, key: string, value: number) => {
    const id = `${companyId}|${key}`;
    if (value > (maxima.get(id) ?? 0)) maxima.set(id, value);
  };

  const invoicePending = pendingCompany("invoices");
  for await (const doc of db
    .collection("invoices")
    .find({}, { projection: { companyId: 1, invoiceNumber: 1, invoiceNumberYear: 1, invoiceNumberSequence: 1 } })) {
    const companyId = asObjectId(doc.companyId) ? String(doc.companyId) : invoicePending.get(String(doc._id));
    if (!companyId) continue;
    const parsed = parseInvoiceNumber(typeof doc.invoiceNumber === "string" ? doc.invoiceNumber : null);
    if (parsed) bump(companyId, `invoice:${parsed.year}`, parsed.sequence);
    if (typeof doc.invoiceNumberYear === "number" && typeof doc.invoiceNumberSequence === "number") {
      bump(companyId, `invoice:${doc.invoiceNumberYear}`, doc.invoiceNumberSequence);
    }
  }

  const quotePending = pendingCompany("quotes");
  for await (const doc of db
    .collection("quotes")
    .find({}, { projection: { companyId: 1, quoteNumber: 1, quoteNumberYear: 1, quoteNumberSequence: 1 } })) {
    const companyId = asObjectId(doc.companyId) ? String(doc.companyId) : quotePending.get(String(doc._id));
    if (!companyId) continue;
    const parsed = parseQuoteNumber(doc.quoteNumber);
    if (parsed) bump(companyId, `quote:${parsed.year}`, parsed.sequence);
    if (typeof doc.quoteNumberYear === "number" && typeof doc.quoteNumberSequence === "number") {
      bump(companyId, `quote:${doc.quoteNumberYear}`, doc.quoteNumberSequence);
    }
  }

  const sequencePending = pendingCompany("quotesequences");
  for await (const doc of db.collection("quotesequences").find({}, { projection: { companyId: 1, year: 1, lastCounter: 1 } })) {
    const companyId = asObjectId(doc.companyId) ? String(doc.companyId) : sequencePending.get(String(doc._id));
    if (!companyId || typeof doc.year !== "number" || typeof doc.lastCounter !== "number") continue;
    bump(companyId, `quote:${doc.year}`, doc.lastCounter);
  }

  const seeds: CounterSeed[] = [];
  for (const [id, value] of [...maxima.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const [companyId, key] = id.split("|");
    const existing = await Counter.findOne({ companyId: new mongoose.Types.ObjectId(companyId), key })
      .select("seq")
      .lean<{ seq?: number } | null>();
    const previous = existing ? existing.seq ?? 0 : null;
    if ((previous ?? 0) >= value) continue;
    if (apply) {
      await ensureSequenceAtLeast({ companyId, key, value });
    }
    seeds.push({ companyId, key, previous, value });
  }
  return seeds;
}

async function writeReport(reportDir: string, report: BackfillReport): Promise<string> {
  await fs.mkdir(reportDir, { recursive: true });
  const stamp = report.startedAt.replace(/[:.]/g, "-");
  const suffix = report.mode === "apply" ? "" : `-${report.mode}`;
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${stamp}${suffix}.json`);
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return reportPath;
}

async function rollback(options: RunOptions, reportDir: string, started: number): Promise<RunResult> {
  const db = mongoose.connection.db!;
  if (!options.rollbackReportPath) throw new Error("--rollback requires a report file");
  const source = JSON.parse(await fs.readFile(options.rollbackReportPath, "utf8")) as BackfillReport;
  if (source.migration !== MIGRATION_NAME || source.mode !== "apply") {
    throw new Error("--rollback needs the report of an --apply run of this migration");
  }

  const known = new Set<string>(LEGACY_COLLECTIONS.map((entry) => entry.collection));
  const unset: Record<string, number> = {};
  for (const [collection, chunks] of Object.entries(source.updatedIds ?? {})) {
    if (!known.has(collection)) throw new Error(`Unknown collection in report: ${collection}`);
    let total = 0;
    for (const ids of chunks) {
      const result = await db
        .collection(collection)
        .updateMany({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } }, { $unset: { companyId: "" } });
      total += result.modifiedCount;
    }
    unset[collection] = total;
  }

  let countersRestored = 0;
  for (const seed of source.countersSeeded ?? []) {
    const filter = { companyId: new mongoose.Types.ObjectId(seed.companyId), key: seed.key };
    if (seed.previous === null) {
      await Counter.deleteOne(filter);
    } else {
      await Counter.updateOne(filter, { $set: { seq: seed.previous } });
    }
    countersRestored += 1;
  }

  const report: BackfillReport = {
    migration: MIGRATION_NAME,
    mode: "rollback",
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dbHost: options.dbHost ?? "unknown",
    backupPath: source.backupPath,
    counts: {},
    orphans: [],
    numberConflicts: [],
    countersSeeded: [],
    indexes: { synced: false, skippedReason: "rollback" },
    updatedIds: {},
    rollback: { sourceReport: options.rollbackReportPath, unset, countersRestored },
    exitCode: 0,
    message: "Rollback applied. Counters were restored to their previous values (new indexes are kept; they are partial and harmless).",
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
  const uri = process.env.MONGO_URI ?? "";
  if (!uri) {
    console.error("MONGO_URI is not set in .env or .env.local");
    process.exit(1);
  }
  const host = dbHostOf(uri);
  const apply = argv.includes("--apply");
  const rollbackReportPath = argValue(argv, "--rollback");
  const mode: Mode = rollbackReportPath ? "rollback" : apply ? "apply" : "dry-run";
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
    const { report, reportPath } = await runBackfillCompanyId({
      mode,
      backupPath: argValue(argv, "--backup-path"),
      rollbackReportPath,
      dbHost: host,
    });
    for (const [collection, c] of Object.entries(report.counts)) {
      console.log(
        `  ${collection.padEnd(18)} scanned ${c.scanned} · ${mode === "apply" ? "updated" : "would update"} ${c.updated} · already set ${c.alreadySet} · orphans ${c.orphans} · conflicts ${c.conflicts}`
      );
    }
    if (report.rollback) console.log("  rollback:", JSON.stringify(report.rollback.unset), `counters restored ${report.rollback.countersRestored}`);
    console.log(`  orphans: ${report.orphans.length} · number conflicts: ${report.numberConflicts.length} · counters: ${report.countersSeeded.length}`);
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

const invokedDirectly = process.argv[1] && /20261130-backfill-company-id\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
