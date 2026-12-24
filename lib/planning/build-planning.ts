/**
 * M05/B1: planning aggregation (pure, unit tested). The repository loads the company's projects, assignments,
 * absences, users and work-item progress for the range; this function turns them into day buckets, one row per
 * site and one row per person, and today's totals.
 *
 * Days are "YYYY-MM-DD" Luxembourg calendar days (M05-D3), so bucket maths never depend on DST: a week over the
 * 25 Oct / 29 Mar changes is still 7 buckets.
 *
 * Progress (M05 §B1.4): with projectFinancials, the contract-amount-weighted average of the work items' completed
 * percent; without it, the plain average over the items (each item counts once), so no amount can be inferred.
 * Late = not completed/cancelled, end date before today and progress < 100.
 * Active = planned / in progress and overlapping the range (a missing start or end date is an open bound);
 * upcoming = planned / in progress, not active, starting within 30 days after the range start.
 * Availability per person and day: approved full-day absence → "absent", approved half day → "partial",
 * otherwise assigned to a site → "assigned", else "available". Pending absences are shown (absenceStatusByBucket)
 * but do not change availability until approved. The chantier's team (supervisor and members) shows on the chantier's
 * days in the people view (teamByBucket) without changing availability: only an assignment plans someone.
 */
import type { ProjectStatusValue } from "@/lib/projects/status";

import {
  addDays,
  daySpan,
  eachDay,
  PLANNING_ACTIVE_STATUSES,
  PLANNING_UPCOMING_DAYS,
  type AssignmentRole,
  type PlanningGranularity,
} from "@/lib/planning/constants";

export type Availability = "available" | "assigned" | "absent" | "partial";

export type PlanningProjectInput = {
  _id: string;
  number: string;
  name: string;
  status: ProjectStatusValue;
  /** Step of the trade's project path, when it has one. */
  workflowStep?: string | null;
  clientName: string | null;
  siteCity: string | null;
  supervisor: { id: string; name: string } | null;
  /** Day strings; null = open bound. */
  startDate: string | null;
  endDate: string | null;
  /** Test report v3 I19: the chantier's team (supervisor and members), shown in the people view on its days. */
  team?: string[];
};

/** A chantier people can be planned on (side list and assign dialog): every planned / in-progress one not yet over. */
export type PlanningSite = { id: string; number: string; name: string; startDate: string | null };

export type PlanningAssignmentInput = { _id: string; projectId: string; userId: string; role: AssignmentRole; startDate: string; endDate: string };

export type PlanningAbsenceInput = {
  _id: string;
  userId: string;
  type: string;
  status: "pending" | "approved";
  startDate: string;
  endDate: string;
  halfDayStart: boolean;
  halfDayEnd: boolean;
};

export type PlanningUserInput = { _id: string; name: string; jobTitle: string | null };

/** Per project: item count, Σ percent, Σ contract amount (cents) and Σ amount × percent (items only, removed excluded). */
export type WorkItemProgressInput = { projectId: string; count: number; percentSum: number; amount: number; weightedAmount: number };

export type PlanningInput = {
  from: string;
  to: string;
  granularity: PlanningGranularity;
  today: string;
  canViewFinancials: boolean;
  projects: PlanningProjectInput[];
  assignments: PlanningAssignmentInput[];
  absences: PlanningAbsenceInput[];
  users: PlanningUserInput[];
  workItemProgress: WorkItemProgressInput[];
  /** Labels of projects that are only referenced by an assignment (not rows of the sites view). */
  extraProjectLabels?: Record<string, { number: string; name: string }>;
  /** Every chantier people can be planned on; defaults to the rows of the sites view. */
  assignableSites?: PlanningSite[];
};

export type PlanningBucket = { start: string; end: string; label: string };

export type PlanningProjectRow = {
  id: string;
  number: string;
  name: string;
  status: ProjectStatusValue;
  /** Step of the trade's project path, when it has one. */
  workflowStep?: string | null;
  clientName: string | null;
  siteCity: string | null;
  supervisor: { id: string; name: string } | null;
  startDate: string | null;
  endDate: string | null;
  progressPercent: number;
  isLate: boolean;
  upcoming: boolean;
  assignedCountByBucket: number[];
  lane: number;
};

