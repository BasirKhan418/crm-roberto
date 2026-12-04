/**
 * M10/B3: restore a JSON backup (scripts/export-mongodb-json.ts, ideally with --checksums) into an EMPTY database.
 *
 *   npm run restore:json -- --from <exportDir> --to-uri <MONGO_URI of an EMPTY target DB>
 *                           [--collections a,b] [--drop-target] [--i-know-this-is-production]
 *
 * - refuses a target that holds any document unless --drop-target (which DROPS the target database first);
 * - refuses a production host (PRODUCTION_DB_HOSTS, else every non-local host) unless --i-know-this-is-production;
 * - streams each <collection>.json (one EJSON document per line) and inserts in batches of 1000 (ordered: false);
 *   canonical exports (--checksums) are parsed type-exact (relaxed: false);
 * - indexes: a --checksums manifest carries every collection's listIndexes() → recreated EXACTLY (same names, keys
 *   and options, so a database migrated by 20261206-finalize-company-scope keeps its _v2 indexes). An older manifest
 *   without index specs → every model in db/models is imported and syncIndexes() builds the schema's indexes;
 * - verifies per collection: document count = manifest, checksum recomputed with lib/backup/checksum.ts = manifest;
 *   prints collection | expected | restored | checksum OK | ms and exits 1 on any mismatch;
 * - writes exports/restore-reports/restore-<timestamp>.json (rows, totals, durationMs).
 * A folder without manifest.json (e.g. the data/ folder of a company export ZIP) is accepted: every *.json file is
 * a collection, the expected count is the number of documents in the file and the checksum column says "n/a".
 */
import { createReadStream, existsSync, promises as fs } from "fs";
import path from "path";
import readline from "readline";

import { EJSON } from "bson";
import dotenv from "dotenv";
import mongoose from "mongoose";

import { CANONICAL_READ_OPTIONS, checksumDocuments } from "@/lib/backup/checksum";
import { mongoHostWithoutCredentials } from "@/lib/backup/mongo-host";
import { isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

import type { ExportManifest, ManifestEntry } from "@/scripts/export-mongodb-json";

export const RESTORE_BATCH_SIZE = 1000;

export class RestoreRefusedError extends Error {}

export type RestoreRow = {
  collection: string;
  expected: number;
  restored: number;
  checksumExpected: string | null;
  checksumRestored: string | null;
  /** null when the manifest has no checksum for this collection. */
  checksumOk: boolean | null;
  insertErrors: number;
  ms: number;
};

export type RestoreReport = {
  tool: "restore-mongodb-json";
  startedAt: string;
  durationMs: number;
  from: string;
  sourceDatabase: string | null;
  sourceMongoHost: string | null;
  sourceExportedAt: string | null;
  targetHost: string;
  targetDatabase: string;
  dropTarget: boolean;
  indexes: { mode: "manifest" | "models"; created: number; errors: string[] };
  rows: RestoreRow[];
  totals: { collections: number; expectedDocuments: number; restoredDocuments: number; mismatches: number };
  ok: boolean;
  exitCode: 0 | 1;
};

export type RestoreOptions = {
  from: string;
  toUri: string;
  collections?: string[] | null;
  dropTarget?: boolean;
  allowProduction?: boolean;
  /** Default process.env.PRODUCTION_DB_HOSTS. */
  productionHosts?: string;
  /** Default exports/restore-reports. */
  reportDir?: string;
  log?: (line: string) => void;
};

export type RestoreResult = { report: RestoreReport; reportPath: string };

type Db = NonNullable<mongoose.Connection["db"]>;
type IndexSpec = Record<string, unknown> & { name?: string; key?: Record<string, unknown> };

async function readManifest(from: string): Promise<{ manifest: ExportManifest | null; entries: ManifestEntry[] }> {
  const manifestPath = path.join(from, "manifest.json");
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8")) as ExportManifest;
    if (!Array.isArray(manifest.collections)) throw new Error(`${manifestPath} has no "collections" list`);
    return { manifest, entries: manifest.collections };
  }
  // No manifest (e.g. the data/ folder of a company export): every <name>.json is a collection; counts from the file.
  const files = (await fs.readdir(from)).filter((file) => file.endsWith(".json")).sort();
  return { manifest: null, entries: files.map((file) => ({ name: file.slice(0, -".json".length), documents: -1, file })) };
}

