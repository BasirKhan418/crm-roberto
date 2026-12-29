export const APP_ROLES = [
  "super_admin",
  "administrator",
  "manager",
  "standard_user",
  "secretary",
  "technician",
  "read_only",
  "external_accountant",
] as const;

export const COMPANY_ASSIGNABLE_ROLES = [
  "administrator",
  "manager",
  "standard_user",
  "secretary",
  "technician",
  "read_only",
  "external_accountant",
] as const;

export type AppRole = (typeof APP_ROLES)[number];
export type CompanyAssignableRole = (typeof COMPANY_ASSIGNABLE_ROLES)[number];

export const APP_PERMISSIONS = [
  "users.view",
  "users.invite",
  "users.update_role",
  "users.revoke",
  "expenses.view",
  "expenses.manage",
  "expenses.delete",
  "tickets.view",
  "tickets.manage",
] as const;

export type AppPermission = (typeof APP_PERMISSIONS)[number];
export type PermissionModuleAction = "view" | "create" | "edit" | "delete" | "export" | "manage";
export type PermissionModuleKey =
  | "users"
  | "expenses"
  | "tickets"
  | "invoices"
  | "clients"
  | "suppliers"
  | "catalogue"
  | "quotes"
  | "notes"
  | "financialDashboard"
  | "settings"
  | "auditTrail"
  | "customFields"
  | "workflows"
  | "projects"
  | "tasks"
  | "calendar"
  | "documents"
  | "projectFinancials"
  | "tenders"
  | "planning"
  | "absences"
  | "checklists"
  // M06 materials, purchase orders, project media, project chat (00-GROUND-RULES §4.1)
  | "materials"
  | "purchaseOrders"
  | "projectMedia"
  | "projectChat"
  // M07 progress, amendments, completion (00-GROUND-RULES §4.1)
  | "progress"
  | "amendments"
  | "completion"
  // M08 construction dashboard (00-GROUND-RULES §4.1, M08-D1)
  | "constructionDashboard"
  // Human resources (29 Dec 2026): employee files; hrConfidential = health, accidents, ID numbers, private files.
  | "hr"
  | "hrConfidential"
  // Working hours of the staff (clock-ins, timesheets): names and hours, no personal data.
  | "hrTime"
  // Whose hours: « view » = the whole company, without it only the caller's own team.
  | "hrTimeAll";

export type ModulePermissionSet = {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canExport: boolean;
  canManage: boolean;
};

export type ModulePermissionsMap = Partial<Record<PermissionModuleKey, ModulePermissionSet>>;

export function normalizeModulePermissionSet(
  permissions: ModulePermissionSet
): ModulePermissionSet {
  const canView =
    permissions.canView ||
    permissions.canCreate ||
    permissions.canEdit ||
    permissions.canDelete ||
    permissions.canExport ||
    permissions.canManage;

  return {
    ...permissions,
    canView,
  };
}

type RolePermissionsMap = Record<AppRole, readonly AppPermission[]>;

const ROLE_PERMISSIONS: RolePermissionsMap = {
  super_admin: APP_PERMISSIONS,
  administrator: [
    "users.view",
    "users.invite",
    "users.update_role",
    "users.revoke",
    "expenses.view",
    "expenses.manage",
    "tickets.view",
    "tickets.manage",
  ],
  manager: [
    "users.view",
    "expenses.view",
    "expenses.manage",
    "tickets.view",
    "tickets.manage",
  ],
  standard_user: ["expenses.view", "expenses.manage", "tickets.view", "tickets.manage"],
  secretary: ["expenses.view", "expenses.manage", "tickets.view", "tickets.manage"],
  technician: ["tickets.view", "tickets.manage"],
  read_only: ["expenses.view", "tickets.view", "users.view"],
  external_accountant: [],
};

export function normalizeRole(role?: string | null): AppRole {
  if (!role) return "standard_user";
  const match = APP_ROLES.find((value) => value === role);
  return match ?? "standard_user";
}

