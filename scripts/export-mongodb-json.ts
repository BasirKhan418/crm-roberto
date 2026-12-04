/**
 * JSON backup of every collection: one EJSON file per collection + manifest.json.
 *
 *   npm run export:mongodb-json [-- <outputDir>]   # unchanged default: relaxed EJSON, natural order, plain manifest
 *   npm run backup:json [-- <outputDir>]           # = --checksums (M10/B3)
 *
 * --checksums (M10/B3): documents are written in ascending _id order as CANONICAL EJSON (BSON types kept, so a
 * restore is type-exact) and the manifest gains, per collection, checksumSha256 (lib/backup/checksum.ts) and the
 * collection's index specs (listIndexes), plus exportedAt, mongoHost (no credentials), durationMs, checksumAlgorithm.
 * Restore with scripts/restore-mongodb-json.ts (docs/backup-and-restore.md).
 */
import { once } from "events";
import { createWriteStream } from "fs";
import { mkdir, writeFile } from "fs/promises";
import path from "path";

import { EJSON } from "bson";
import dotenv from "dotenv";
import mongoose from "mongoose";

import { CANONICAL_READ_OPTIONS, CHECKSUM_ALGORITHM, createDocumentChecksum } from "@/lib/backup/checksum";
import { mongoHostWithoutCredentials } from "@/lib/backup/mongo-host";

export type ManifestEntry = {
  name: string;
  documents: number;
  file: string;
  /** --checksums only. */
  checksumSha256?: string;
  /** --checksums only: listIndexes() of the collection (what the restore recreates). */
  indexes?: Array<Record<string, unknown>>;
};

export type ExportManifest = {
  generatedAt: string;
  database: string;
  totalCollections: number;
  totalDocuments: number;
  collections: ManifestEntry[];
  /** --checksums only (M10/B3). */
  exportedAt?: string;
  mongoHost?: string;
  durationMs?: number;
  checksumAlgorithm?: string;
  ejson?: "canonical";
  sortedBy?: "_id";
};

type Db = NonNullable<typeof mongoose.connection.db>;

async function writeChunk(stream: ReturnType<typeof createWriteStream>, chunk: string) {
  if (stream.write(chunk)) {
    return;
  }

  await once(stream, "drain");
}

async function closeStream(stream: ReturnType<typeof createWriteStream>) {
  await new Promise<void>((resolve, reject) => {
    stream.on("error", reject);
    stream.end(() => resolve());
  });
}

/**
 * Writes `[\n<doc>,\n<doc>\n]\n` (one document per line). With a checksum hasher, every document is written as the
 * canonical EJSON line the hasher computed. Returns the number of documents written.
 */
async function writeCollectionFile(
  filePath: string,
  cursor: AsyncIterable<unknown>,
  checksum?: ReturnType<typeof createDocumentChecksum>,
): Promise<number> {
  const stream = createWriteStream(filePath, { encoding: "utf8" });
  let written = 0;

  try {
    await writeChunk(stream, "[\n");

    let first = true;

    for await (const doc of cursor) {
      if (!first) {
        await writeChunk(stream, ",\n");
      }

      await writeChunk(stream, checksum ? checksum.update(doc) : EJSON.stringify(doc as Parameters<typeof EJSON.stringify>[0]));
      first = false;
      written += 1;
    }

    await writeChunk(stream, "\n]\n");
  } catch (error) {
    stream.destroy();
    throw error;
  }

  await closeStream(stream);
  return written;
}

export type ExportOptions = {
  db: Db;
  outputDir: string;
  checksums?: boolean;
  /** Recorded in the manifest with --checksums (pass mongoHostWithoutCredentials(uri)). */
  mongoHost?: string;
  log?: (line: string) => void;
};

/** Exports every collection of `db` into `outputDir` and writes manifest.json. Returns the manifest. */
export async function exportMongoJson(options: ExportOptions): Promise<ExportManifest> {
  const { db, checksums = false } = options;
  const log = options.log ?? (() => undefined);
  const outputDir = path.resolve(options.outputDir);
  const started = Date.now();
  await mkdir(outputDir, { recursive: true });

  const collections = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((collection) => collection.name)
    .sort((left, right) => left.localeCompare(right));

  const manifest: ExportManifest = {
    generatedAt: new Date(started).toISOString(),
    database: db.databaseName,
    totalCollections: collections.length,
    totalDocuments: 0,
    collections: [],
  };

  log(`Connected to MongoDB database "${db.databaseName}"`);
  log(`Exporting ${collections.length} collections to ${outputDir}${checksums ? " (canonical EJSON + SHA-256 checksums)" : ""}`);

  for (const collectionName of collections) {
    const collection = db.collection(collectionName);
    const fileName = `${collectionName}.json`;
    const filePath = path.join(outputDir, fileName);

    if (checksums) {
      const checksum = createDocumentChecksum();
      const documents = await writeCollectionFile(
        filePath,
        collection.find({}, CANONICAL_READ_OPTIONS).sort({ _id: 1 }),
        checksum,
      );
      const indexes = (await collection.listIndexes().toArray()) as Array<Record<string, unknown>>;
      manifest.totalDocuments += documents;
      manifest.collections.push({ name: collectionName, documents, file: fileName, checksumSha256: checksum.digest(), indexes });
      log(`Exported ${collectionName}: ${documents} documents`);
      continue;
    }

    const documents = await collection.countDocuments();

    await writeCollectionFile(filePath, collection.find({}));

    manifest.totalDocuments += documents;
    manifest.collections.push({
      name: collectionName,
      documents,
      file: fileName,
    });

    log(`Exported ${collectionName}: ${documents} documents`);
  }

  if (checksums) {
    manifest.exportedAt = new Date().toISOString();
    manifest.mongoHost = options.mongoHost ?? "unknown";
    manifest.durationMs = Date.now() - started;
    manifest.checksumAlgorithm = CHECKSUM_ALGORITHM;
    manifest.ejson = "canonical";
    manifest.sortedBy = "_id";
  }

  const manifestPath = path.join(outputDir, "manifest.json");
  await writeFile(`${manifestPath}`, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  log(`Wrote manifest: ${manifestPath}`);
  log(`Export complete: ${manifest.totalCollections} collections, ${manifest.totalDocuments} documents`);
  return manifest;
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();

  const MONGO_URI = process.env.MONGO_URI ?? "";

  if (!MONGO_URI) {
    console.error("MONGO_URI is not set in .env or .env.local");
    process.exit(1);
  }

  const argv = process.argv.slice(2);
  const outputArg = argv.find((arg) => !arg.startsWith("--"))?.trim();
  const outputDir = path.resolve(outputArg || "exports/mongodb");

  await mongoose.connect(MONGO_URI);

  try {
    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("MongoDB connection did not expose a database handle");
    }

    await exportMongoJson({
      db,
      outputDir,
      checksums: argv.includes("--checksums"),
      mongoHost: mongoHostWithoutCredentials(MONGO_URI),
      log: (line) => console.log(line),
    });
  } finally {
    await mongoose.disconnect();
  }
}

const invokedDirectly = process.argv[1] && /export-mongodb-json\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  main().catch((error) => {
    console.error("MongoDB export failed:", error);
    process.exit(1);
  });
}
