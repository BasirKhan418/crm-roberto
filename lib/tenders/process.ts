/**
 * M04: runs one tender extraction job (BullMQ worker or the inline mode). Loads the tender by {_id, companyId},
 * moves it to "extracting", reads the original (never modified), runs the pipeline, stores rows + stats + the
 * immutable snapshot (rowsOriginal) and moves it to "review". On error: "failed" with a user-safe message; the
 * original stays untouched and the tender can be retried.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import TenderDocument from "@/db/models/TenderDocument";
import type { TenderRecord } from "@/db/repository/tender";
import { normalizeCompanyFeatureFlags, type CompanyFeatureFlags } from "@/lib/company-features";
import { resolvedFeatureFlagsOf } from "@/lib/modules/entitlements";
import { getStorageDriver } from "@/lib/storage/driver";
import { MAX_TENDER_ROWS } from "@/lib/tenders/constants";
import { TenderExtractionError, userSafeTenderError } from "@/lib/tenders/errors";
import { readAndHash } from "@/lib/tenders/inspect";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import { computeTenderStats } from "@/lib/tenders/stats";
import { TENDER_ZONES_VERSION } from "@/lib/tenders/zones";

export type ProcessTenderResult = { status: "review" | "failed" | "skipped"; durationMs: number; rowCount: number; error?: string };

export async function processTenderExtraction(params: {
  companyId: string;
  tenderId: string;
  /** Called with 0–100 (BullMQ job.updateProgress in the worker). */
  onProgress?: (percent: number) => Promise<void> | void;
}): Promise<ProcessTenderResult> {
  await ConnectDb();
  const started = Date.now();
  const companyId = new mongoose.Types.ObjectId(params.companyId);
  const tenderId = new mongoose.Types.ObjectId(params.tenderId);
  const filter = { _id: tenderId, companyId, deletedAt: null };

  const claimed = await TenderDocument.findOneAndUpdate(
    { ...filter, status: { $in: ["uploaded", "queued", "extracting"] } },
    { $set: { status: "extracting", "extraction.startedAt": new Date(), "extraction.error": null, "extraction.progress": 0 }, $inc: { "extraction.attempts": 1 } },
    { returnDocument: "after" }
  )
    .select("-rows -rowsOriginal")
    .lean<TenderRecord | null>();
  if (!claimed) return { status: "skipped", durationMs: Date.now() - started, rowCount: 0 };

  let lastProgress = -1;
  const progress = async (percent: number) => {
    const value = Math.max(0, Math.min(99, Math.round(percent)));
    if (value === lastProgress) return;
    lastProgress = value;
    await TenderDocument.updateOne({ ...filter, status: "extracting" }, { $set: { "extraction.progress": value } });
    await params.onProgress?.(value);
  };

  try {
    let bytes: Buffer;
    try {
      const read = await readAndHash(await getStorageDriver().getObjectStream(claimed.original.storageKey));
      if (!read.ok) throw new TenderExtractionError("file_unreadable", "too large");
      bytes = read.bytes;
    } catch (error) {
      if (error instanceof TenderExtractionError) throw error;
      throw new TenderExtractionError("original_missing");
    }

    // M09-D12: aiTenderImport from the entitlements (legacy flags when the company has no subscription).
    const company = await Company.findOne({ _id: companyId })
      .select("status deletedAt featureFlags")
      .lean<{ _id: mongoose.Types.ObjectId; status?: string; deletedAt?: Date | null; featureFlags?: Partial<CompanyFeatureFlags> } | null>();
    const resolved = company ? await resolvedFeatureFlagsOf(company) : null;
    const flags = resolved?.flagsIgnoringSuspension ?? normalizeCompanyFeatureFlags(company?.featureFlags);

    const result = await runTenderPipeline({
      sourceType: claimed.sourceType,
      mimeType: claimed.original.mimeType,
      fileName: claimed.original.fileName,
      bytes,
      aiEnabled: flags.aiTenderImport,
      onProgress: progress,
      companyId: String(companyId),
    });
    if (result.rows.length === 0) throw new TenderExtractionError("no_rows");
    if (result.rows.length > MAX_TENDER_ROWS) throw new TenderExtractionError("too_many_rows");

    const finishedAt = new Date();
    const durationMs = finishedAt.getTime() - started;
    await TenderDocument.updateOne(
      { ...filter, status: "extracting" },
      {
        $set: {
          status: "review",
          rows: result.rows,
          rowsOriginal: result.rows,
          documentInfo: result.documentInfo,
          // Client spec 21 Dec 2026 §2.3.
          zones: result.zones,
          zonesDetectedAt: finishedAt,
          zonesFilledAt: finishedAt,
          zonesVersion: TENDER_ZONES_VERSION,
          stats: computeTenderStats(result.rows),
          "extraction.method": result.method,
          "extraction.columnMap": result.columnMap,
          "extraction.removedHeaders": result.removedHeaders,
          "extraction.ocrMeanConfidence": result.ocrMeanConfidence,
          "extraction.aiModel": result.aiModel,
          "extraction.finishedAt": finishedAt,
          "extraction.durationMs": durationMs,
          "extraction.progress": 100,
          "extraction.error": null,
        },
      }
    );
    return { status: "review", durationMs, rowCount: result.rows.length };
  } catch (error) {
    const message = userSafeTenderError(error);
    if (!(error instanceof TenderExtractionError)) console.error("[tender-extraction]", params.tenderId, error);
    const finishedAt = new Date();
    await TenderDocument.updateOne(
      { ...filter, status: "extracting" },
      { $set: { status: "failed", "extraction.error": message, "extraction.finishedAt": finishedAt, "extraction.durationMs": finishedAt.getTime() - started } }
    );
    return { status: "failed", durationMs: finishedAt.getTime() - started, rowCount: 0, error: message };
  }
}
