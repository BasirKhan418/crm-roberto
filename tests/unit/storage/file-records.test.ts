/** Client report 29 Dec 2026: files read from the records of any module, and an uploaded original recognised by content. */
import { describe, expect, it } from "vitest";

import { fileMessages } from "@/lib/i18n/file-messages";
import { FILE_MODULES, fileRecordsOf, matchFile, plainFileName, type FileRecord } from "@/lib/storage/file-records";
import { STORAGE_AREAS } from "@/lib/storage/keys";

const A = "a".repeat(24);
const key = (area: string, name: string, company = A) => `companies/${company}/${area}/2026/12/00000000-0000-4000-8000-000000000000-${name}`;
const SHA = "1".repeat(64);

describe("fileRecordsOf", () => {
  it("finds the files of a tender at any depth, with name, size and fingerprint, and what the application made", () => {
    const rows = fileRecordsOf(
      { title: "26-20482", original: { storageKey: key("tenders", "a.pdf"), fileName: "A é.pdf", sizeBytes: 59909, sha256: SHA }, pricedFile: { storageKey: key("tenders", "priced.pdf"), fileName: "priced.pdf" }, response: { attachments: [{ storageKey: key("tenders", "sheet.pdf"), fileName: "sheet.pdf" }] } },
      A
    );
    expect(rows).toEqual([
      { key: key("tenders", "a.pdf"), module: "tenders", record: "26-20482", fileName: "A é.pdf", size: 59909, sha256: SHA, generated: false },
      { key: key("tenders", "priced.pdf"), module: "tenders", record: "26-20482", fileName: "priced.pdf", size: null, sha256: null, generated: true },
      { key: key("tenders", "sheet.pdf"), module: "tenders", record: "26-20482", fileName: "sheet.pdf", size: null, sha256: null, generated: false },
    ]);
  });

  it("pairs a signed PDF with its own fingerprint, and reads logos stored as an address on any bucket", () => {
    expect(fileRecordsOf({ number: "AVN-1", signedPdfStorageKey: key("amendments", "s.pdf"), signedPdfSha256: SHA, pdfSha256: "2".repeat(64) }, A)[0]).toMatchObject({ sha256: SHA, generated: true, module: "amendments" });
    const url = `https://old-bucket.s3.ap-south-1.amazonaws.com/${key("logos", "logo.png")}`;
    expect(fileRecordsOf({ companyName: "Toitures", logoUrl: url, logoKey: key("logos", "logo.png") }, A)).toMatchObject([{ key: key("logos", "logo.png"), module: "logos", record: "Toitures" }]);
  });

  it("ignores another company's keys, working copies and plain text", () => {
    expect(fileRecordsOf({ a: key("documents", "x.pdf", "b".repeat(24)), b: `companies/${A}/exports/e.zip`, c: key("restore", "r.pdf"), departmentKey: "toiture", website: "https://example.com/a.pdf" }, A)).toEqual([]);
  });
});

describe("matchFile", () => {
  const row = (change: Partial<FileRecord>): FileRecord => ({ key: key("documents", "plan.pdf"), module: "documents", record: null, fileName: "Plan.pdf", size: 100, sha256: null, generated: false, ...change });
  const file = { sha256: SHA, size: 100, fileName: "plan.PDF" };

  it("takes the same content for certain, whatever the name", () => {
    expect(matchFile({ ...file, fileName: "scan0001.pdf" }, [row({ sha256: SHA }), row({ sha256: "2".repeat(64) })]).exact).toHaveLength(1);
  });

  it("only proposes the same name and size without a fingerprint; never a file with another fingerprint", () => {
    expect(matchFile(file, [row({})])).toMatchObject({ exact: [], likely: [{}] });
    expect(matchFile(file, [row({ size: 101 }), row({ fileName: "Other.pdf", key: key("documents", "other.pdf") }), row({ sha256: "2".repeat(64) }), row({ generated: true })]).likely).toEqual([]);
  });

  it("compares names without accents, case and spaces", () => {
    expect(plainFileName("26-20482 Etanchéité.PDF")).toBe(plainFileName("26-20482 etancheite.pdf"));
  });
});

it("names every module in both languages, and knows every storage area", () => {
  for (const messages of [fileMessages.en, fileMessages.fr]) for (const name of FILE_MODULES) expect(messages.fileRecovery.modules[name]).toBeTruthy();
  // Areas without a module of their own are shown under « Other » on purpose.
  const other = STORAGE_AREAS.filter((area) => fileRecordsOf({ storageKey: key(area, "f.pdf") }, A)[0]?.module === "other");
  expect([...other].sort()).toEqual(["absences", "feedback", "uploads"]);
});
