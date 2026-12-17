/**
 * Client report 17 Dec 2026 (R2): a time entry without `costRateSnapshot` (logged before the worker had an hourly
 * cost rate) used to count as 0 cost. Readers now fall back to the worker's CURRENT `hourlyCostRate`; an entry
 * still counts as "without rate" only when neither exists. scripts/backfill-time-entry-cost-rate.ts writes the
 * fallback into the snapshots once (dry run by default).
 */
import mongoose, { type PipelineStage } from "mongoose";

import User from "@/db/models/User";

export { effectiveCostRate } from "@/lib/profitability/compute";

type ObjectIdT = mongoose.Types.ObjectId;

/**
 * Aggregation stages placed right after a TimeEntry `$match` (which already filters { companyId }): replaces a null
 * `costRateSnapshot` with the worker's current `hourlyCostRate` (same company), so every later stage
 * (labourCostCentsExpression, grouping by rate) sees the effective rate. Nothing is written.
 */
export function fallbackCostRateStages(companyId: ObjectIdT): PipelineStage[] {
  return [
    {
      $lookup: {
        from: User.collection.name,
        let: { uid: "$userId" },
        pipeline: [
          { $match: { companyId } },
          { $match: { $expr: { $eq: ["$_id", "$$uid"] } } },
          { $project: { _id: 0, hourlyCostRate: 1 } },
        ],
        as: "_rateUser",
      },
    },
    {
      $addFields: {
        costRateSnapshot: {
          $cond: [
            { $isNumber: "$costRateSnapshot" },
            "$costRateSnapshot",
            { $ifNull: [{ $arrayElemAt: ["$_rateUser.hourlyCostRate", 0] }, null] },
          ],
        },
      },
    },
    { $project: { _rateUser: 0 } },
  ];
}