export function hasPermission(role: string | null | undefined, permission: AppPermission): boolean {
  const normalizedRole = normalizeRole(role);
  return ROLE_PERMISSIONS[normalizedRole].includes(permission);
}

export function canAccessModule(role: string | null | undefined, module: "expenses" | "tickets" | "settings") {
  if (module === "settings") {
    return hasPermission(role, "users.view") || hasPermission(role, "users.invite");
  }
  if (module === "expenses") {
    return hasPermission(role, "expenses.view");
  }
  return hasPermission(role, "tickets.view");
}

export function requirePermission(
  role: string | null | undefined,
  permission: AppPermission
): { success: true } | { success: false; message: string } {
  if (!hasPermission(role, permission)) {
    return { success: false, message: "Forbidden" };
  }
  return { success: true };
}

export function canManageTargetRole(actorRole: string | null | undefined, targetRole: string | null | undefined) {
  const actor = normalizeRole(actorRole);
  const target = normalizeRole(targetRole);

  if (actor === "super_admin") return true;
  if (actor === "administrator") {
    return target !== "super_admin";
  }

  return false;
}

export function getDefaultModulePermissions(
  role: string | null | undefined,
  moduleKey: PermissionModuleKey
): ModulePermissionSet {
  const normalizedRole = normalizeRole(role);
  const canAdministerCompany = normalizedRole === "super_admin" || normalizedRole === "administrator";
  const canManageOperations = canAdministerCompany || normalizedRole === "manager";
  const canReadCompanyOperations = canManageOperations || normalizedRole === "read_only";
  const canManageSales = canManageOperations;
  const canReadSales = canReadCompanyOperations || normalizedRole === "secretary";
  const canManageContacts = canManageOperations || normalizedRole === "secretary";
  const canReadContacts = canReadSales;

  if (moduleKey === "users") {
    return normalizeModulePermissionSet({
      canView: hasPermission(normalizedRole, "users.view"),
      canCreate: hasPermission(normalizedRole, "users.invite"),
      canEdit: hasPermission(normalizedRole, "users.update_role"),
      canDelete: hasPermission(normalizedRole, "users.revoke"),
      canExport: false,
      canManage: hasPermission(normalizedRole, "users.update_role"),
    });
  }

  if (moduleKey === "expenses") {
    return normalizeModulePermissionSet({
      canView: hasPermission(normalizedRole, "expenses.view"),
      canCreate: hasPermission(normalizedRole, "expenses.manage"),
      canEdit: hasPermission(normalizedRole, "expenses.manage"),
      canDelete: hasPermission(normalizedRole, "expenses.delete"),
      canExport: normalizedRole === "super_admin" || normalizedRole === "administrator" || normalizedRole === "manager",
      canManage: hasPermission(normalizedRole, "expenses.manage"),
    });
  }

  if (
    moduleKey === "invoices" ||
    moduleKey === "catalogue" ||
    moduleKey === "quotes" ||
    moduleKey === "notes"
  ) {
    return normalizeModulePermissionSet({
      canView: canReadSales,
      canCreate: canManageSales,
      canEdit: canManageSales,
      canDelete: canManageSales,
      canExport: canReadSales,
      canManage: canManageSales,
    });
  }

  if (moduleKey === "clients" || moduleKey === "suppliers") {
    return normalizeModulePermissionSet({
      canView: canReadContacts,
      canCreate: canManageContacts,
      canEdit: canManageContacts,
      canDelete: canManageOperations,
      canExport: canReadContacts,
      canManage: canManageContacts,
    });
  }

  if (moduleKey === "financialDashboard") {
    return normalizeModulePermissionSet({
      canView: canManageOperations || normalizedRole === "read_only",
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canExport: canManageOperations,
      canManage: canAdministerCompany,
    });
  }

  // M02: company configuration modules (00-GROUND-RULES §4.1): administrator manage-all,
  // manager and read_only view, every other role nothing.
  if (moduleKey === "customFields" || moduleKey === "workflows") {
    const canView = canAdministerCompany || normalizedRole === "manager" || normalizedRole === "read_only";
    return normalizeModulePermissionSet({
      canView,
      canCreate: canAdministerCompany,
      canEdit: canAdministerCompany,
      canDelete: canAdministerCompany,
      canExport: canAdministerCompany,
      canManage: canAdministerCompany,
    });
  }

  // M03 Business Center (00-GROUND-RULES §4.1). "full" = every action, "edit" = view+create+edit.
  if (
    moduleKey === "projects" ||
    moduleKey === "tasks" ||
    moduleKey === "calendar" ||
    moduleKey === "documents" ||
    moduleKey === "projectFinancials"
  ) {
    return normalizeModulePermissionSet(businessCenterDefaults(normalizedRole, moduleKey));
  }

  // M04 tenders (00-GROUND-RULES §4.1): administrator / manager full, secretary and read_only view, others nothing.
  if (moduleKey === "tenders") {
    return normalizeModulePermissionSet(tenderDefaults(normalizedRole));
  }

  // M05 planning / absences / checklists (00-GROUND-RULES §4.1).
  if (moduleKey === "planning" || moduleKey === "absences" || moduleKey === "checklists") {
    return normalizeModulePermissionSet(m05Defaults(normalizedRole, moduleKey));
  }

  // M06 materials / purchaseOrders / projectMedia / projectChat (00-GROUND-RULES §4.1).
  if (moduleKey === "materials" || moduleKey === "purchaseOrders" || moduleKey === "projectMedia" || moduleKey === "projectChat") {
    return normalizeModulePermissionSet(m06Defaults(normalizedRole, moduleKey));
  }

  // M07 progress / amendments / completion (00-GROUND-RULES §4.1).
  if (moduleKey === "progress" || moduleKey === "amendments" || moduleKey === "completion") {
    return normalizeModulePermissionSet(m07Defaults(normalizedRole, moduleKey));
  }

  // M08 construction dashboard: view only (M08-D1: the client's "operational half" for technicians / standard users).
  if (moduleKey === "constructionDashboard") {
    return normalizeModulePermissionSet(m08DashboardDefaults(normalizedRole));
  }

  // Human resources (29 Dec 2026): personal data, so administrators only until the role matrix opens it to a role.
  // A person's own file needs no permission (/my-hr, self routes).
  if (moduleKey === "hr" || moduleKey === "hrConfidential") {
    return { canView: canAdministerCompany, canCreate: canAdministerCompany, canEdit: canAdministerCompany, canDelete: canAdministerCompany, canExport: canAdministerCompany, canManage: canAdministerCompany };
  }

  // Working hours are followed by the managers too, like the absences.
  if (moduleKey === "hrTime") {
    const full = canAdministerCompany || normalizedRole === "manager";
    return { canView: full, canCreate: full, canEdit: full, canDelete: full, canExport: full, canManage: full };
  }

  // Client request 29 Dec 2026: a manager sees the hours of their own team only, unless the role matrix opens the rest.
  if (moduleKey === "hrTimeAll") {
    return { canView: canAdministerCompany, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false };
  }

  if (moduleKey === "settings" || moduleKey === "auditTrail") {
    return normalizeModulePermissionSet({
      canView: canAdministerCompany,
      canCreate: false,
      canEdit: canAdministerCompany,
      canDelete: false,
      canExport: canAdministerCompany,
      canManage: canAdministerCompany,
    });
  }

  return normalizeModulePermissionSet({
    canView: hasPermission(normalizedRole, "tickets.view"),
    canCreate: hasPermission(normalizedRole, "tickets.manage"),
    canEdit: hasPermission(normalizedRole, "tickets.manage"),
    canDelete: false,
    canExport: false,
    canManage: hasPermission(normalizedRole, "tickets.manage"),
  });
}

