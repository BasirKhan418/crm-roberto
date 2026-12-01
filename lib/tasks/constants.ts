/**
 * M03/B2: task enums and pure rules (client-safe, no DB).
 */
export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Statuses that count as "open" (supervision, overdue, project summary, badges). */
export const OPEN_TASK_STATUSES = ["todo", "in_progress", "blocked"] as const satisfies readonly TaskStatus[];

export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/**
 * M03 §4.2 relatedType, plus "task" (M03-D14): a workflow automation on a task record creates a follow-up
 * task related to that task.
 */
export const TASK_RELATED_TYPES = ["client", "supplier", "quote", "invoice", "project", "expense", "task"] as const;
export type TaskRelatedType = (typeof TASK_RELATED_TYPES)[number];

export const TASK_COMMENT_LIMIT = 500;
export const TASK_CHECKLIST_LIMIT = 50;
/** A comment can be edited by its author for 15 minutes. */
export const TASK_COMMENT_EDIT_WINDOW_MS = 15 * 60 * 1000;
export const DELETED_COMMENT_BODY = "[deleted]";

/**
 * Roles that, without tasks:manage, may only create/assign tasks for themselves or leave them unassigned
 * (M03 §5 B2.2).
 */
const SELF_ASSIGN_ONLY_ROLES = new Set(["standard_user", "technician"]);

/** Roles that see every task of the company even without tasks:manage (read_only is a read-everything role). */
const SEE_ALL_TASK_ROLES = new Set(["super_admin", "administrator", "manager", "read_only"]);

export function isOpenTaskStatus(status: unknown): boolean {
  return typeof status === "string" && (OPEN_TASK_STATUSES as readonly string[]).includes(status);
}

export function seesAllTasks(role: string | null | undefined, canManage: boolean): boolean {
  return canManage || SEE_ALL_TASK_ROLES.has(String(role ?? ""));
}

/** Whether the caller may set `assigneeId` (null = unassigned) on a task they create or edit. */
export function canAssignTaskTo(params: { role: string | null | undefined; canManage: boolean; userId: string; assigneeId: string | null }): boolean {
  if (params.canManage || !SELF_ASSIGN_ONLY_ROLES.has(String(params.role ?? ""))) return true;
  return params.assigneeId === null || params.assigneeId === params.userId;
}

/** completedAt after a status change: set when entering done, cleared when leaving done (reopen). */
export function completedAtAfter(from: TaskStatus, to: TaskStatus, current: Date | null, now: Date): Date | null {
  if (to === "done") return from === "done" && current ? current : now;
  return null;
}

/** A comment is editable by its author for 15 minutes, and never once deleted. */
export function canEditComment(params: { authorId: string; userId: string; createdAt: Date; deletedAt: Date | null; now: Date }):
  | { ok: true }
  | { ok: false; reason: "notAuthor" | "expired" | "deleted" } {
  if (params.deletedAt) return { ok: false, reason: "deleted" };
  if (params.authorId !== params.userId) return { ok: false, reason: "notAuthor" };
  if (params.now.getTime() - new Date(params.createdAt).getTime() > TASK_COMMENT_EDIT_WINDOW_MS) return { ok: false, reason: "expired" };
  return { ok: true };
}
