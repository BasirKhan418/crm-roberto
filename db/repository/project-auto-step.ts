/**
 * Client report 16 Dec 2026, B8: the project's step follows what happens on site.
 *
 *   first progress entered  → the first "in progress" step (status in_progress)
 *   reception report signed → the "acceptance / réception" step
 *
 * Only ever moves forward, never touches a project on hold, cancelled or finished, and never throws: the progress or the
 * signature it follows must not fail because of it. A company without project steps gets the status change only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";
import { recordAuditLog } from "@/db/repository/audit";
import { getActiveWorkflow } from "@/db/repository/workflow";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import type { ProjectStatusValue } from "@/lib/projects/status";
import { projectStep, statusForStep, stepForStatus } from "@/lib/projects/step-status";
import { findStep } from "@/lib/workflows/engine";
import type { WorkflowDefinitionLike } from "@/lib/workflows/constants";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;

export type AutoStepTarget = "in_progress" | "task_progress" | "acceptance";

/**
 * Step keys of the trade templates that mean "work received by the customer". Garage QA report 18 Dec 2026 (G1): a
 * signed quality control & delivery report puts a garage repair order on « Restitué » ("delivered").
 */
const ACCEPTANCE_KEYS = ["acceptance", "reception", "handover", "delivered"];

const RANK: Partial<Record<ProjectStatusValue, number>> = { draft: 0, planned: 1, in_progress: 2, completed: 3 };

const AUTO_COMMENT: Record<AutoStepTarget, string> = {
  in_progress: "Automatique : premier avancement saisi / first progress entered",
  task_progress: "Automatique : tâche commencée ou terminée / task started or finished",
  acceptance: "Automatique : PV de réception signé / reception report signed",
};

/** The step to reach for this event, or null when the trade has none. Pure. */
export function autoStepFor(def: Pick<WorkflowDefinitionLike, "steps">, target: AutoStepTarget): string | null {
  if (target === "in_progress" || target === "task_progress") return stepForStatus(def, "in_progress");
  const step = (def.steps ?? []).find((item) => ACCEPTANCE_KEYS.includes(item.key));
  return step?.key ?? null;
}

/** Whether a project at `current` (and `status`) should move to `next`: only forward, only while it is running. Pure. */
export function shouldAdvance(def: Pick<WorkflowDefinitionLike, "steps">, current: string | null, status: ProjectStatusValue, next: string): boolean {
  if (!(status in RANK) || status === "completed") return false;
  const to = findStep(def, next);
  if (!to) return false;
  const from = findStep(def, current);
  return !from || to.order > from.order;
}

export async function advanceProjectStep(params: { companyId: IdLike; projectId: IdLike; target: AutoStepTarget; userId?: IdLike | null }): Promise<void> {
  try {
    await ConnectDb();
    const companyId = new mongoose.Types.ObjectId(String(params.companyId));
    const projectId = new mongoose.Types.ObjectId(String(params.projectId));
    const project = await Project.findOne({ _id: projectId, companyId, deletedAt: null })
      .select("_id status workflowStep")
      .lean<{ _id: ObjectIdT; status: ProjectStatusValue; workflowStep?: string | null } | null>();
    if (!project) return;

    const def = await getActiveWorkflow(companyId, "project");
    let set: Record<string, unknown> | null = null;
    let from: string | null = null;
    let to: string | null = null;
    if (def) {
      from = projectStep(def, project);
      to = autoStepFor(def, params.target);
      if (!to || !shouldAdvance(def, from, project.status, to)) return;
      const status = statusForStep(def, to);
      set = { workflowStep: to, ...(status ? { status } : {}) };
    } else {
      // No project steps: only "planned → in progress" has a meaning.
      if (params.target === "acceptance" || (project.status !== "planned" && project.status !== "draft")) return;
      set = { status: "in_progress" };
    }

    const by = params.userId ? new mongoose.Types.ObjectId(String(params.userId)) : null;
    const update = await Project.updateOne(
      { _id: project._id, companyId, status: project.status, workflowStep: project.workflowStep ?? null },
      {
        $set: set,
        ...(to ? { $push: { workflowHistory: { from, to, by, at: new Date(), comment: AUTO_COMMENT[params.target] } } } : {}),
      }
    );
    if (update.modifiedCount !== 1) return;

    if (by && set.status && set.status !== project.status) {
      await recordAuditLog({
        entityType: "project",
        entityId: String(project._id),
        companyId: String(companyId),
        action: "status_changed",
        performedBy: String(by),
        fieldName: "status",
        oldValue: project.status,
        newValue: set.status,
      });
    }
    await invalidatePlanningCache(companyId);
    await invalidateConstructionDashboard(companyId);
  } catch (error) {
    console.error("[project] automatic step change failed", { projectId: String(params.projectId), target: params.target, error });
  }
}