type BusinessCenterLevel = "full" | "edit" | "view" | "none";

/**
 * M03 defaults, administrator / manager / standard / secretary / technician / read_only / accountant:
 *   projects          full / full / edit / view / view / view / –
 *   tasks, calendar   full / full / edit / edit / edit / view / –
 *   documents         full / full / edit / edit / view / view / –
 *   projectFinancials view / view / –    / –    / –    / view / –
 * super_admin = administrator.
 */
const BUSINESS_CENTER_LEVELS: Record<
  "projects" | "tasks" | "calendar" | "documents" | "projectFinancials",
  Record<AppRole, BusinessCenterLevel>
> = {
  projects: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "view", read_only: "view", external_accountant: "none" },
  tasks: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "edit", technician: "edit", read_only: "view", external_accountant: "none" },
  calendar: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "edit", technician: "edit", read_only: "view", external_accountant: "none" },
  documents: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "edit", technician: "view", read_only: "view", external_accountant: "none" },
  projectFinancials: { super_admin: "view", administrator: "view", manager: "view", standard_user: "none", secretary: "none", technician: "none", read_only: "view", external_accountant: "none" },
};

function businessCenterDefaults(
  role: AppRole,
  moduleKey: keyof typeof BUSINESS_CENTER_LEVELS
): ModulePermissionSet {
  const level = BUSINESS_CENTER_LEVELS[moduleKey][role];
  const full = level === "full";
  const edit = full || level === "edit";
  return {
    canView: level !== "none",
    canCreate: edit,
    canEdit: edit,
    canDelete: full,
    canExport: full,
    canManage: full,
  };
}

