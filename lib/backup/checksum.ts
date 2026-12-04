/**
 * M10/B3: the one checksum of a collection's documents, shared by the JSON backup (scripts/export-mongodb-json.ts
 * --checksums), the restore verification (scripts/restore-mongodb-json.ts) and the per-company export (B4).
 *
 * Algorithm ("canonical-ejson-sha256-v1"): SHA-256 (hex) over the documents in ascending _id order, each one
 * serialised as canonical Extended JSON (EJSON.stringify(doc, { relaxed: false }): keeps the BSON type of every value,
 * e.g. Int32 vs Double vs Int64, Date as $date.$numberLong) followed by one "\n". An empty collection hashes the empty
 * input (e3b0c442…). Field order is the stored order.
 *
 * Read documents from MongoDB with CANONICAL_READ_OPTIONS (promoteValues: false) and sort them by _id in the query,
 * so int32 5 and double 5.0 never collapse into the same JS number. Pure: no I/O, no database import.
 */
import { createHash } from "crypto";

import { EJSON } from "bson";

export const CHECKSUM_ALGORITHM = "canonical-ejson-sha256-v1";

/** Driver find() options that keep the stored BSON types (needed for a canonical, type-exact checksum). */
export const CANONICAL_READ_OPTIONS = { promoteValues: false, promoteLongs: false, promoteBuffers: false } as const;

/** One document as canonical EJSON (one line, no trailing newline). */
export function canonicalEjson(doc: unknown): string {
  return EJSON.stringify(doc as Parameters<typeof EJSON.stringify>[0], { relaxed: false });
}

/** Incremental hasher: feed the documents in _id order, then digest() once. */
export function createDocumentChecksum() {
  const hash = createHash("sha256");
  let documents = 0;
  return {
    /** Adds one document; returns its canonical EJSON line (callers that also write the file reuse it). */
    update(doc: unknown): string {
      const line = canonicalEjson(doc);
      hash.update(line);
      hash.update("\n");
      documents += 1;
      return line;
    },
    /** Adds one already-canonical EJSON line (e.g. read back from a canonical export file). */
    updateLine(line: string): void {
      hash.update(line);
      hash.update("\n");
      documents += 1;
    },
    get documents() {
      return documents;
    },
    digest(): string {
      return hash.digest("hex");
    },
  };
}

/** Checksum of documents already in _id order (sync or async iterable, e.g. a driver cursor). */
export async function checksumDocuments(docs: Iterable<unknown> | AsyncIterable<unknown>): Promise<{ checksumSha256: string; documents: number }> {
  const checksum = createDocumentChecksum();
  for await (const doc of docs as AsyncIterable<unknown>) checksum.update(doc);
  return { checksumSha256: checksum.digest(), documents: checksum.documents };
}

/** Same as checksumDocuments for an in-memory array (sync). */
export function checksumDocumentsSync(docs: readonly unknown[]): { checksumSha256: string; documents: number } {
  const checksum = createDocumentChecksum();
  for (const doc of docs) checksum.update(doc);
  return { checksumSha256: checksum.digest(), documents: checksum.documents };
}
