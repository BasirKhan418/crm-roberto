/**
 * Human resources (client request 29 Dec 2026): what needs attention, as one dated list (pure): expiring qualifications,
 * trainings and licences, occupational health appointments, trial periods and contracts that end, accidents to declare.
 * Used by the HR dashboard; the daily reminders (lib/hr/deadline-pass.ts) follow the same lead times.
 */
import { ADEM_LEAD_DAYS, CONTRACT_LEAD_DAYS, dueState, NEXT_VISIT_LEAD_DAYS, PERMIT_LEAD_DAYS, TRIAL_LEAD_DAYS, type AccidentStatus, type CredentialKind, type CredentialStatus, type DueState, type VisitStatus } from "@/lib/hr/constants";

export type HrDeadlineKind = CredentialKind | "planned_training" | "visit" | "next_visit" | "trial_end" | "contract_end" | "permit" | "adem_end" | "accident";
export type HrDeadline = { kind: HrDeadlineKind; employeeId: string; recordId: string | null; label: string | null; date: string; state: DueState };

/** `permitExpiresOn`, `ademUntil`: given with the confidential permission only. */
type EmployeeDates = { _id: string; trialEndDate: string | null; contractEndDate: string | null; permitExpiresOn?: string | null; ademUntil?: string | null };
type CredentialDates = { _id: string; employeeId: string; kind: CredentialKind; status: CredentialStatus; title: string; obtainedOn: string | null; expiresOn: string | null; leadDays: number };
type VisitDates = { _id: string; employeeId: string; status: VisitStatus; visitDate: string; nextDueDate: string | null };
type AccidentDates = { _id: string; employeeId: string; status: AccidentStatus; occurredOn: string };

/**
 * The next check-up of one employee: the latest « next visit » date noted, unless a visit is planned or was done on or
 * after the visit that set it.
 */
export function pendingNextVisit(visits: VisitDates[]): VisitDates | null {
  const done = visits.filter((row) => row.status === "done").sort((a, b) => b.visitDate.localeCompare(a.visitDate));
  const last = done[0];
  if (!last?.nextDueDate) return null;
  return visits.some((row) => row.status === "planned" && row.visitDate >= last.visitDate) ? null : last;
}

export function collectHrDeadlines(params: { employees: EmployeeDates[]; credentials: CredentialDates[]; visits: VisitDates[]; accidents: AccidentDates[]; today: string }): HrDeadline[] {
  const { today } = params;
  const active = new Set(params.employees.map((row) => row._id));
  const out: HrDeadline[] = [];
  const add = (row: Omit<HrDeadline, "state">, state: DueState) => {
    if (state !== "ok" && active.has(row.employeeId)) out.push({ ...row, state });
  };

  for (const row of params.employees) {
    // A trial period or a contract that ended needs no more reminder once the date is well past (30 days).
    for (const [kind, date, lead] of [["trial_end", row.trialEndDate, TRIAL_LEAD_DAYS], ["contract_end", row.contractEndDate, CONTRACT_LEAD_DAYS], ["permit", row.permitExpiresOn, PERMIT_LEAD_DAYS], ["adem_end", row.ademUntil, ADEM_LEAD_DAYS]] as const) {
      const state = dueState(date, lead, today);
      if (date && !(state === "overdue" && (kind === "trial_end" || kind === "adem_end"))) add({ kind, employeeId: row._id, recordId: null, label: null, date }, state);
    }
  }
  for (const row of params.credentials) {
    if (row.status === "planned") {
      if (row.obtainedOn) add({ kind: "planned_training", employeeId: row.employeeId, recordId: row._id, label: row.title, date: row.obtainedOn }, dueState(row.obtainedOn, 30, today));
    } else if (row.expiresOn) {
      add({ kind: row.kind, employeeId: row.employeeId, recordId: row._id, label: row.title, date: row.expiresOn }, dueState(row.expiresOn, row.leadDays, today));
    }
  }
  const byEmployee = new Map<string, VisitDates[]>();
  for (const row of params.visits) {
    byEmployee.set(row.employeeId, [...(byEmployee.get(row.employeeId) ?? []), row]);
    if (row.status === "planned") add({ kind: "visit", employeeId: row.employeeId, recordId: row._id, label: null, date: row.visitDate }, dueState(row.visitDate, 30, today));
  }
  for (const [employeeId, visits] of byEmployee) {
    const next = pendingNextVisit(visits);
    if (next?.nextDueDate) add({ kind: "next_visit", employeeId, recordId: next._id, label: null, date: next.nextDueDate }, dueState(next.nextDueDate, NEXT_VISIT_LEAD_DAYS, today));
  }
  // An accident stays on the list until it is declared.
  for (const row of params.accidents) {
    if (row.status === "reported") add({ kind: "accident", employeeId: row.employeeId, recordId: row._id, label: null, date: row.occurredOn }, "overdue");
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
