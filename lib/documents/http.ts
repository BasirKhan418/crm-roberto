/**
 * M03/B4: shared helpers of the document routes.
 */
import type { DocumentAccess } from "@/db/repository/document";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** Project visibility (projects:manage) + clients:view (legacy attachments) of the caller of a documents:* route. */
export async function documentAccessOf(auth: Granted): Promise<DocumentAccess> {
  const common = { companyId: auth.companyId, role: auth.user.role, featureFlags: auth.company.featureFlags };
  const [projects, clients] = await Promise.all([
    getEffectiveModulePermissions({ ...common, moduleKey: "projects" }),
    getEffectiveModulePermissions({ ...common, moduleKey: "clients" }),
  ]);
  const role = String(auth.user.role ?? "");
  return { userId: auth.user.id, role, project: { userId: auth.user.id, role, canManage: projects.canManage }, canViewClients: clients.canView };
}
