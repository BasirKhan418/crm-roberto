/**
 * M05/B2: absence request rules (pure, client-safe, unit tested).
 * Status machine: pending → approved | rejected | cancelled; approved → cancelled (absences:manage only).
 * Team scope (M05-D2): absences:manage, or view without create (read-only observers). "create" alone = own requests:
 * normalizeModulePermissionSet sets canView for anyone who can create, so canView cannot decide the team scope.
 */
import type { ModulePermissionSet } from "@/lib/permissions";
import { addDays, daySpan, eachDay } from "@/lib/planning/constants";
import { weekdayIndex } from "@/lib/calendar/view";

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

/** Working days (Monday–Friday) of a request, half days counting 0.5 (weekend half days count 0). */
export function workingDays(params: { startDate: string; endDate: string; halfDayStart?: boolean; halfDayEnd?: boolean }): number {
  if (daySpan(params.startDate, params.endDate) === 0) return 0;
  let total = 0;
  for (const day of eachDay(params.startDate, params.endDate)) {
    if (weekdayIndex(day) >= 5) continue;
    const half = (day === params.startDate && params.halfDayStart) || (day === params.endDate && params.halfDayEnd);
    total += half ? 0.5 : 1;
  }
  return total;
}

/** Days of [startDate, endDate] that are also in [from, to] (inclusive). */
export function overlappingDays(startDate: string, endDate: string, from: string, to: string): string[] {
  const first = startDate > from ? startDate : from;
  const last = endDate < to ? endDate : to;
  return first <= last ? eachDay(first, last) : [];
}

export { addDays };
