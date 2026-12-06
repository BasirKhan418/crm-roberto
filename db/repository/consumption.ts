/**
 * Monthly resource consumption per company (UsageCounter), for the Super Admin commercial dashboard. Recording never
 * throws and never blocks the caller's work.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import UsageCounter, { type ConsumptionMetric } from "@/db/models/UsageCounter";
import { usagePeriod } from "@/lib/usage/quotas";

export async function recordConsumption(companyId: string | mongoose.Types.ObjectId | null | undefined, metric: ConsumptionMetric, increment = 1, now: Date = new Date()): Promise<void> {
  try {
    if (!companyId || !mongoose.Types.ObjectId.isValid(String(companyId)) || !(increment > 0)) return;
    await ConnectDb();
    await UsageCounter.updateOne(
      { companyId: new mongoose.Types.ObjectId(String(companyId)), period: usagePeriod(now), metric },
      { $inc: { count: increment } },
      { upsert: true }
    );
  } catch (error) {
    console.error("[consumption] not recorded", { metric, error: error instanceof Error ? error.message : String(error) });
  }
}
