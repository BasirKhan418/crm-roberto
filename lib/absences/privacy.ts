/**
 * Universal Planning spec (18 Dec 2026, §3.2, §7.2, A04): what a viewer may know of someone's absence (pure,
 * client-safe). The absence requests stay the source; calendars and the planner only REFLECT them:
 * - the person and whoever reviews or observes the team's absences (absences:manage, or view without create) see the
 *   type (holiday, sickness…), as on Team → Absences;
 * - everyone else sees "Unavailable" only. The reason, the review note and the attachment never leave the absences
 *   module; a pending request is shown to the person and the reviewers only.
 */
import type { PlanningResult } from "@/lib/planning/build-planning";

export type AbsenceViewer = { userId: string; canSeeTeamAbsences: boolean };

export function canSeeAbsenceDetails(viewer: AbsenceViewer, ownerId: string): boolean {
  return viewer.canSeeTeamAbsences || viewer.userId === ownerId;
}

/** The type the viewer may see, or null (= "Unavailable"). */
export function visibleAbsenceType(viewer: AbsenceViewer, absence: { userId: string; type: string }): string | null {
  return canSeeAbsenceDetails(viewer, absence.userId) ? absence.type : null;
}

/** Whether the viewer sees this absence at all (approved: everyone; pending: the person and the reviewers). */
export function absenceVisibleTo(viewer: AbsenceViewer, absence: { userId: string; status: string }): boolean {
  if (absence.status === "approved") return true;
  if (absence.status === "pending") return canSeeAbsenceDetails(viewer, absence.userId);
  return false;
}

/**
 * Universal Planning spec A04: only the person and whoever reviews the team's absences see the type (sickness…) and
 * the pending requests; everyone else sees « unavailable » on approved days and nothing for pending ones. Applied per
 * caller after the shared cache (the cached result keeps the types).
 */
export function maskAbsences(result: PlanningResult, viewer: { userId: string; canSeeTeamAbsences: boolean }): PlanningResult {
  if (viewer.canSeeTeamAbsences) return result;
  return {
    ...result,
    people: result.people.map((person) => {
      if (person.id === viewer.userId) return person;
      const pending = person.absenceStatusByBucket.map((status) => status === "pending");
      return {
        ...person,
        absenceStatusByBucket: person.absenceStatusByBucket.map((status, index) => (pending[index] ? null : status)),
        absenceTypeByBucket: person.absenceTypeByBucket.map((type, index) => (type === null || pending[index] ? null : "unavailable")),
      };
    }),
  };
}
