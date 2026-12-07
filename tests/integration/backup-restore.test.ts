/**
 * M10/B3: backup / restore drill on the in-memory replica set.
 * DB1 = the test seed (scripts/seed-test.ts runSeed) → export with --checksums to a tmp dir → restore into an EMPTY
 * second database on the same MongoMemoryReplSet → counts and checksums equal (restore report AND an independent
 * recount) → the same indexes (incl. every unique one) exist in DB2 → loginUser works against DB2.
 * Refusals: non-empty target, production host; --drop-target + --collections; a tampered checksum exits 1;
 * the default export (no --checksums) keeps its pre-M10 manifest shape.
 * The `[drill]` console lines are the timings recorded in docs/backup-and-restore.md (test data, in-memory).
 */
import { mkdtempSync, promises as fs } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import ConnectDb from "@/db/connectDb";
import { loginUser } from "@/db/repository/auth";
import { CANONICAL_READ_OPTIONS, checksumDocuments } from "@/lib/backup/checksum";
import { mongoHostWithoutCredentials } from "@/lib/backup/mongo-host";
import { exportMongoJson, type ExportManifest } from "@/scripts/export-mongodb-json";
import { RestoreRefusedError, runRestore, type RestoreReport } from "@/scripts/restore-mongodb-json";
import { runSeed, type SeedIds } from "@/scripts/seed-test";
import { TEST_PASSWORD } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const DB2 = "roby_restore_drill";
const DB3 = "roby_restore_tampered";

let uri1: string;
let uri2: string;
let exportDir: string;
let reportDir: string;
let manifest: ExportManifest;
let report: RestoreReport;
let reportPath: string;
let seed: SeedIds;
let exportMs = 0;

function withDatabase(uri: string, database: string): string {
  const next = uri.replace(/\/(\?|$)/, `/${database}$1`);
  if (next === uri) throw new Error(`Cannot set the database of ${uri}`);
  return next;
}

/** Switches the app's shared Mongoose connection (used by loginUser through ConnectDb) to another URI. */
async function reconnect(uri: string) {
  await mongoose.disconnect();
  const cache = (globalThis as { _mongooseCache?: { conn: unknown; promise: unknown } })._mongooseCache;
  if (cache) {
    cache.conn = null;
    cache.promise = null;
  }
  process.env.MONGO_URI = uri;
  await ConnectDb();
}

const client = () => mongoose.connection.getClient();
const indexShape = (specs: Array<Record<string, unknown>>) =>
  specs
    .map((spec) => {
      const copy = { ...spec };
      delete copy.v;
      delete copy.ns;
      return copy;
    })
    .sort((left, right) => String(left.name).localeCompare(String(right.name)));

beforeAll(async () => {
  uri1 = await startMongo();
  uri2 = withDatabase(uri1, DB2);
  await clearDb();
  seed = await runSeed({ writeIdsFile: false });
  // Let every model finish its index build so DB1 holds the full schema index set.
  // allSettled: one pre-existing schema index cannot be built by MongoDB (reported to the lead); the rest must be.
  await Promise.allSettled(mongoose.modelNames().map((name) => mongoose.model(name).init()));

  exportDir = mkdtempSync(path.join(os.tmpdir(), "m10-backup-"));
  reportDir = mkdtempSync(path.join(os.tmpdir(), "m10-restore-reports-"));
  const exportStarted = Date.now();
  manifest = await exportMongoJson({ db: mongoose.connection.db!, outputDir: exportDir, checksums: true, mongoHost: mongoHostWithoutCredentials(uri1) });
  exportMs = Date.now() - exportStarted;
  ({ report, reportPath } = await runRestore({ from: exportDir, toUri: uri2, reportDir, productionHosts: "" }));
}, 240_000);

afterAll(async () => {
  await stopMongo();
});