/** M04 tenders: administrator / manager / standard / secretary / technician / read_only / accountant = full / full / – / view / – / view / –. */
const TENDER_LEVELS: Record<AppRole, BusinessCenterLevel> = {
  super_admin: "full",
  administrator: "full",
  manager: "full",
  standard_user: "none",
  secretary: "view",
  technician: "none",
  read_only: "view",
  external_accountant: "none",
};

function tenderDefaults(role: AppRole): ModulePermissionSet {
  const level = TENDER_LEVELS[role];
  const full = level === "full";
  return {
    canView: level !== "none",
    canCreate: full,
    canEdit: full,
    canDelete: full,
    canExport: full,
    canManage: full,
  };
}

/**
 * M05 defaults, administrator / manager / standard / secretary / technician / read_only / accountant:
 *   planning    full   / full   / view   / view   / view   / view / –
 *   absences    manage / manage / create / create / create / view / –   (create = own requests only)
 *   checklists  full   / full   / edit   / view   / edit   / view / –
 * "manage" on absences = every action (review, act on behalf, see the team). "create" = request and follow one's
 * own absences: normalizeModulePermissionSet then also sets canView, so the team scope is decided by
 * canSeeTeamAbsences() (lib/absences/rules.ts), not by canView alone (M05-D2).
 */
type M05Level = "full" | "edit" | "view" | "create" | "none";
const M05_LEVELS: Record<"planning" | "absences" | "checklists", Record<AppRole, M05Level>> = {
  planning: { super_admin: "full", administrator: "full", manager: "full", standard_user: "view", secretary: "view", technician: "view", read_only: "view", external_accountant: "none" },
  absences: { super_admin: "full", administrator: "full", manager: "full", standard_user: "create", secretary: "create", technician: "create", read_only: "view", external_accountant: "none" },
  checklists: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "edit", read_only: "view", external_accountant: "none" },
};

function m05Defaults(role: AppRole, moduleKey: keyof typeof M05_LEVELS): ModulePermissionSet {
  const level = M05_LEVELS[moduleKey][role];
  const full = level === "full";
  const edit = full || level === "edit";
  return {
    canView: level !== "none",
    canCreate: edit || level === "create",
    canEdit: edit,
    canDelete: full,
    canExport: full,
    canManage: full,
  };
}