/** Yields the documents of an export file: one EJSON document per line; falls back to a whole-file JSON array parse. */
async function* readDocuments(filePath: string, relaxed: boolean): AsyncGenerator<Record<string, unknown>> {
  const lines = readline.createInterface({ input: createReadStream(filePath, { encoding: "utf8" }), crlfDelay: Infinity });
  let yielded = 0;
  try {
    for await (const raw of lines) {
      let line = raw.trim();
      if (line === "" || line === "[" || line === "]") continue;
      if (line.endsWith(",")) line = line.slice(0, -1);
      let doc: Record<string, unknown>;
      try {
        doc = EJSON.parse(line, { relaxed }) as Record<string, unknown>;
      } catch (error) {
        if (yielded > 0) throw new Error(`${path.basename(filePath)}: invalid EJSON line after ${yielded} documents (${(error as Error).message})`);
        lines.close();
        // Pretty-printed array (not one document per line): parse the whole file.
        const all = EJSON.parse(await fs.readFile(filePath, "utf8"), { relaxed }) as unknown;
        if (!Array.isArray(all)) throw new Error(`${path.basename(filePath)} is not a JSON array of documents`);
        for (const item of all) yield item as Record<string, unknown>;
        return;
      }
      yielded += 1;
      yield doc;
    }
  } finally {
    lines.close();
  }
}

async function nonEmptyCollections(db: Db): Promise<string[]> {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((collection) => collection.name)
    .filter((name) => !name.startsWith("system."));
  const out: string[] = [];
  for (const name of names.sort()) {
    if ((await db.collection(name).countDocuments({}, { limit: 1 })) > 0) out.push(name);
  }
  return out;
}

async function insertAll(db: Db, collection: string, filePath: string, relaxed: boolean) {
  let batch: Record<string, unknown>[] = [];
  let inFile = 0;
  let insertErrors = 0;
  const flush = async () => {
    if (batch.length === 0) return;
    try {
      await db.collection(collection).insertMany(batch, { ordered: false });
    } catch (error) {
      const writeErrors = (error as { writeErrors?: unknown[] | Record<string, unknown> }).writeErrors;
      const count = Array.isArray(writeErrors) ? writeErrors.length : writeErrors ? Object.keys(writeErrors).length : batch.length;
      insertErrors += count;
    }
    batch = [];
  };
  for await (const doc of readDocuments(filePath, relaxed)) {
    batch.push(doc);
    inFile += 1;
    if (batch.length >= RESTORE_BATCH_SIZE) await flush();
  }
  await flush();
  return { inFile, insertErrors };
}

async function createIndexesFromManifest(db: Db, entries: ManifestEntry[], errors: string[]): Promise<number> {
  let created = 0;
  for (const entry of entries) {
    const specs = ((entry.indexes ?? []) as IndexSpec[])
      .filter((spec) => spec.name !== "_id_" && spec.key)
      .map((spec) => {
        const description: Record<string, unknown> = {};
        for (const [field, value] of Object.entries(spec)) if (field !== "v" && field !== "ns") description[field] = value;
        return description;
      });
    if (specs.length === 0) continue;
    try {
      await db.collection(entry.name).createIndexes(specs as unknown as Parameters<ReturnType<Db["collection"]>["createIndexes"]>[0]);
      created += specs.length;
    } catch (error) {
      errors.push(`${entry.name}: ${(error as Error).message}`);
    }
  }
  return created;
}

