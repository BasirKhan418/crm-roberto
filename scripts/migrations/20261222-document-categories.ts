/**
 * Client spec 21 Dec 2026 §3.7 — document categories. The app already shows every existing document in the right
 * default category through its legacy `category` (lib/documents/categories.ts), so this migration is OPTIONAL: it
 * seeds the default categories of every company (company + site areas) and writes `categoryId` on the documents
 * that map to a default, so the data no longer depends on the legacy mapping. Documents that map to nothing stay in
 * « Autres » (categoryId null). Never touches a document that already has a category.
 *
 * Safety protocol (same as the other migrations):
 *   1. prints the target DB host; refuses a production host unless --i-know-this-is-production (human only),
 *   2. dry run by default; --apply writes (requires --backup-path <existing path>),
 *   3. idempotent (a second run finds nothing to change),
 *   4. writes a JSON report to exports/migrations/document-categories-<timestamp>.json,
 *   5. --rollback <report.json> puts categoryId back to null on the documents it set.
 *
 *   npm run migrate:document-categories                                  # dry run
 *   npm run migrate:document-categories -- --apply --backup-path <dir>   # write
 *   npm run migrate:document-categories -- --rollback <report.json>      # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import DocumentCategoryModel from "@/db/models/DocumentCategory";
import { ensureDefaultCategories } from "@/db/repository/document-category";
import { legacySystemKey, type DocumentCategoryScope } from "@/lib/documents/categories";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "document-categories";

type Mode = "dry-run" | "apply" | "rollback";
type Change = { companyId: string; documentId: string; categoryId: string; systemKey: string };
export type DocumentCategoriesReport = { migration: string; mode: Mode; dbHost: string; at: string; counts: { companies: number; documents: number; changed: number; others: number }; changes: Change[]; message: string };

export async function runDocumentCategoriesMigration(options: { mode: Mode; backupPath?: string | null; rollbackReportPath?: string | null; dbHost: string; reportDir?: string }): Promise<{ report: DocumentCategoriesReport; reportPath: string }> {
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  await fs.mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const report: DocumentCategoriesReport = { migration: MIGRATION_NAME, mode: options.mode, dbHost: options.dbHost, at: new Date().toISOString(), counts: { companies: 0, documents: 0, changed: 0, others: 0 }, changes: [], message: "" };

  if (options.mode === "rollback") {
    const previous = JSON.parse(await fs.readFile(options.rollbackReportPath as string, "utf8")) as DocumentCategoriesReport;
    for (const change of previous.changes) {
      const result = await DocumentModel.updateOne(
        { _id: new mongoose.Types.ObjectId(change.documentId), companyId: new mongoose.Types.ObjectId(change.companyId), categoryId: new mongoose.Types.ObjectId(change.categoryId) },
        { $set: { categoryId: null } },
        { timestamps: false }
      );
      if (result.modifiedCount === 1) report.changes.push(change);
    }
    report.counts.changed = report.changes.length;
    report.message = `Rolled back ${report.changes.length} document(s).`;
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
    return { report, reportPath };
  }
  if (options.mode === "apply" && (!options.backupPath || !existsSync(options.backupPath))) throw new Error("--apply requires --backup-path <existing path> (run npm run export:mongodb-json first)");

  const companies = await Company.find({ deletedAt: null }).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  report.counts.companies = companies.length;
  for (const company of companies) {
    if (options.mode === "apply") {
      await ensureDefaultCategories(company._id, "company");
      await ensureDefaultCategories(company._id, "project");
    }
    const defaults = await DocumentCategoryModel.find({ companyId: company._id, systemKey: { $type: "string" }, deletedAt: null }).select("_id scope systemKey").lean<Array<{ _id: mongoose.Types.ObjectId; scope: DocumentCategoryScope; systemKey: string }>>();
    const cursor = DocumentModel.find({ companyId: company._id, deletedAt: null, categoryId: null }).select("_id projectId category adminType immutable").lean().cursor();
    for await (const row of cursor as AsyncIterable<{ _id: mongoose.Types.ObjectId; projectId?: unknown; category?: string; adminType?: string | null; immutable?: boolean }>) {
      report.counts.documents += 1;
      const scope: DocumentCategoryScope = row.projectId ? "project" : "company";
      const key = legacySystemKey(scope, row);
      // Dry run on a company not seeded yet: report the key (the category is created by --apply).
      const target = key ? defaults.find((item) => item.scope === scope && item.systemKey === key) : null;
      if (!key || (options.mode === "apply" && !target)) {
        report.counts.others += 1;
        continue;
      }
      const categoryId = target ? String(target._id) : `(new ${scope}:${key})`;
      if (options.mode === "apply") {
        const result = await DocumentModel.updateOne({ _id: row._id, companyId: company._id, categoryId: null }, { $set: { categoryId: target!._id } }, { timestamps: false });
        if (result.modifiedCount !== 1) continue;
      }
      report.changes.push({ companyId: String(company._id), documentId: String(row._id), categoryId, systemKey: key });
    }
  }
  report.counts.changed = report.changes.length;
  report.message = options.mode === "apply" ? `Filed ${report.changes.length} document(s); ${report.counts.others} stay in « Autres ».` : `Dry run: ${report.changes.length} document(s) would be filed; ${report.counts.others} stay in « Autres ». Nothing written.`;
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  return { report, reportPath };
}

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
    console.error(`[${MIGRATION_NAME}] Refusing to run against a production host (${host}). Pass --i-know-this-is-production (human only).`);
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const { report, reportPath } = await runDocumentCategoriesMigration({ mode, backupPath: argValue(argv, "--backup-path"), rollbackReportPath, dbHost: host });
    const c = report.counts;
    console.log(`[${MIGRATION_NAME}] companies ${c.companies} · documents without category ${c.documents} · ${mode === "apply" ? "filed" : "would file"} ${c.changed} · « Autres » ${c.others}`);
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

if (process.argv[1] && /20261222-document-categories/.test(process.argv[1])) void main();