/**
 * M06 defaults, administrator / manager / standard / secretary / technician / read_only / accountant:
 *   materials       full / full / view / view / view / view / –
 *   purchaseOrders  full / full / –    / view / –    / view / –
 *   projectMedia    full / full / edit / view / edit / view / –
 *   projectChat     full / full / edit / edit / edit / view / –
 * super_admin = administrator. "full" = every action, "edit" = view + create + edit.
 */
type M06Level = "full" | "edit" | "view" | "none";
const M06_LEVELS: Record<"materials" | "purchaseOrders" | "projectMedia" | "projectChat", Record<AppRole, M06Level>> = {
  materials: { super_admin: "full", administrator: "full", manager: "full", standard_user: "view", secretary: "view", technician: "view", read_only: "view", external_accountant: "none" },
  purchaseOrders: { super_admin: "full", administrator: "full", manager: "full", standard_user: "none", secretary: "view", technician: "none", read_only: "view", external_accountant: "none" },
  projectMedia: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "edit", read_only: "view", external_accountant: "none" },
  projectChat: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "edit", technician: "edit", read_only: "view", external_accountant: "none" },
};

function m06Defaults(role: AppRole, moduleKey: keyof typeof M06_LEVELS): ModulePermissionSet {
  const level = M06_LEVELS[moduleKey][role];
  const full = level === "full";
  const edit = full || level === "edit";
  return {
    canView: level !== "none",
    canCreate: edit,
    canEdit: edit,
    canDelete: full,
    canExport: full,
    canManage: full,
  };
}

/**
 * M07 defaults, administrator / manager / standard / secretary / technician / read_only / accountant:
 *   progress    full / full / edit / view / edit   / view / –
 *   amendments  full / full / –    / view / create / view / –   (technician: field reports only, M07/B1 §2)
 *   completion  full / full / edit / view / edit   / view / –
 * super_admin = administrator. "create" = view + create only: the amendment routes force status "reported" and drop
 * prices for callers without amendments:manage.
 */
type M07Level = "full" | "edit" | "create" | "view" | "none";
const M07_LEVELS: Record<"progress" | "amendments" | "completion", Record<AppRole, M07Level>> = {
  progress: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "edit", read_only: "view", external_accountant: "none" },
  amendments: { super_admin: "full", administrator: "full", manager: "full", standard_user: "none", secretary: "view", technician: "create", read_only: "view", external_accountant: "none" },
  completion: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "edit", read_only: "view", external_accountant: "none" },
};

function m07Defaults(role: AppRole, moduleKey: keyof typeof M07_LEVELS): ModulePermissionSet {
  const level = M07_LEVELS[moduleKey][role];
  const full = level === "full";
  const edit = full || level === "edit";
  return {
    canView: level !== "none",
    canCreate: edit || level === "create",
    canEdit: edit,
    canDelete: full,
    canExport: full,
    canManage: full,
  };
}

/**
 * M08-D1 defaults of constructionDashboard (view only, no other action exists):
 *   administrator / manager / standard_user / technician / read_only → view; secretary / external_accountant → none.
 * The 00-GROUND-RULES §4.1 row said "– " for standard / technician, but M08 §1 ("technicians and other users without
 * projectFinancials see the operational half") and its tests (B3, T4–T6) need them: the money is stripped server-side
 * and field staff only see their own projects (M06-D6). super_admin = administrator.
 */
const M08_DASHBOARD_VIEW: ReadonlySet<AppRole> = new Set<AppRole>(["super_admin", "administrator", "manager", "standard_user", "technician", "read_only"]);

function m08DashboardDefaults(role: AppRole): ModulePermissionSet {
  return { canView: M08_DASHBOARD_VIEW.has(role), canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false };
}
