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

/** Only draft or cancelled projects can be deleted (soft). */
export function canDeleteProject(status: ProjectStatusValue): boolean {
  return status === "draft" || status === "cancelled";
}
