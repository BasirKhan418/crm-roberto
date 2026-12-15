/**
 * "Operations" block of the main dashboard: the figures of the company's daily work, whatever its industry. The
 * pipelines come from the company's active workflows, so a garage sees its repair orders (reception, diagnosis…) and an
 * IT company its support requests, without any industry-specific code. Only records the caller may open are counted;
 * no money.
 */
import mongoose, { type PipelineStage } from "mongoose";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Task from "@/db/models/Task";
import { projectVisibilityFilter, type ProjectAccess } from "@/db/repository/project";
import { taskVisibilityFilter, type TaskAccess } from "@/db/repository/task";
import { getActiveWorkflow } from "@/db/repository/workflow";
import type { OperationsPipeline, OperationsSummary } from "@/lib/dashboard/operations";
import { dayBounds } from "@/lib/tasks/dates";
import { OPEN_TASK_STATUSES } from "@/lib/tasks/constants";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { initialStep } from "@/lib/workflows/engine";


type Filter = Record<string, unknown>;
type Countable = { aggregate: (stages: PipelineStage[]) => PromiseLike<Array<{ _id: string | null; count: number }>> };

const withVisibility = (filter: Filter, visibility: Filter | null): Filter => (visibility ? { ...filter, $and: [visibility] } : filter);

/** Records per step of the entity's active workflow (null without one). No or unknown step = the initial step. */
async function pipelineFor(companyId: string, entity: OperationsPipeline["entity"], model: Countable, filter: Filter): Promise<OperationsPipeline | null> {
  const workflow = await getActiveWorkflow(companyId, entity);
  if (!workflow || workflow.steps.length === 0) return null;
  const first = initialStep(workflow)?.key ?? workflow.steps[0].key;
  const known = new Set(workflow.steps.map((step) => step.key));
  const counts = new Map<string, number>();
  for (const row of await model.aggregate([{ $match: filter }, { $group: { _id: "$workflowStep", count: { $sum: 1 } } }])) {
    const key = row._id && known.has(row._id) ? row._id : first;
    counts.set(key, (counts.get(key) ?? 0) + row.count);
  }
  return {
    entity,
    name: { en: workflow.name.en, fr: workflow.name.fr },
    steps: [...workflow.steps]
      .sort((a, b) => a.order - b.order)
      .map((step) => ({ key: step.key, label: { en: step.label.en, fr: step.label.fr }, color: step.color ?? "gray", count: counts.get(step.key) ?? 0 })),
  };
}

export async function getOperationsSummary(params: {
  companyId: string;
  scope: TenantScope;
  /** null = the caller may not view the module. */
  projects: ProjectAccess | null;
  tasks: TaskAccess | null;
  quotes: boolean;
  now?: Date;
}): Promise<Omit<OperationsSummary, "appointments">> {
  await ConnectDb();
  const companyId = new mongoose.Types.ObjectId(params.companyId);
  const { start, end } = dayBounds(params.now ?? new Date());
  const projectFilter = params.projects ? withVisibility({ companyId, deletedAt: null }, projectVisibilityFilter(params.projects)) : null;
  const taskFilter = params.tasks ? withVisibility({ companyId, deletedAt: null }, await taskVisibilityFilter(companyId, params.tasks)) : null;
  // Test report v3 I10: « en cours » is the Pilotage chantiers rule (isActiveAt): status in progress and started
  // (no start date, or one on or before today). Planned and on-hold projects are not counted.
  const activeProjects = projectFilter
    ? { ...projectFilter, status: "in_progress", $and: [...((projectFilter.$and as Filter[] | undefined) ?? []), { $or: [{ startDate: null }, { startDate: { $lt: end } }] }] }
    : null;
  const openTasks = taskFilter ? { ...taskFilter, status: { $in: [...OPEN_TASK_STATUSES] } } : null;

  const [projects, tasks, pipelines] = await Promise.all([
    activeProjects
      ? Promise.all([Project.countDocuments(activeProjects), Project.countDocuments({ ...activeProjects, endDate: { $ne: null, $lt: start } })]).then(([active, late]) => ({ active, late }))
      : null,
    openTasks
      ? Promise.all([
          Task.countDocuments(openTasks),
          Task.countDocuments({ ...openTasks, dueDate: { $gte: start, $lt: end } }),
          Task.countDocuments({ ...openTasks, dueDate: { $ne: null, $lt: start } }),
        ]).then(([open, today, overdue]) => ({ open, today, overdue }))
      : null,
    Promise.all([
      projectFilter ? pipelineFor(params.companyId, "project", Project as unknown as Countable, { ...projectFilter, status: { $ne: "cancelled" } }) : null,
      taskFilter ? pipelineFor(params.companyId, "task", Task as unknown as Countable, { ...taskFilter, status: { $ne: "cancelled" } }) : null,
      params.quotes ? pipelineFor(params.companyId, "quote", Quote as unknown as Countable, scopedFilter(params.scope, "user")) : null,
    ]),
  ]);
  return { projects, tasks, pipelines: pipelines.filter((row): row is OperationsPipeline => row !== null) };
}