/** Imports every model file of db/models, then syncIndexes() each restored collection's model on the target. */
async function syncIndexesFromModels(connection: mongoose.Connection, restored: Set<string>, errors: string[]): Promise<number> {
  const modelsDir = path.join(process.cwd(), "db", "models");
  for (const file of (await fs.readdir(modelsDir)).filter((name) => /\.ts$/.test(name)).sort()) {
    await import(path.join(modelsDir, file));
  }
  let created = 0;
  for (const name of mongoose.modelNames().sort()) {
    const source = mongoose.model(name);
    const collectionName = source.collection.collectionName;
    if (!restored.has(collectionName)) continue;
    try {
      const target = connection.models[name] ?? connection.model(name, source.schema, collectionName);
      await target.syncIndexes();
      created += source.schema.indexes().length;
    } catch (error) {
      errors.push(`${collectionName} (${name}): ${(error as Error).message}`);
    }
  }
  return created;
}

export function formatRestoreTable(rows: RestoreRow[]): string {
  const header = ["collection", "expected", "restored", "checksum OK", "ms"];
  const body = rows.map((row) => [
    row.collection,
    String(row.expected),
    String(row.restored),
    row.checksumOk === null ? "n/a" : row.checksumOk ? "yes" : "NO",
    String(row.ms),
  ]);
  const widths = header.map((title, column) => Math.max(title.length, ...body.map((cells) => cells[column].length)));
  const line = (cells: string[]) => cells.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join(" | ");
  return [line(header), widths.map((width) => "-".repeat(width)).join("-|-"), ...body.map(line)].join("\n");
}

