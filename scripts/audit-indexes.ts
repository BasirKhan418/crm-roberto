/**
 * M10/B1: index audit (READ ONLY). Imports every model of db/models, runs Model.diffIndexes() against the database of
 * MONGO_URI and prints, per model, the indexes the schema declares that the database lacks (toCreate) and the indexes
 * the database holds that the schema no longer declares (toDrop). It NEVER creates or drops anything: apply a fix
 * through a reviewed migration or `Model.syncIndexes()` on purpose, after a backup.
 *
 *   npm run audit:indexes                                   # MONGO_URI from .env.local / .env (local hosts only)
 *   npm run audit:indexes -- --json                         # machine-readable output
 *   npm run audit:indexes -- --i-know-this-is-production    # allow a production host (read only anyway)
 *
 * Production detection = scripts/migrations/20261130-backfill-company-id.ts isProductionUri (PRODUCTION_DB_HOSTS,
 * else every non-local host). Exit codes: 0 in sync · 1 error/refused · 2 drift found.
 */
import { promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const AUDIT_NAME = "audit-indexes";

export type IndexAuditRow = {
  model: string;
  collection: string;
  toCreate: string[];
  toDrop: string[];
  /** The collection does not exist yet (every declared index would be created with it). */
  missingCollection: boolean;
};

export type IndexAuditResult = { rows: IndexAuditRow[]; drift: IndexAuditRow[] };

/** Imports every model file of db/models so mongoose.models holds the whole schema set. */
export async function loadAllModels(modelsDir: string = path.join(process.cwd(), "db", "models")): Promise<string[]> {
  const files = (await fs.readdir(modelsDir)).filter((name) => /\.ts$/.test(name) && !name.endsWith(".d.ts")).sort();
  for (const file of files) {
    await import(path.join(modelsDir, file));
  }
  return Object.keys(mongoose.models).sort();
}

function indexLabel(index: unknown): string {
  if (typeof index === "string") return index;
  const spec = index as { name?: string; key?: Record<string, unknown> } | Record<string, unknown>;
  if (spec && typeof spec === "object" && "key" in spec && spec.key) {
    return `${(spec as { name?: string }).name ?? ""} ${JSON.stringify(spec.key)}`.trim();
  }
  return JSON.stringify(index);
}

function isNamespaceNotFound(error: unknown): boolean {
  const code = (error as { code?: number; codeName?: string } | null)?.code;
  return code === 26 || (error as { codeName?: string } | null)?.codeName === "NamespaceNotFound";
}

/** Read-only: Model.diffIndexes() for every registered model. Never calls createIndexes / syncIndexes / dropIndex. */
export async function auditIndexes(options: { models?: string[] } = {}): Promise<IndexAuditResult> {
  if (!options.models) await loadAllModels();
  const names = options.models ?? Object.keys(mongoose.models).sort();
  const db = mongoose.connection.db;
  if (!db) throw new Error("Not connected: call mongoose.connect(MONGO_URI) first.");
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name));

  const rows: IndexAuditRow[] = [];
  for (const name of names) {
    const model = mongoose.models[name];
    if (!model) continue;
    const collection = model.collection.collectionName;
    const missingCollection = !existing.has(collection);
    let toCreate: string[] = [];
    let toDrop: string[] = [];
    if (missingCollection) {
      const declared = model.schema.indexes() as Array<[Record<string, unknown>, { name?: string }]>;
      toCreate = declared.map(([fields, opts]) => indexLabel({ name: opts?.name, key: fields }));
    } else {
      try {
        const diff = await model.diffIndexes();
        toCreate = diff.toCreate.map(indexLabel);
        toDrop = diff.toDrop.map(indexLabel);
      } catch (error) {
        if (!isNamespaceNotFound(error)) throw error;
      }
    }
    rows.push({ model: name, collection, toCreate, toDrop, missingCollection });
  }
  const drift = rows.filter((row) => !row.missingCollection && (row.toCreate.length > 0 || row.toDrop.length > 0));
  return { rows, drift };
}

export function formatIndexAudit(result: IndexAuditResult): string {
  const lines: string[] = [];
  for (const row of result.rows) {
    const state = row.missingCollection
      ? "collection missing"
      : row.toCreate.length === 0 && row.toDrop.length === 0
        ? "in sync"
        : "DRIFT";
    lines.push(`${row.model.padEnd(28)} ${row.collection.padEnd(30)} ${state}`);
    for (const index of row.toCreate) lines.push(`    toCreate ${index}`);
    for (const index of row.toDrop) lines.push(`    toDrop   ${index}`);
  }
  lines.push(`${result.rows.length} models · ${result.drift.length} with drift`);
  return lines.join("\n");
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
  const argv = process.argv.slice(2);
  const uri = process.env.MONGO_URI || "";
  if (!uri) {
    console.error(`[${AUDIT_NAME}] MONGO_URI is not set in .env or .env.local`);
    process.exit(1);
  }
  const host = dbHostOf(uri);
  console.log(`[${AUDIT_NAME}] target DB host: ${host} · read only (diffIndexes, nothing is applied)`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error(
      `[${AUDIT_NAME}] Refusing to run against a production host (${host}). ` +
        "Set PRODUCTION_DB_HOSTS to the real production host(s) to unlock staging/local, or pass --i-know-this-is-production."
    );
    process.exit(1);
  }

  // autoIndex off: importing the models must never build an index on the audited database.
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  try {
    const result = await auditIndexes();
    console.log(argv.includes("--json") ? JSON.stringify(result, null, 2) : formatIndexAudit(result));
    await mongoose.disconnect();
    process.exit(result.drift.length > 0 ? 2 : 0);
  } catch (error) {
    console.error(`[${AUDIT_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /audit-indexes\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
