/**
 * M03/B1: extra checks for project / task records in the M02 workflow routes (transition, history):
 *  - the company's businessCenter feature must be on (403 "Feature disabled"), and
 *  - the record must be visible to the caller (team visibility, M03 §5 B1/B2) → otherwise 404.
 * Other entities pass through unchanged (null).
 */
import { NextResponse } from "next/server";

import { findVisibleProject } from "@/db/repository/project";
import { findVisibleTask } from "@/db/repository/task";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectAccessOf } from "@/lib/projects/http";
import { taskAccessOf } from "@/lib/tasks/http";
import type { WorkflowEntity } from "@/lib/workflows/constants";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/**
 * Visibility checks per Business Center entity. `auth` comes from the ENTITY's module authorization
 * (projects:edit / tasks:edit for a transition, view for the history), so permissions.canManage is that module's.
 */
type VisibilityCheck = (auth: Granted, recordId: string) => Promise<boolean>;
const checks: Partial<Record<WorkflowEntity, VisibilityCheck>> = {
  project: async (auth, recordId) =>
    Boolean(await findVisibleProject({ companyId: auth.companyObjectId, access: projectAccessOf(auth), id: recordId })),
  task: async (auth, recordId) =>
    Boolean(await findVisibleTask({ companyId: auth.companyObjectId, access: taskAccessOf(auth), id: recordId })),
};

export function registerBusinessCenterVisibility(entity: WorkflowEntity, check: VisibilityCheck) {
  checks[entity] = check;
}

const BUSINESS_CENTER_ENTITIES = new Set<WorkflowEntity>(["project", "task"]);

/** 403 "Feature disabled" for a project/task entity when businessCenter is off (checked before body validation). */
export function businessCenterFeatureDenied(auth: Granted, entity: unknown): NextResponse | null {
  if (typeof entity !== "string" || !BUSINESS_CENTER_ENTITIES.has(entity as WorkflowEntity)) return null;
  if (auth.company.featureFlags.businessCenter) return null;
  return NextResponse.json({ success: false, message: "Feature disabled" }, { status: 403 });
}

export async function businessCenterRecordGuard(auth: Granted, entity: WorkflowEntity, recordId: string): Promise<NextResponse | null> {
  if (!BUSINESS_CENTER_ENTITIES.has(entity)) return null;
  const denied = businessCenterFeatureDenied(auth, entity);
  if (denied) return denied;
  const check = checks[entity];
  if (check && !(await check(auth, recordId))) {
    return NextResponse.json({ success: false, message: createI18nKey("workflow.recordNotFound") }, { status: 404 });
  }
  return null;
}
