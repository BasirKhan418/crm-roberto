/**
 * M03/B1: project status machine (pure, client-safe).
 *   draft → planned | cancelled
 *   planned → in_progress | on_hold | cancelled
 *   in_progress → on_hold | completed | cancelled
 *   on_hold → in_progress | cancelled
 *   completed → in_progress (administrator only); cancelled is terminal.
 */
export const PROJECT_STATUSES = ["draft", "planned", "in_progress", "on_hold", "completed", "cancelled"] as const;
export type ProjectStatusValue = (typeof PROJECT_STATUSES)[number];

const TRANSITIONS: Record<ProjectStatusValue, readonly ProjectStatusValue[]> = {
  draft: ["planned", "cancelled"],
  planned: ["in_progress", "on_hold", "cancelled"],
  in_progress: ["on_hold", "completed", "cancelled"],
  on_hold: ["in_progress", "cancelled"],
  completed: ["in_progress"],
  cancelled: [],
};

/** Roles allowed to reopen a completed project (super_admin acts as administrator). */
const REOPEN_ROLES = new Set(["administrator", "super_admin"]);

export function isProjectStatus(value: unknown): value is ProjectStatusValue {
  return typeof value === "string" && (PROJECT_STATUSES as readonly string[]).includes(value);
}

export type ProjectTransitionCheck = { ok: true } | { ok: false; code: "project.invalidTransition" | "project.reopenAdminOnly" };

export function canTransitionProjectStatus(from: ProjectStatusValue, to: ProjectStatusValue, role: string | null | undefined): ProjectTransitionCheck {
  if (!TRANSITIONS[from]?.includes(to)) return { ok: false, code: "project.invalidTransition" };
  if (from === "completed" && !REOPEN_ROLES.has(String(role ?? ""))) return { ok: false, code: "project.reopenAdminOnly" };
  return { ok: true };
}

/** Next statuses offered to `role` (the board and the status select only show these). */
export function allowedProjectStatuses(from: ProjectStatusValue, role: string | null | undefined): ProjectStatusValue[] {
  return TRANSITIONS[from].filter((to) => canTransitionProjectStatus(from, to, role).ok);
}

/** Client report I4: cancelled and closed projects are read-only (no field edit; status change only). */
export function isReadOnlyProjectStatus(status: ProjectStatusValue | string | null | undefined): boolean {
  return status === "cancelled" || status === "completed";
}

/**
 * Client report 18 Dec 2026 I4: the ONE write rule of a cancelled or closed (completed) project. Every route and
 * repository that adds, changes, sends, orders or deletes something on a project names what it does:
 *  - "write": any ordinary change → refused on both statuses;
 *  - "payment" | "creditNote" | "retentionRelease" | "materialRelease" | "orderReceipt" | "orderCancel": closing
 *    the money and the stock of what already exists → allowed on both (they add no work and no cost);
 *  - "finalInvoice" | "reservation" (lifting the reserves of the completion report, its photos and its signature):
 *    allowed on a closed project, refused on a cancelled one.
 * Reading, downloading, the status machine (reopening by an administrator) and deleting are not writes.
 */
export const PROJECT_WRITE_ACTIONS = ["write", "payment", "creditNote", "retentionRelease", "materialRelease", "orderReceipt", "orderCancel", "finalInvoice", "reservation"] as const;
export type ProjectWriteAction = (typeof PROJECT_WRITE_ACTIONS)[number];

const ALWAYS_ALLOWED: ReadonlySet<ProjectWriteAction> = new Set(["payment", "creditNote", "retentionRelease", "materialRelease", "orderReceipt", "orderCancel"]);
const ALLOWED_WHEN_COMPLETED: ReadonlySet<ProjectWriteAction> = new Set(["finalInvoice", "reservation"]);

export const PROJECT_READ_ONLY_CODE = "project_read_only" as const;
export type ProjectReadOnlyMessageKey = "projects.readOnlyCancelled" | "projects.readOnlyCompleted";

/** The i18n key of the refusal, or null when `action` is allowed for a project in `status`. Pure, client-safe. */
export function projectWriteBlock(status: ProjectStatusValue | string | null | undefined, action: ProjectWriteAction = "write"): ProjectReadOnlyMessageKey | null {
  if (!isReadOnlyProjectStatus(status) || ALWAYS_ALLOWED.has(action)) return null;
  if (status === "completed") return ALLOWED_WHEN_COMPLETED.has(action) ? null : "projects.readOnlyCompleted";
  return "projects.readOnlyCancelled";
}

/** UI: true when the add / edit / order / delete / send buttons of `action` must be hidden for this project. */
export function isProjectLockedFor(status: ProjectStatusValue | string | null | undefined, action: ProjectWriteAction = "write"): boolean {
  return projectWriteBlock(status, action) !== null;
}

export type ProjectWritableCheck = { ok: true } | { ok: false; status: 409; code: typeof PROJECT_READ_ONLY_CODE; messageKey: ProjectReadOnlyMessageKey };

/**
 * The guard: `assertProjectWritable(project, action)`. `project` null / undefined (a record that belongs to no
 * project) is writable. Callers turn a refusal into their failure shape with lib/projects/write-guard.ts.
 */
export function assertProjectWritable(project: { status?: ProjectStatusValue | string | null } | null | undefined, action: ProjectWriteAction = "write"): ProjectWritableCheck {
  const messageKey = project ? projectWriteBlock(project.status, action) : null;
  return messageKey ? { ok: false, status: 409, code: PROJECT_READ_ONLY_CODE, messageKey } : { ok: true };
}

/** Only draft or cancelled projects can be deleted (soft). */
export function canDeleteProject(status: ProjectStatusValue): boolean {
  return status === "draft" || status === "cancelled";
}