describe("backup with --checksums", () => {
  it("writes a manifest with checksums, index specs, exportedAt, mongoHost without credentials and durationMs", async () => {
    expect(manifest.collections.length).toBeGreaterThan(10);
    expect(manifest.totalDocuments).toBeGreaterThan(100);
    expect(manifest.checksumAlgorithm).toBe("canonical-ejson-sha256-v1");
    expect(manifest.ejson).toBe("canonical");
    expect(manifest.sortedBy).toBe("_id");
    expect(manifest.mongoHost).toBe(mongoHostWithoutCredentials(uri1));
    expect(manifest.mongoHost).not.toMatch(/@|\?|\//);
    expect(typeof manifest.durationMs).toBe("number");
    expect(Number.isNaN(Date.parse(manifest.exportedAt!))).toBe(false);
    for (const entry of manifest.collections) {
      expect(entry.checksumSha256, entry.name).toMatch(/^[a-f0-9]{64}$/);
      expect(Array.isArray(entry.indexes), entry.name).toBe(true);
    }
    const onDisk = JSON.parse(await fs.readFile(path.join(exportDir, "manifest.json"), "utf8")) as ExportManifest;
    expect(onDisk).toEqual(manifest);
  });

  it("the checksums equal an independent recount of DB1", async () => {
    const db1 = mongoose.connection.db!;
    for (const entry of manifest.collections) {
      const { checksumSha256, documents } = await checksumDocuments(db1.collection(entry.name).find({}, CANONICAL_READ_OPTIONS).sort({ _id: 1 }));
      expect(documents, entry.name).toBe(entry.documents);
      expect(checksumSha256, entry.name).toBe(entry.checksumSha256);
    }
  });
});

describe("restore into an empty second database", () => {
  it("restores every collection with equal counts and checksums (report + table) and writes the report file", async () => {
    expect(report.ok).toBe(true);
    expect(report.exitCode).toBe(0);
    expect(report.targetDatabase).toBe(DB2);
    expect(report.indexes.mode).toBe("manifest");
    expect(report.indexes.errors).toEqual([]);
    expect(report.rows.map((row) => row.collection)).toEqual(manifest.collections.map((entry) => entry.name));
    for (const row of report.rows) {
      expect(row.restored, row.collection).toBe(row.expected);
      expect(row.checksumOk, row.collection).toBe(true);
      expect(row.insertErrors, row.collection).toBe(0);
    }
    expect(report.totals).toMatchObject({ collections: manifest.collections.length, expectedDocuments: manifest.totalDocuments, restoredDocuments: manifest.totalDocuments, mismatches: 0 });
    expect(path.basename(reportPath)).toMatch(/^restore-.*\.json$/);
    expect(JSON.parse(await fs.readFile(reportPath, "utf8")).ok).toBe(true);

    console.log(
      `[drill] collections ${report.totals.collections} · documents ${report.totals.restoredDocuments} · export ${exportMs} ms (manifest durationMs ${manifest.durationMs}) · restore ${report.durationMs} ms · indexes ${report.indexes.created} · checksums OK ${report.rows.filter((row) => row.checksumOk).length}/${report.rows.length}`
    );
    const top = [...report.rows].sort((left, right) => right.expected - left.expected).slice(0, 8);
    for (const row of top) console.log(`[drill] ${row.collection} ${row.expected} → ${row.restored} · checksum ${row.checksumOk ? "OK" : "NO"} · ${row.ms} ms`);
  });

  it("an independent recount of DB2 matches DB1 (counts and checksums)", async () => {
    const db1 = client().db(mongoose.connection.db!.databaseName);
    const db2 = client().db(DB2);
    for (const entry of manifest.collections) {
      const one = await checksumDocuments(db1.collection(entry.name).find({}, CANONICAL_READ_OPTIONS).sort({ _id: 1 }));
      const two = await checksumDocuments(db2.collection(entry.name).find({}, CANONICAL_READ_OPTIONS).sort({ _id: 1 }));
      expect(two, entry.name).toEqual(one);
    }
  });

  it("DB2 has the same indexes as DB1, including every unique index", async () => {
    const db1 = client().db(mongoose.connection.db!.databaseName);
    const db2 = client().db(DB2);
    let uniques = 0;
    for (const entry of manifest.collections) {
      const one = indexShape((await db1.collection(entry.name).listIndexes().toArray()) as Array<Record<string, unknown>>);
      const two = indexShape((await db2.collection(entry.name).listIndexes().toArray()) as Array<Record<string, unknown>>);
      expect(two, entry.name).toEqual(one);
      uniques += two.filter((spec) => spec.unique === true).length;
    }
    expect(uniques).toBeGreaterThan(5);
    const invoiceIndexes = await db2.collection("invoices").listIndexes().toArray();
    expect(invoiceIndexes.some((spec) => spec.unique === true && spec.key.companyId === 1 && spec.key.invoiceNumber === 1)).toBe(true);
    const userIndexes = await db2.collection("users").listIndexes().toArray();
    expect(userIndexes.some((spec) => spec.unique === true && spec.key.email === 1)).toBe(true);
    // A unique index really rejects a duplicate in DB2.
    const user = await db2.collection("users").findOne({ email: "administrator@alpha.test" });
    await expect(db2.collection("users").insertOne({ ...user, _id: new mongoose.Types.ObjectId() })).rejects.toMatchObject({ code: 11000 });
  });

  it("a seeded user logs in against DB2 (loginUser)", async () => {
    await reconnect(uri2);
    try {
      expect(mongoose.connection.db!.databaseName).toBe(DB2);
      const result = await loginUser("administrator@alpha.test", TEST_PASSWORD);
      expect(result.success).toBe(true);
      expect(result.success && String(result.user.companyId)).toBe(seed.companies.alpha.id);
      const wrong = await loginUser("administrator@alpha.test", "not-the-password");
      expect(wrong.success).toBe(false);
    } finally {
      await reconnect(uri1);
    }
  });
});

describe("restore refusals and verification", () => {
  it("refuses a non-empty target without --drop-target (nothing written)", async () => {
    const before = await client().db(DB2).collection("users").countDocuments();
    await expect(runRestore({ from: exportDir, toUri: uri2, reportDir, productionHosts: "" })).rejects.toThrow(RestoreRefusedError);
    await expect(runRestore({ from: exportDir, toUri: uri2, reportDir, productionHosts: "" })).rejects.toThrow(/not empty/);
    expect(await client().db(DB2).collection("users").countDocuments()).toBe(before);
  });

  it("refuses a production host unless --i-know-this-is-production is given (before connecting)", async () => {
    const production = "mongodb+srv://user:secret@cluster0.prod.mongodb.net/roby";
    const error = await runRestore({ from: exportDir, toUri: production, reportDir, productionHosts: "" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RestoreRefusedError);
    expect(String((error as Error).message)).toMatch(/production host \(cluster0\.prod\.mongodb\.net\)/);
    expect(String((error as Error).message)).not.toContain("secret");
    await expect(
      runRestore({ from: exportDir, toUri: "mongodb://db.example:27017/roby", reportDir, productionHosts: "cluster0.prod.mongodb.net,db.example" })
    ).rejects.toThrow(RestoreRefusedError);
  });

  it("--drop-target + --collections restores only the listed collections into a dropped target", async () => {
    const { report: partial } = await runRestore({ from: exportDir, toUri: uri2, reportDir, productionHosts: "", dropTarget: true, collections: ["companies", "users"] });
    expect(partial.ok).toBe(true);
    expect(partial.dropTarget).toBe(true);
    expect(partial.rows.map((row) => row.collection)).toEqual(["companies", "users"]);
    const names = (await client().db(DB2).listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name).sort();
    expect(names).toEqual(["companies", "users"]);
    await expect(runRestore({ from: exportDir, toUri: withDatabase(uri1, "roby_restore_unknown"), reportDir, productionHosts: "", collections: ["nope"] })).rejects.toThrow(
      /Not in the export: nope/
    );
  });

  it("exits 1 when a checksum does not match", async () => {
    const tampered = mkdtempSync(path.join(os.tmpdir(), "m10-backup-tampered-"));
    for (const file of await fs.readdir(exportDir)) await fs.copyFile(path.join(exportDir, file), path.join(tampered, file));
    const copy = JSON.parse(await fs.readFile(path.join(tampered, "manifest.json"), "utf8")) as ExportManifest;
    copy.collections.find((entry) => entry.name === "clients")!.checksumSha256 = "0".repeat(64);
    await fs.writeFile(path.join(tampered, "manifest.json"), JSON.stringify(copy));
    const { report: bad } = await runRestore({ from: tampered, toUri: withDatabase(uri1, DB3), reportDir, productionHosts: "", collections: ["clients", "users"] });
    expect(bad.ok).toBe(false);
    expect(bad.exitCode).toBe(1);
    expect(bad.totals.mismatches).toBe(1);
    expect(bad.rows.find((row) => row.collection === "clients")).toMatchObject({ checksumOk: false });
  });
});

describe("restore from a folder without manifest (company export data/ folder, docs §5)", () => {
  it("restores every *.json file, counts from the file, checksum n/a, indexes from the models (syncIndexes)", async () => {
    const plainDir = mkdtempSync(path.join(os.tmpdir(), "m10-backup-nomanifest-"));
    const source = mkdtempSync(path.join(os.tmpdir(), "m10-backup-relaxed-"));
    await exportMongoJson({ db: mongoose.connection.db!, outputDir: source }); // relaxed EJSON, as a company export may be
    for (const name of ["companies", "users"]) await fs.copyFile(path.join(source, `${name}.json`), path.join(plainDir, `${name}.json`));
    const target = withDatabase(uri1, "roby_restore_nomanifest");
    const { report: loose } = await runRestore({ from: plainDir, toUri: target, reportDir, productionHosts: "" });
    expect(loose.ok).toBe(true);
    expect(loose.indexes).toMatchObject({ mode: "models", errors: [] });
    expect(loose.rows.map((row) => [row.collection, row.expected, row.restored, row.checksumOk])).toEqual([
      ["companies", manifest.collections.find((entry) => entry.name === "companies")!.documents, manifest.collections.find((entry) => entry.name === "companies")!.documents, null],
      ["users", manifest.collections.find((entry) => entry.name === "users")!.documents, manifest.collections.find((entry) => entry.name === "users")!.documents, null],
    ]);
    const userIndexes = await client().db("roby_restore_nomanifest").collection("users").listIndexes().toArray();
    expect(userIndexes.some((spec) => spec.unique === true && spec.key.email === 1)).toBe(true);
  });
});

describe("default export (no --checksums) keeps the pre-M10 manifest", () => {
  it("has only generatedAt, database, totals and { name, documents, file } entries", async () => {
    const plainDir = mkdtempSync(path.join(os.tmpdir(), "m10-backup-plain-"));
    const plain = await exportMongoJson({ db: mongoose.connection.db!, outputDir: plainDir });
    expect(Object.keys(plain).sort()).toEqual(["collections", "database", "generatedAt", "totalCollections", "totalDocuments"]);
    for (const entry of plain.collections) expect(Object.keys(entry).sort()).toEqual(["documents", "file", "name"]);
    expect(plain.totalDocuments).toBe(manifest.totalDocuments);
    const first = (await fs.readFile(path.join(plainDir, "users.json"), "utf8")).split("\n")[1];
    expect(first).not.toContain("$numberInt"); // relaxed EJSON, as before
  });
});
