/**
 * M05/B1: loads what GET /api/planning shows, one query per collection, each starting with { companyId } and a
 * date-overlap condition, with projections only; buildPlanning() does the rest in memory (lib/planning/build-planning.ts).
 * Money never leaves this module: work-item amounts are reduced to progress sums here.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Client from "@/db/models/Client";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { escapeRegex } from "@/lib/custom-fields/values";
import { buildPlanning, type PlanningResult, type WorkItemProgressInput } from "@/lib/planning/build-planning";
import { addDays, dateToDay, dayToDate, PLANNING_ACTIVE_STATUSES, PLANNING_UPCOMING_DAYS, type AssignmentRole } from "@/lib/planning/constants";
import type { ProjectStatusValue } from "@/lib/projects/status";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import type { PlanningQuery } from "@/validators/planning.schema";
import { getActiveWorkflow } from "@/db/repository/workflow";
import { projectStep } from "@/lib/projects/step-status";
import type { WorkflowStepLike } from "@/lib/workflows/constants";

type ObjectIdT = mongoose.Types.ObjectId;

/** Active company members that appear in planning (people rows, pickers). */
export function plannableUserFilter(companyId: ObjectIdT): Record<string, unknown> {
  return {
    companyId,
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
    role: { $nin: ["external_accountant", "super_admin"] },
  };
}

type ProjectRow = {
  _id: ObjectIdT;
  number: string;
  name: string;
  status: ProjectStatusValue;
  workflowStep?: string | null;
  clientId: ObjectIdT;
  siteAddress?: { city?: string | null } | null;
  startDate?: Date | null;
  endDate?: Date | null;
  supervisorId?: ObjectIdT | null;
  teamUserIds?: ObjectIdT[] | null;
};

/** Work-item progress sums per project (items only, removed excluded; "done" counts as 100 %). */
export async function workItemProgressOf(companyId: ObjectIdT, projectIds: ObjectIdT[]): Promise<WorkItemProgressInput[]> {
  if (projectIds.length === 0) return [];
  const percent = {
    $cond: [{ $eq: ["$status", "done"] }, 100, { $min: [100, { $max: [0, { $ifNull: ["$completedPercent", 0] }] }] }],
  };
  const rows = await WorkItem.aggregate<{ _id: ObjectIdT; count: number; percentSum: number; amount: number; weightedAmount: number }>([
    { $match: { companyId, projectId: { $in: projectIds }, kind: "item", status: { $ne: "removed" }, deletedAt: null } },
    {
      $group: {
        _id: "$projectId",
        count: { $sum: 1 },
        percentSum: { $sum: percent },
        amount: { $sum: { $ifNull: ["$contractAmountExcludingTax", 0] } },
        weightedAmount: { $sum: { $multiply: [{ $ifNull: ["$contractAmountExcludingTax", 0] }, percent] } },
      },
    },
  ]);
  return rows.map((row) => ({ projectId: String(row._id), count: row.count, percentSum: row.percentSum, amount: row.amount, weightedAmount: row.weightedAmount }));
}