export type PlanningPersonRow = {
  id: string;
  name: string;
  jobTitle: string | null;
  availabilityByBucket: Availability[];
  absenceTypeByBucket: (string | null)[];
  absenceStatusByBucket: ("approved" | "pending" | null)[];
  assignmentsByBucket: string[][];
  /** Test report v3 I19: chantiers whose team the person belongs to on that day, without an assignment there. */
  teamByBucket: string[][];
};

export type PlanningResult = {
  range: { from: string; to: string; granularity: PlanningGranularity; today: string };
  buckets: PlanningBucket[];
  projects: PlanningProjectRow[];
  people: PlanningPersonRow[];
  /** Number and name of every project an assignment points at (people view chips). */
  projectLabels: Record<string, { number: string; name: string }>;
  /** Chantiers people can be planned on (people view side list, assign dialog). */
  assignableSites: PlanningSite[];
  totals: { activeSites: number; upcomingSites: number; assignedEmployees: number; absentToday: number; availableToday: number };
};

/** Progress of one project (0–100, two decimals like « Suivi › Avancement »: client report 24 Dec 2026 P3-14). See the file comment for the two weightings. */
export function projectProgress(progress: WorkItemProgressInput | undefined, canViewFinancials: boolean): number {
  if (!progress || progress.count <= 0) return 0;
  const raw = canViewFinancials && progress.amount > 0 ? progress.weightedAmount / progress.amount : progress.percentSum / progress.count;
  return Math.round(Math.min(100, Math.max(0, raw)) * 100) / 100;
}

/** Range overlap with open bounds (null start = since ever, null end = forever). */
function overlapsOpen(start: string | null, end: string | null, from: string, to: string): boolean {
  return (start === null || start <= to) && (end === null || end >= from);
}

export function isProjectActive(project: Pick<PlanningProjectInput, "status" | "startDate" | "endDate">, from: string, to: string): boolean {
  return (PLANNING_ACTIVE_STATUSES as readonly string[]).includes(project.status) && overlapsOpen(project.startDate, project.endDate, from, to);
}

export function isProjectUpcoming(project: Pick<PlanningProjectInput, "status" | "startDate" | "endDate">, from: string, to: string): boolean {
  if (!(PLANNING_ACTIVE_STATUSES as readonly string[]).includes(project.status) || isProjectActive(project, from, to)) return false;
  if (!project.startDate) return false;
  return project.startDate >= from && project.startDate <= addDays(from, PLANNING_UPCOMING_DAYS);
}

export function isProjectLate(project: Pick<PlanningProjectInput, "status" | "endDate">, progress: number, today: string): boolean {
  if (project.status === "completed" || project.status === "cancelled") return false;
  return Boolean(project.endDate && project.endDate < today && progress < 100);
}

/** Availability of one person on one day from their approved absences and whether they are assigned. */
export function availabilityOn(day: string, approved: readonly PlanningAbsenceInput[], assigned: boolean): Availability {
  let partial = false;
  for (const absence of approved) {
    if (day < absence.startDate || day > absence.endDate) continue;
    const half = (day === absence.startDate && absence.halfDayStart) || (day === absence.endDate && absence.halfDayEnd);
    if (!half) return "absent";
    partial = true;
  }
  if (partial) return "partial";
  return assigned ? "assigned" : "available";
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = map.get(id);
    if (list) list.push(row);
    else map.set(id, [row]);
  }
  return map;
}

