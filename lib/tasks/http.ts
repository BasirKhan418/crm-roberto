/**
 * M03/B2: shared helpers of the task routes (Business Center). Errors reuse lib/projects/http.ts.
 */
import type { TaskAccess } from "@/db/repository/task";
// M03-D2: every task route registers the Task module for the workflow create_task automation (side effect).
import "@/lib/tasks/register-workflow-task-creator";
import type { CompanyRouteAccess } from "@/lib/company-route-access";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** Visibility context of the caller; `auth` must come from a tasks:* authorization (permissions = tasks module). */
export function taskAccessOf(auth: Granted, canManage = auth.permissions.canManage): TaskAccess {
  return { userId: auth.user.id, role: String(auth.user.role ?? ""), canManage };
}
