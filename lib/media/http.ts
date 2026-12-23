/**
 * M06/B5: shared helpers of the project media + timeline routes (route files export only HTTP handlers).
 */
import { NextResponse } from "next/server";

import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { canViewMaterialCost } from "@/lib/materials/cost-access";
import { assertProjectAccess, type ProjectAccessResult } from "@/lib/projects/access";
import type { ProjectWriteAction } from "@/lib/projects/status";
import type { TimelineViewer } from "@/lib/projects/timeline";
import { projectReadOnlyResponse } from "@/lib/projects/write-guard";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import { QuotaExceededError, quotaExceededResponse } from "@/lib/usage/quotas";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** Project gate of every media / timeline route (404 for another company's, a deleted or an unreachable project). */
export async function projectGate(
  auth: Granted,
  projectId: string,
  options: { write?: boolean | ProjectWriteAction } = {}
): Promise<{ ok: true; access: Extract<ProjectAccessResult, { ok: true }> } | { ok: false; response: NextResponse }> {
  const access = await assertProjectAccess({ companyId: auth.companyObjectId, projectId, userId: auth.user.id, role: auth.user.role });
  if (!access.ok) return { ok: false, response: NextResponse.json({ success: false, message: access.message }, { status: 404 }) };
  // Client report 18 Dec 2026 I4: no new photo, caption change, deletion or reprocessing on a cancelled or closed
  // project (shared assertProjectWritable). The completion report picks its photos among the existing ones.
  if (options.write) {
    const refusal = projectReadOnlyResponse(access.project, options.write === true ? "write" : options.write);
    if (refusal) return { ok: false, response: refusal };
  }
  return { ok: true, access };
}

/** projectMedia:manage of the caller + who they are (for delete / share / reprocess rules). */
export function mediaActorOf(auth: Granted) {
  return { userId: auth.user.id, canManage: auth.permissions.canManage, name: String(auth.user.name ?? "") };
}

/** A QuotaExceededError becomes the 402 body of M06 §4.3; anything else is rethrown. */
export function quotaResponseOrThrow(error: unknown): NextResponse {
  if (error instanceof QuotaExceededError) return quotaExceededResponse(error);
  throw error;
}

/** What the caller may see on the timeline (module permissions with role-matrix overrides, M06-D5, M06-D10). */
export async function timelineViewerOf(auth: Granted): Promise<TimelineViewer> {
  const base = { companyId: auth.companyId, role: auth.user.role, featureFlags: auth.company.featureFlags };
  const [chat, materials, projects, materialCost, financials, progress, amendments, invoices, tasks, documents, planning, completion] = await Promise.all([
    getEffectiveModulePermissions({ ...base, moduleKey: "projectChat" }),
    getEffectiveModulePermissions({ ...base, moduleKey: "materials" }),
    getEffectiveModulePermissions({ ...base, moduleKey: "projects" }),
    canViewMaterialCost(auth),
    canViewProjectFinancials(auth),
    // M07/B3–B4: progress entries and amendment events on the timeline.
    getEffectiveModulePermissions({ ...base, moduleKey: "progress" }),
    getEffectiveModulePermissions({ ...base, moduleKey: "amendments" }),
    // M07/B7 (lead): issued project invoices and credit notes (invoices:view AND projectFinancials:view).
    getEffectiveModulePermissions({ ...base, moduleKey: "invoices" }),
    // Client list 23 Dec 2026 §7: work orders, documents, planned people and the reception report.
    getEffectiveModulePermissions({ ...base, moduleKey: "tasks" }),
    getEffectiveModulePermissions({ ...base, moduleKey: "documents" }),
    getEffectiveModulePermissions({ ...base, moduleKey: "planning" }),
    getEffectiveModulePermissions({ ...base, moduleKey: "completion" }),
  ]);
  return {
    userId: auth.user.id,
    canViewChat: chat.canView,
    canManageChat: chat.canManage,
    canViewStock: materials.canView,
    canViewAudit: projects.canView,
    canViewMaterialCost: materialCost,
    canViewProjectFinancials: financials,
    canViewProgress: progress.canView,
    canViewAmendments: amendments.canView,
    canViewInvoices: invoices.canView && financials,
    tasks: tasks.canView ? { userId: auth.user.id, role: auth.user.role ?? "", canManage: tasks.canManage } : null,
    canViewDocuments: documents.canView,
    canViewPlanning: planning.canView,
    canViewCompletion: completion.canView,
  };
}
