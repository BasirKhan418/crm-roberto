/**
 * Licence change hook (db/repository/subscriptions.ts updateSubscription): a company under the trial rules that the
 * Super Admin moves to a paid plan (any plan but "trial", status active) becomes "converted" at once: quotas,
 * restrictions and the read-only mode stop; what it created during the trial stays marked as test documents.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import { recordAuditLog } from "@/db/repository/audit";
import { clearTrialCache } from "@/db/repository/trial-cache";
import { TRIAL_PLAN_KEY } from "@/lib/trial/config";

export async function syncTrialAfterLicenceChange(params: {
  companyId: string | mongoose.Types.ObjectId;
  planKey: string | null;
  status: string;
  actorId: string;
  now?: Date;
}): Promise<boolean> {
  if (!params.planKey || params.planKey === TRIAL_PLAN_KEY || params.status !== "active") return false;
  await ConnectDb();
  const now = params.now ?? new Date();
  const companyId = typeof params.companyId === "string" ? new mongoose.Types.ObjectId(params.companyId) : params.companyId;
  const result = await Company.updateOne(
    { _id: companyId, "trial.status": { $in: ["active", "expired"] } },
    { $set: { "trial.status": "converted", "trial.convertedAt": now, "trial.retentionEndsAt": null } }
  );
  clearTrialCache(companyId);
  if (result.modifiedCount !== 1) return false;
  await recordAuditLog({
    entityType: "subscription",
    entityId: String(companyId),
    companyId: String(companyId),
    action: "trial_converted",
    performedBy: params.actorId,
    fieldName: "trial",
    newValue: { planKey: params.planKey, convertedAt: now },
    source: "api",
  }).catch((error) => console.error("[trial] conversion audit failed", error));
  return true;
}
