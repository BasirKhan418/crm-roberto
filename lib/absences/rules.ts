/**
 * M05/B2: absence request rules (pure, client-safe, unit tested).
 * Status machine: pending → approved | rejected | cancelled; approved → cancelled (absences:manage only).
 * Team scope (M05-D2): absences:manage, or view without create (read-only observers). "create" alone = own requests:
 * normalizeModulePermissionSet sets canView for anyone who can create, so canView cannot decide the team scope.
 */
import type { ModulePermissionSet } from "@/lib/permissions";
import { addDays, eachDay } from "@/lib/planning/constants";

import type { AbsenceStatus } from "./constants";

const TRANSITIONS: Record<AbsenceStatus, readonly AbsenceStatus[]> = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["cancelled"],
  rejected: [],
  cancelled: [],
};

export function canTransitionAbsence(from: AbsenceStatus, to: AbsenceStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function canSeeTeamAbsences(permissions: Pick<ModulePermissionSet, "canView" | "canCreate" | "canManage">): boolean {
  return permissions.canManage || (permissions.canView && !permissions.canCreate);
}

export type CancelDecision = { ok: true; noteRequired: boolean } | { ok: false; status: 403 | 409 };

/**
 * Who may cancel: the owner while pending; a manager (absences:manage) while pending or approved, a note being
 * required to cancel an approved absence. Rejected / cancelled requests are final (409).
 */
export function cancelDecision(params: { status: AbsenceStatus; isOwner: boolean; canManage: boolean }): CancelDecision {
  if (!canTransitionAbsence(params.status, "cancelled")) return { ok: false, status: 409 };
  if (params.canManage) return { ok: true, noteRequired: params.status === "approved" };
  if (params.isOwner && params.status === "pending") return { ok: true, noteRequired: false };
  return { ok: false, status: 403 };
}

/** Days of [startDate, endDate] that are also in [from, to] (inclusive). */
export function overlappingDays(startDate: string, endDate: string, from: string, to: string): string[] {
  const first = startDate > from ? startDate : from;
  const last = endDate < to ? endDate : to;
  return first <= last ? eachDay(first, last) : [];
}

export { addDays };