export async function runRestore(options: RestoreOptions): Promise<RestoreResult> {
  const log = options.log ?? (() => undefined);
  const started = Date.now();
  const from = path.resolve(options.from);
  const targetHost = mongoHostWithoutCredentials(options.toUri);

  if (isProductionUri(options.toUri, options.productionHosts ?? process.env.PRODUCTION_DB_HOSTS) && !options.allowProduction) {
    throw new RestoreRefusedError(
      `Refusing to restore into a production host (${targetHost}). Never restore over production; ` +
        "set PRODUCTION_DB_HOSTS to the real production host(s) to unlock staging/local, or pass --i-know-this-is-production."
    );
  }
  if (!existsSync(from)) throw new Error(`Export folder does not exist: ${from}`);

  const { manifest, entries: allEntries } = await readManifest(from);
  const wanted = options.collections?.filter(Boolean) ?? null;
  if (wanted) {
    const unknown = wanted.filter((name) => !allEntries.some((entry) => entry.name === name));
    if (unknown.length > 0) throw new Error(`Not in the export: ${unknown.join(", ")}`);
  }
  const entries = wanted ? allEntries.filter((entry) => wanted.includes(entry.name)) : allEntries;
  const relaxed = manifest?.ejson !== "canonical";

  const connection = await mongoose.createConnection(options.toUri, { autoIndex: false, autoCreate: false }).asPromise();
  try {
    const db = connection.db;
    if (!db) throw new Error("Target connection did not expose a database handle");

    const occupied = await nonEmptyCollections(db);
    if (occupied.length > 0) {
      if (!options.dropTarget) {
        throw new RestoreRefusedError(
          `Target database "${db.databaseName}" is not empty (${occupied.slice(0, 10).join(", ")}${occupied.length > 10 ? ", …" : ""}). ` +
            "Restore only into an EMPTY database, or pass --drop-target to drop it first."
        );
      }
      log(`Dropping target database "${db.databaseName}" (--drop-target)`);
      await db.dropDatabase();
    }

    log(`Restoring ${entries.length} collections from ${from} into ${targetHost}/${db.databaseName}`);
    const loaded = new Map<string, { inFile: number; insertErrors: number; ms: number }>();
    for (const entry of entries) {
      const collectionStarted = Date.now();
      const existing = await db.listCollections({ name: entry.name }, { nameOnly: true }).toArray();
      if (existing.length === 0) await db.createCollection(entry.name);
      const result = await insertAll(db, entry.name, path.join(from, entry.file), relaxed);
      loaded.set(entry.name, { ...result, ms: Date.now() - collectionStarted });
    }

    const indexErrors: string[] = [];
    const hasIndexSpecs = entries.some((entry) => Array.isArray(entry.indexes));
    const indexMode: RestoreReport["indexes"]["mode"] = hasIndexSpecs ? "manifest" : "models";
    const indexesCreated = hasIndexSpecs
      ? await createIndexesFromManifest(db, entries, indexErrors)
      : await syncIndexesFromModels(connection, new Set(entries.map((entry) => entry.name)), indexErrors);

    const rows: RestoreRow[] = [];
    for (const entry of entries) {
      const verifyStarted = Date.now();
      const load = loaded.get(entry.name)!;
      const restored = await db.collection(entry.name).countDocuments({});
      const checksumExpected = entry.checksumSha256 ?? null;
      const checksumRestored = checksumExpected
        ? (await checksumDocuments(db.collection(entry.name).find({}, CANONICAL_READ_OPTIONS).sort({ _id: 1 }))).checksumSha256
        : null;
      rows.push({
        collection: entry.name,
        expected: entry.documents >= 0 ? entry.documents : load.inFile,
        restored,
        checksumExpected,
        checksumRestored,
        checksumOk: checksumExpected ? checksumExpected === checksumRestored : null,
        insertErrors: load.insertErrors,
        ms: load.ms + (Date.now() - verifyStarted),
      });
    }

    const mismatches = rows.filter((row) => row.expected !== row.restored || row.checksumOk === false).length + indexErrors.length;
    const report: RestoreReport = {
      tool: "restore-mongodb-json",
      startedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started,
      from,
      sourceDatabase: manifest?.database ?? null,
      sourceMongoHost: manifest?.mongoHost ?? null,
      sourceExportedAt: manifest?.exportedAt ?? manifest?.generatedAt ?? null,
      targetHost,
      targetDatabase: db.databaseName,
      dropTarget: Boolean(options.dropTarget),
      indexes: { mode: indexMode, created: indexesCreated, errors: indexErrors },
      rows,
      totals: {
        collections: rows.length,
        expectedDocuments: rows.reduce((sum, row) => sum + row.expected, 0),
        restoredDocuments: rows.reduce((sum, row) => sum + row.restored, 0),
        mismatches,
      },
      ok: mismatches === 0,
      exitCode: mismatches === 0 ? 0 : 1,
    };

    const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "restore-reports");
    await fs.mkdir(reportDir, { recursive: true });
    const reportPath = path.join(reportDir, `restore-${report.startedAt.replace(/[:.]/g, "-")}.json`);
    await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    return { report, reportPath };
  } finally {
    await connection.close();
  }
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
  const from = argValue(argv, "--from");
  const toUri = argValue(argv, "--to-uri");
  if (!from || !toUri) {
    console.error("Usage: npm run restore:json -- --from <exportDir> --to-uri <MONGO_URI of an EMPTY target DB> [--collections a,b] [--drop-target] [--i-know-this-is-production]");
    process.exit(1);
  }
  console.log(`[restore] target DB host: ${mongoHostWithoutCredentials(toUri)}`);
  try {
    const { report, reportPath } = await runRestore({
      from,
      toUri,
      collections: argValue(argv, "--collections")?.split(",").map((name) => name.trim()) ?? null,
      dropTarget: argv.includes("--drop-target"),
      allowProduction: argv.includes("--i-know-this-is-production"),
      log: (line) => console.log(`[restore] ${line}`),
    });
    console.log(formatRestoreTable(report.rows));
    console.log(
      `[restore] indexes (${report.indexes.mode}): ${report.indexes.created} created` +
        (report.indexes.errors.length ? ` · ERRORS: ${report.indexes.errors.join("; ")}` : "")
    );
    console.log(
      `[restore] ${report.totals.collections} collections · ${report.totals.restoredDocuments}/${report.totals.expectedDocuments} documents · ` +
        `${report.totals.mismatches} mismatches · ${report.durationMs} ms`
    );
    console.log(`[restore] report: ${path.relative(process.cwd(), reportPath)}`);
    console.log(report.ok ? "[restore] OK" : "[restore] MISMATCH: see the table and the report");
    process.exit(report.exitCode);
  } catch (error) {
    console.error(`[restore] ${error instanceof RestoreRefusedError ? "refused" : "failed"}:`, error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /restore-mongodb-json\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