export function buildPlanning(input: PlanningInput): PlanningResult {
  const { from, to, today } = input;
  const days = daySpan(from, to) > 0 ? eachDay(from, to) : [];
  const buckets: PlanningBucket[] = days.map((day) => ({ start: day, end: day, label: day }));

  const progressByProject = new Map(input.workItemProgress.map((row) => [row.projectId, row]));
  const assignmentsByProject = groupBy(input.assignments, (row) => row.projectId);
  const assignmentsByUser = groupBy(input.assignments, (row) => row.userId);
  const absencesByUser = groupBy(input.absences, (row) => row.userId);

  const shown = input.projects
    .map((project) => ({ project, active: isProjectActive(project, from, to), upcoming: isProjectUpcoming(project, from, to) }))
    .filter((row) => row.active || row.upcoming)
    .sort((a, b) => {
      const aStart = a.project.startDate ?? "";
      const bStart = b.project.startDate ?? "";
      if (aStart !== bStart) return aStart < bStart ? -1 : 1;
      return a.project.number < b.project.number ? -1 : a.project.number > b.project.number ? 1 : 0;
    });

  const projects: PlanningProjectRow[] = shown.map(({ project, upcoming }, lane) => {
    const progressPercent = projectProgress(progressByProject.get(project._id), input.canViewFinancials);
    const assignments = assignmentsByProject.get(project._id) ?? [];
    return {
      id: project._id,
      number: project.number,
      name: project.name,
      status: project.status,
      ...(project.workflowStep ? { workflowStep: project.workflowStep } : {}),
      clientName: project.clientName,
      siteCity: project.siteCity,
      supervisor: project.supervisor,
      startDate: project.startDate,
      endDate: project.endDate,
      progressPercent,
      isLate: isProjectLate(project, progressPercent, today),
      upcoming,
      assignedCountByBucket: days.map((day) => new Set(assignments.filter((row) => row.startDate <= day && row.endDate >= day).map((row) => row.userId)).size),
      lane,
    };
  });

  const labels: PlanningResult["projectLabels"] = { ...(input.extraProjectLabels ?? {}) };
  for (const project of input.projects) labels[project._id] = { number: project.number, name: project.name };

  // The team of a shown chantier is on it every day of its dates inside the range (open bounds = the whole range).
  const teamProjects = new Map<string, PlanningProjectInput[]>();
  for (const { project } of shown) {
    for (const userId of new Set(project.team ?? [])) {
      const list = teamProjects.get(userId);
      if (list) list.push(project);
      else teamProjects.set(userId, [project]);
    }
  }

  let assignedToday = 0;
  let absentToday = 0;
  let availableToday = 0;
  const people: PlanningPersonRow[] = input.users.map((user) => {
    const assignments = assignmentsByUser.get(user._id) ?? [];
    const absences = absencesByUser.get(user._id) ?? [];
    const approved = absences.filter((row) => row.status === "approved");
    const projectsOn = (day: string) => [...new Set(assignments.filter((row) => row.startDate <= day && row.endDate >= day).map((row) => row.projectId))];
    const absenceOn = (day: string) => {
      const covering = absences.filter((row) => row.startDate <= day && row.endDate >= day);
      return covering.find((row) => row.status === "approved") ?? covering[0] ?? null;
    };

    const todayState = availabilityOn(today, approved, projectsOn(today).length > 0);
    if (todayState === "absent" || todayState === "partial") absentToday += 1;
    else if (todayState === "assigned") assignedToday += 1;
    else availableToday += 1;

    const assignmentsByBucket = days.map(projectsOn);
    const teams = teamProjects.get(user._id) ?? [];
    const teamByBucket = days.map((day, index) =>
      teams
        .filter((project) => (project.startDate === null || project.startDate <= day) && (project.endDate === null || project.endDate >= day))
        .map((project) => project._id)
        .filter((id) => !assignmentsByBucket[index].includes(id))
    );
    return {
      id: user._id,
      name: user.name,
      jobTitle: user.jobTitle,
      availabilityByBucket: days.map((day, index) => availabilityOn(day, approved, assignmentsByBucket[index].length > 0)),
      absenceTypeByBucket: days.map((day) => absenceOn(day)?.type ?? null),
      absenceStatusByBucket: days.map((day) => absenceOn(day)?.status ?? null),
      assignmentsByBucket,
      teamByBucket,
    };
  });

  return {
    range: { from, to, granularity: input.granularity, today },
    buckets,
    projects,
    people,
    projectLabels: labels,
    assignableSites: input.assignableSites ?? projects.map((row) => ({ id: row.id, number: row.number, name: row.name, startDate: row.startDate })),
    totals: {
      activeSites: projects.filter((row) => !row.upcoming).length,
      upcomingSites: projects.filter((row) => row.upcoming).length,
      assignedEmployees: assignedToday,
      absentToday,
      availableToday,
    },
  };
}
