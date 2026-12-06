/**
 * Every generated document PDF of a company goes through finalizeCompanyPdf:
 * - counted as a generated document (monthly consumption; during an active trial also against the "documents"
 *   quota, once per document: regenerating the same PDF is free);
 * - watermarked DEMO / TEST when the document belongs to the trial (created during it, or flagged as a test
 *   document), for good, even after the company subscribed.
 */
import type mongoose from "mongoose";

import { recordConsumption } from "@/db/repository/consumption";
import { assertTrialQuota, companyTrialPhase, loadCompanyTrial } from "@/db/repository/trial";
import { isTrialPeriodDocument } from "@/lib/trial/config";
import { applyTrialWatermark } from "@/lib/trial/watermark";

type IdLike = string | mongoose.Types.ObjectId;

/** True when the document's PDF must carry the watermark. */
export async function isTrialDocument(params: { companyId: IdLike | null | undefined; createdAt?: Date | string | null; isTestDocument?: boolean | null }): Promise<boolean> {
  if (params.isTestDocument) return true;
  if (!params.companyId) return false;
  const trial = await loadCompanyTrial(params.companyId);
  return isTrialPeriodDocument(trial, params.createdAt ?? null);
}

/**
 * Counts and (when needed) watermarks a freshly rendered PDF. Throws TrialLimitError when an active trial has used
 * all its documents (the route answers 402 with trialErrorResponse).
 */
export async function finalizeCompanyPdf(params: {
  companyId: IdLike | null | undefined;
  /** Stable id of the document ("quote:<id>", "invoice:<id>", …): one quota unit per document. */
  documentKey: string;
  createdAt?: Date | string | null;
  isTestDocument?: boolean | null;
  pdf: Buffer;
}): Promise<Buffer> {
  if (!params.companyId) return params.pdf;
  if ((await companyTrialPhase(params.companyId)) === "active") {
    await assertTrialQuota(params.companyId, "documents", params.documentKey);
  }
  void recordConsumption(params.companyId, "documents");
  const watermark = await isTrialDocument(params);
  return watermark ? applyTrialWatermark(params.pdf) : params.pdf;
}
