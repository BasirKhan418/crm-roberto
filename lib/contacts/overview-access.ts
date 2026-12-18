/**
 * What the caller may see on a 360° profile: each list follows the licence, the role matrix and the visibility rules
 * of its own module, exactly like the module's own page. Nothing is granted by opening a contact.
 */
import type { CalendarAccess } from '@/db/repository/calendar';
import type { DocumentAccess } from '@/db/repository/document';
import type { ProjectAccess } from '@/db/repository/project';
import type { TaskAccess } from '@/db/repository/task';
import type { CompanyFeatureKey } from '@/lib/company-features';
import type { CompanyRouteAccess } from '@/lib/company-route-access';
import { getExpensePermissionState } from '@/lib/expenses/access';
import { canViewMaterialCost } from '@/lib/materials/cost-access';
import type { PermissionModuleKey } from '@/lib/permissions';
import { accessibleProjectIds } from '@/lib/projects/access';
import { getEffectiveModulePermissions } from '@/lib/role-matrix';
import { getTicketPermissionState } from '@/lib/tickets/access';

type Granted = Extract<CompanyRouteAccess, { success: true }>;
type ReachableProjects = Awaited<ReturnType<typeof accessibleProjectIds>>;

export type OverviewAccess = {
  userId: string;
  tenders: boolean;
  projects: ProjectAccess | null;
  tasks: TaskAccess | null;
  calendar: CalendarAccess | null;
  planning: boolean;
  quotes: boolean;
  invoices: boolean;
  purchaseOrders: { showCost: boolean } | null;
  expenses: { ownOnly: boolean } | null;
  tickets: { ownOrAssignedOnly: boolean } | null;
  documents: DocumentAccess | null;
  /** Field staff: the projects they are on (null = every project). */
  reachableProjects: ReachableProjects;
};

export async function contactOverviewAccess(auth: Granted): Promise<OverviewAccess> {
  const flags = auth.company.featureFlags;
  const permissions = async (moduleKey: PermissionModuleKey, feature?: CompanyFeatureKey) => {
    if (feature && !flags[feature]) return null;
    const granted = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey, featureFlags: flags });
    return granted.canView ? granted : null;
  };
  const [tenders, projects, tasks, calendar, planning, quotes, invoices, orders, expenses, tickets, documents, clients, reachableProjects] = await Promise.all([
    permissions('tenders', 'construction'),
    permissions('projects', 'businessCenter'),
    permissions('tasks', 'businessCenter'),
    permissions('calendar', 'businessCenter'),
    permissions('planning', 'businessCenter'),
    permissions('quotes'),
    permissions('invoices'),
    permissions('purchaseOrders', 'construction'),
    permissions('expenses', 'expenses'),
    permissions('tickets', 'tickets'),
    permissions('documents', 'businessCenter'),
    permissions('clients'),
    accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role }),
  ]);
  const me = { userId: auth.user.id, role: String(auth.user.role ?? '') };
  const projectAccess: ProjectAccess = { ...me, canManage: projects?.canManage ?? false };
  return {
    userId: auth.user.id,
    tenders: Boolean(tenders),
    projects: projects ? projectAccess : null,
    tasks: tasks ? { ...me, canManage: tasks.canManage } : null,
    calendar: calendar ? { ...me, canManage: calendar.canManage } : null,
    planning: Boolean(planning),
    quotes: Boolean(quotes),
    invoices: Boolean(invoices),
    purchaseOrders: orders ? { showCost: await canViewMaterialCost(auth) } : null,
    expenses: expenses ? { ownOnly: getExpensePermissionState(auth.user.role).ownOnly } : null,
    tickets: tickets ? { ownOrAssignedOnly: getTicketPermissionState(auth.user.role).ownOrAssignedOnly } : null,
    documents: documents ? { ...me, project: projectAccess, canViewClients: Boolean(clients) } : null,
    reachableProjects,
  };
}
