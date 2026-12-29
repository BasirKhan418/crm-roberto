/**
 * Client report 17 Dec 2026 (R2): a time entry without `costRateSnapshot` (logged before the worker had an hourly
 * cost rate) used to count as 0 cost. Readers now fall back to the worker's CURRENT `hourlyCostRate`; an entry
 * still counts as "without rate" only when neither exists. scripts/backfill-time-entry-cost-rate.ts writes the
 * fallback into the snapshots once (dry run by default).
 */
import mongoose, { type PipelineStage } from "mongoose";

import Employee from "@/db/models/Employee";
import User from "@/db/models/User";
import { fullName } from "@/lib/hr/constants";

export { effectiveCostRate } from "@/lib/profitability/compute";

type ObjectIdT = mongoose.Types.ObjectId;

/** Who an entry belongs to in every total: the account, else the employee file (someone without an account). */
export const workerKey = { $ifNull: ["$userId", "$employeeId"] };
export const workerIdOf = (row: { userId?: ObjectIdT | null; employeeId?: ObjectIdT | null }): string => String(row.userId ?? row.employeeId ?? "");

/** Name and current cost rate per worker id (accounts and employee files of the company). */
export async function loadWorkers(companyId: ObjectIdT | { $in: ObjectIdT[] }, ids: readonly string[]): Promise<Map<string, { name: string; rate: number | null }>> {
  const list = [...new Set(ids)].filter(Boolean).map((id) => new mongoose.Types.ObjectId(id));
  if (list.length === 0) return new Map();
  const [users, employees] = await Promise.all([
    User.find({ _id: { $in: list }, companyId }).select("_id name hourlyCostRate").lean<Array<{ _id: ObjectIdT; name: string; hourlyCostRate?: number | null }>>(),
    Employee.find({ _id: { $in: list }, companyId }).select("_id firstName lastName hourlyCostRate").lean<Array<{ _id: ObjectIdT; firstName: string; lastName?: string; hourlyCostRate?: number | null }>>(),
  ]);
  return new Map([...employees.map((row) => [String(row._id), { name: fullName(row), rate: row.hourlyCostRate ?? null }] as const), ...users.map((row) => [String(row._id), { name: row.name, rate: row.hourlyCostRate ?? null }] as const)]);
}

/**
 * Aggregation stages placed right after a TimeEntry `$match` (which already filters { companyId }): replaces a null
 * `costRateSnapshot` with the current `hourlyCostRate` of the worker's account or employee file (same company), so every later stage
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
      $lookup: {
        from: Employee.collection.name,
        let: { eid: "$employeeId" },
        pipeline: [
          { $match: { companyId } },
          { $match: { $expr: { $eq: ["$_id", "$$eid"] } } },
          { $project: { _id: 0, hourlyCostRate: 1 } },
        ],
        as: "_rateEmployee",
      },
    },
    {
      $addFields: {
        costRateSnapshot: {
          $cond: [
            { $isNumber: "$costRateSnapshot" },
            "$costRateSnapshot",
            { $ifNull: [{ $arrayElemAt: ["$_rateUser.hourlyCostRate", 0] }, { $arrayElemAt: ["$_rateEmployee.hourlyCostRate", 0] }, null] },
          ],
        },
      },
    },
    { $project: { _rateUser: 0, _rateEmployee: 0 } },
  ];
}
