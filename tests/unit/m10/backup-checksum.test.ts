/**
 * M10/B3: lib/backup/checksum.ts (canonical-EJSON SHA-256 shared by backup, restore and the company export) and
 * lib/backup/mongo-host.ts (manifest host without credentials).
 */
import { createHash } from "crypto";

import { Double, EJSON, Int32, Long, ObjectId } from "bson";
import { describe, expect, it } from "vitest";

import {
  canonicalEjson,
  CHECKSUM_ALGORITHM,
  checksumDocuments,
  checksumDocumentsSync,
  createDocumentChecksum,
} from "@/lib/backup/checksum";
import { mongoHostWithoutCredentials } from "@/lib/backup/mongo-host";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const id1 = new ObjectId("64b000000000000000000001");
const id2 = new ObjectId("64b000000000000000000002");
const docs = [
  { _id: id1, name: "Alpha", amount: new Int32(1500), createdAt: new Date("2026-12-05T10:00:00.000Z") },
  { _id: id2, name: "Beta", amount: new Double(2.5), tags: ["a", "b"], nested: { ok: true, none: null } },
];

describe("canonical EJSON SHA-256", () => {
  it("names the algorithm", () => {
    expect(CHECKSUM_ALGORITHM).toBe("canonical-ejson-sha256-v1");
  });

  it("serialises one document as canonical EJSON (types kept, one line)", () => {
    expect(canonicalEjson(docs[0])).toBe(
      '{"_id":{"$oid":"64b000000000000000000001"},"name":"Alpha","amount":{"$numberInt":"1500"},"createdAt":{"$date":{"$numberLong":"1796464800000"}}}'
    );
    expect(canonicalEjson({ text: "line 1\nline 2" })).not.toContain("\n");
  });

  it("hashes each canonical line followed by a newline, in the given order", () => {
    const expected = sha256(`${canonicalEjson(docs[0])}\n${canonicalEjson(docs[1])}\n`);
    expect(checksumDocumentsSync(docs)).toEqual({ checksumSha256: expected, documents: 2 });
  });

  it("an empty collection hashes the empty input", () => {
    expect(checksumDocumentsSync([])).toEqual({
      checksumSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      documents: 0,
    });
  });

  it("is deterministic and order sensitive (callers sort by _id)", () => {
    expect(checksumDocumentsSync(docs).checksumSha256).toBe(checksumDocumentsSync(docs).checksumSha256);
    expect(checksumDocumentsSync([docs[1], docs[0]]).checksumSha256).not.toBe(checksumDocumentsSync(docs).checksumSha256);
  });

  it("detects a changed value and a changed BSON type with the same JS value", () => {
    const changed = [{ ...docs[0], name: "Alpha!" }, docs[1]];
    expect(checksumDocumentsSync(changed).checksumSha256).not.toBe(checksumDocumentsSync(docs).checksumSha256);
    const asInt = checksumDocumentsSync([{ _id: id1, n: new Int32(5) }]).checksumSha256;
    const asDouble = checksumDocumentsSync([{ _id: id1, n: new Double(5) }]).checksumSha256;
    const asLong = checksumDocumentsSync([{ _id: id1, n: Long.fromNumber(5) }]).checksumSha256;
    expect(new Set([asInt, asDouble, asLong]).size).toBe(3);
  });

  it("a canonical export line parsed back type-exact (relaxed: false) gives the same checksum", () => {
    const lines = docs.map((doc) => canonicalEjson(doc));
    const parsed = lines.map((line) => EJSON.parse(line, { relaxed: false }));
    expect(checksumDocumentsSync(parsed).checksumSha256).toBe(checksumDocumentsSync(docs).checksumSha256);
    const fromLines = createDocumentChecksum();
    for (const line of lines) fromLines.updateLine(line);
    expect(fromLines.documents).toBe(2);
    expect(fromLines.digest()).toBe(checksumDocumentsSync(docs).checksumSha256);
  });

  it("update() returns the canonical line it hashed (the export writes it as is)", () => {
    const checksum = createDocumentChecksum();
    expect(checksum.update(docs[1])).toBe(canonicalEjson(docs[1]));
  });

  it("checksumDocuments accepts sync and async iterables", async () => {
    async function* stream() {
      for (const doc of docs) yield doc;
    }
    const sync = checksumDocumentsSync(docs);
    expect(await checksumDocuments(docs)).toEqual(sync);
    expect(await checksumDocuments(stream())).toEqual(sync);
  });
});

describe("mongoHostWithoutCredentials", () => {
  it.each([
    ["mongodb+srv://user:p%40ss@cluster0.abc.mongodb.net/roby?retryWrites=true", "cluster0.abc.mongodb.net"],
    ["mongodb://u:p@a.example:27017,b.example:27017/roby?replicaSet=rs0", "a.example:27017,b.example:27017"],
    ["mongodb://127.0.0.1:27017/roby", "127.0.0.1:27017"],
    ["mongodb://localhost:27017", "localhost:27017"],
    ["postgres://x", "unknown"],
    ["", "unknown"],
  ])("%s → %s", (uri, host) => {
    expect(mongoHostWithoutCredentials(uri)).toBe(host);
  });
});