export async function loadPlanning(params: {
  companyId: string;
  scope: TenantScope;
  query: Pick<PlanningQuery, "from" | "to" | "granularity" | "supervisorId" | "status" | "search"> & { step?: string | null };
  today: string;
  canViewFinancials: boolean;
}): Promise<PlanningResult> {
  await ConnectDb();
  const companyId = new mongoose.Types.ObjectId(params.companyId);
  const { from, to } = params.query;
  const today = params.today;
  // Assignments and absences cover today too, for the "today" totals.
  const windowStart = from < today ? from : today;
  const windowEnd = to > today ? to : today;
  const upcomingEnd = addDays(from, PLANNING_UPCOMING_DAYS);
  const projectEnd = upcomingEnd > to ? upcomingEnd : to;

  const statuses = params.query.status
    ? (PLANNING_ACTIVE_STATUSES as readonly string[]).includes(params.query.status)
      ? [params.query.status]
      : []
    : [...PLANNING_ACTIVE_STATUSES];
  const projectFilter: Record<string, unknown> = {
    companyId,
    deletedAt: null,
    status: { $in: statuses },
    $and: [
      { $or: [{ startDate: null }, { startDate: { $lte: dayToDate(projectEnd) } }] },
      { $or: [{ endDate: null }, { endDate: { $gte: dayToDate(from) } }] },
    ],
  };
  if (params.query.supervisorId) projectFilter.supervisorId = new mongoose.Types.ObjectId(params.query.supervisorId);
  if (params.query.search) {
    const pattern = new RegExp(escapeRegex(params.query.search), "i");
    (projectFilter.$and as unknown[]).push({ $or: [{ name: pattern }, { number: pattern }] });
  }

  const [allProjects, assignments, absences, users, assignable] = await Promise.all([
    Project.find(projectFilter).select("_id number name status workflowStep clientId siteAddress.city startDate endDate supervisorId teamUserIds").limit(1000).lean<ProjectRow[]>(),
    ProjectAssignment.find({ companyId, startDate: { $lte: dayToDate(windowEnd) }, endDate: { $gte: dayToDate(windowStart) }, deletedAt: null })
      .select("_id projectId userId role startDate endDate")
      .lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; userId: ObjectIdT; role: AssignmentRole; startDate: Date; endDate: Date }>>(),
    AbsenceRequest.find({ companyId, userId: { $ne: null }, status: { $in: ["pending", "approved"] }, startDate: { $lte: dayToDate(windowEnd) }, endDate: { $gte: dayToDate(windowStart) } })
      .select("_id userId type status startDate endDate halfDayStart halfDayEnd")
      .lean<Array<{ _id: ObjectIdT; userId: ObjectIdT; type: string; status: "pending" | "approved"; startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>(),
    User.find(plannableUserFilter(companyId)).select("_id name jobTitle").sort({ name: 1, _id: 1 }).limit(1000).lean<Array<{ _id: ObjectIdT; name: string; jobTitle?: string | null }>>(),
    // Test report v3 I19: people can be planned on every chantier that is not over, whatever the filters or the 30 days.
    Project.find({ companyId, deletedAt: null, status: { $in: [...PLANNING_ACTIVE_STATUSES] }, $or: [{ endDate: null }, { endDate: { $gte: dayToDate(from) } }] })
      .select("_id number name startDate")
      .sort({ startDate: 1, number: 1 })
      .limit(300)
      .lean<Array<{ _id: ObjectIdT; number: string; name: string; startDate?: Date | null }>>(),
  ]);
  // Test report v3 C3: the step filter follows the chantier journey (the step the list and the chantier page show).
  const journey = params.query.step ? await getActiveWorkflow(companyId, "project") : null;
  const projects = params.query.step
    ? allProjects.filter((project) => journey !== null && projectStep({ steps: (journey.steps ?? []) as WorkflowStepLike[] }, project) === params.query.step)
    : allProjects;

  // Projects only referenced by an assignment (e.g. on hold) still need a label in the people view.
  const known = new Set(projects.map((row) => String(row._id)));
  const missing = [...new Set(assignments.map((row) => String(row.projectId)))].filter((id) => !known.has(id));
  const referenced = missing.length
    ? await Project.find({ _id: { $in: missing.map((id) => new mongoose.Types.ObjectId(id)) }, companyId, deletedAt: null })
        .select("_id number name status workflowStep clientId siteAddress.city startDate endDate supervisorId")
        .lean<ProjectRow[]>()
    : [];
  const liveProjectIds = new Set([...projects, ...referenced].map((row) => String(row._id)));

  const clientIds = [...new Set(projects.map((row) => String(row.clientId)))].map((id) => new mongoose.Types.ObjectId(id));
  const [clients, progress] = await Promise.all([
    clientIds.length
      ? Client.find(scopedFilter(params.scope, "user", { _id: { $in: clientIds } }))
          .select("_id companyName fullName")
          .lean<Array<{ _id: ObjectIdT; companyName?: string | null; fullName?: string | null }>>()
      : Promise.resolve([]),
    workItemProgressOf(companyId, projects.map((row) => row._id)),
  ]);
  const clientNames = new Map(clients.map((row) => [String(row._id), row.companyName || row.fullName || ""]));
  const userNames = new Map(users.map((row) => [String(row._id), row.name]));
  const missingSupervisors = [...new Set(projects.map((row) => (row.supervisorId ? String(row.supervisorId) : "")))].filter((id) => id && !userNames.has(id));
  if (missingSupervisors.length) {
    const rows = await User.find({ _id: { $in: missingSupervisors.map((id) => new mongoose.Types.ObjectId(id)) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>();
    for (const row of rows) userNames.set(String(row._id), row.name);
  }

  return buildPlanning({
    from,
    to,
    granularity: params.query.granularity,
    today,
    canViewFinancials: params.canViewFinancials,
    projects: projects.map((row) => ({
      _id: String(row._id),
      number: row.number,
      name: row.name,
      status: row.status,
      ...(row.workflowStep ? { workflowStep: row.workflowStep } : {}),
      clientName: clientNames.get(String(row.clientId)) || null,
      siteCity: row.siteAddress?.city ?? null,
      supervisor: row.supervisorId && userNames.has(String(row.supervisorId)) ? { id: String(row.supervisorId), name: userNames.get(String(row.supervisorId)) as string } : null,
      startDate: row.startDate ? dateToDay(row.startDate) : null,
      endDate: row.endDate ? dateToDay(row.endDate) : null,
      team: [...(row.supervisorId ? [String(row.supervisorId)] : []), ...(row.teamUserIds ?? []).map(String)],
    })),
    assignableSites: assignable.map((row) => ({ id: String(row._id), number: row.number, name: row.name, startDate: row.startDate ? dateToDay(row.startDate) : null })),
    extraProjectLabels: Object.fromEntries(referenced.map((row) => [String(row._id), { number: row.number, name: row.name }])),
    assignments: assignments
      .filter((row) => liveProjectIds.has(String(row.projectId)))
      .map((row) => ({ _id: String(row._id), projectId: String(row.projectId), userId: String(row.userId), role: row.role, startDate: dateToDay(row.startDate), endDate: dateToDay(row.endDate) })),
    absences: absences.map((row) => ({
      _id: String(row._id),
      userId: String(row.userId),
      type: row.type,
      status: row.status,
      startDate: dateToDay(row.startDate),
      endDate: dateToDay(row.endDate),
      halfDayStart: Boolean(row.halfDayStart),
      halfDayEnd: Boolean(row.halfDayEnd),
    })),
    users: users.map((row) => ({ _id: String(row._id), name: row.name, jobTitle: row.jobTitle ?? null })),
    workItemProgress: progress,
  });
}
