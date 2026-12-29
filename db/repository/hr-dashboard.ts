/** Human resources (29 Dec 2026): the HR dashboard, computed when opened. Health and accidents only with hrConfidential:view. Server-only. */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Employee from "@/db/models/Employee";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import EmployeeCredential from "@/db/models/EmployeeCredential";
import EmployeeHealthVisit from "@/db/models/EmployeeHealthVisit";
import WorkplaceAccident from "@/db/models/WorkplaceAccident";
import { departuresInProgress } from "@/db/repository/hr-departure";
import { absentToday, dayOrNull, membersWithoutFile } from "@/db/repository/hr-employee";
import { countShiftsToApprove, type StaffScope } from "@/db/repository/hr-time";
import { hereOn, memberCalendars } from "@/db/repository/work-calendar";
import { businessToday } from "@/lib/calendar/view";
import { CONTRACT_TYPES, daysBetween, fullName, type AccidentStatus, type ContractType, type CredentialKind, type CredentialStatus, type VisitStatus } from "@/lib/hr/constants";
import { collectHrDeadlines } from "@/lib/hr/deadlines";
import { leaveDays } from "@/lib/hr/time";
import type { HrDashboard } from "@/lib/hr/types";
import { dateToDay } from "@/lib/planning/constants";

type ObjectIdT = mongoose.Types.ObjectId;
const LIMIT = 5000;
const BIRTHDAY_DAYS = 30;

/** The next birthday on or after `today` (29 February is kept on 28 February in ordinary years). */
export function nextBirthday(birthDate: string, today: string): string {
  const inYear = (year: number) => {
    const monthDay = birthDate.slice(5);
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return `${year}-${monthDay === "02-29" && !leap ? "02-28" : monthDay}`;
  };
  const year = Number(today.slice(0, 4));
  return inYear(year) >= today ? inYear(year) : inYear(year + 1);
}

export async function getHrDashboard(params: { companyId: ObjectIdT; confidential: boolean; /** hrTime:view: how many shifts of those employees wait for approval (null = everyone). */ time?: { scope: StaffScope }; today?: string }): Promise<HrDashboard> {
  await ConnectDb();
  const { companyId, confidential } = params;
  const today = params.today ?? businessToday();
  type Row = { _id: ObjectIdT; userId?: ObjectIdT | null; firstName: string; lastName?: string; departmentKey?: string | null; contractType: ContractType; birthDate?: Date | null; trialEndDate?: Date | null; contractEndDate?: Date | null; admin?: { permitExpiresOn?: Date | null; ademUntil?: Date | null } | null };
  const [rows, credentials, visits, accidents, members, leaveRequests, hoursToApprove] = await Promise.all([
    Employee.find({ companyId, leftAt: hereOn(today) }).select("_id userId firstName lastName departmentKey contractType birthDate trialEndDate contractEndDate admin.permitExpiresOn admin.ademUntil").limit(LIMIT).lean<Row[]>(),
    EmployeeCredential.find({ companyId }).select("_id employeeId kind status title obtainedOn expiresOn leadDays").limit(LIMIT * 4).lean<Array<{ _id: ObjectIdT; employeeId: ObjectIdT; kind: CredentialKind; status: CredentialStatus; title: string; obtainedOn?: Date | null; expiresOn?: Date | null; leadDays: number }>>(),
    confidential ? EmployeeHealthVisit.find({ companyId, status: { $in: ["planned", "done"] } }).select("_id employeeId status visitDate nextDueDate").limit(LIMIT * 4).lean<Array<{ _id: ObjectIdT; employeeId: ObjectIdT; status: VisitStatus; visitDate: Date; nextDueDate?: Date | null }>>() : [],
    confidential ? WorkplaceAccident.find({ companyId, status: "reported" }).select("_id employeeId status occurredOn").limit(LIMIT).lean<Array<{ _id: ObjectIdT; employeeId: ObjectIdT; status: AccidentStatus; occurredOn: Date }>>() : [],
    membersWithoutFile(companyId),
    AbsenceRequest.find({ companyId, userId: { $ne: null }, status: "pending" }).select("userId startDate endDate halfDayStart halfDayEnd").limit(LIMIT).lean<Array<{ userId: ObjectIdT; startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>(),
    params.time ? countShiftsToApprove(companyId, params.time.scope) : null,
  ]);
  const requested = leaveRequests.map((row) => ({ ...row, startDate: dateToDay(row.startDate), endDate: dateToDay(row.endDate) }));
  const calendarFor = requested.length ? await memberCalendars(companyId, requested.map((row) => row.userId)) : null;
  const [away, departures] = await Promise.all([absentToday(companyId, rows, today), departuresInProgress(companyId, today)]);
  const names = new Map(rows.map((row) => [String(row._id), fullName(row)]));

  const deadlines = collectHrDeadlines({
    today,
    employees: rows.map((row) => ({ _id: String(row._id), trialEndDate: dayOrNull(row.trialEndDate), contractEndDate: dayOrNull(row.contractEndDate), ...(confidential ? { permitExpiresOn: dayOrNull(row.admin?.permitExpiresOn), ademUntil: dayOrNull(row.admin?.ademUntil) } : {}) })),
    credentials: credentials.map((row) => ({ ...row, _id: String(row._id), employeeId: String(row.employeeId), obtainedOn: dayOrNull(row.obtainedOn), expiresOn: dayOrNull(row.expiresOn) })),
    visits: visits.map((row) => ({ ...row, _id: String(row._id), employeeId: String(row.employeeId), visitDate: dayOrNull(row.visitDate) as string, nextDueDate: dayOrNull(row.nextDueDate) })),
    accidents: accidents.map((row) => ({ ...row, _id: String(row._id), employeeId: String(row.employeeId), occurredOn: dayOrNull(row.occurredOn) as string })),
  }).map((row) => ({ ...row, employeeName: names.get(row.employeeId) ?? "" }));

  const isCredential = (kind: string) => kind === "qualification" || kind === "training" || kind === "driving_licence";
  const count = (test: (row: (typeof deadlines)[number]) => boolean) => deadlines.filter(test).length;
  const departments = new Map<string | null, number>();
  for (const row of rows) departments.set(row.departmentKey ?? null, (departments.get(row.departmentKey ?? null) ?? 0) + 1);

  return {
    counts: {
      active: rows.length,
      onLeave: away.size,
      toRenew: count((row) => isCredential(row.kind) && row.state === "due"),
      expired: count((row) => isCredential(row.kind) && row.state === "overdue"),
      withoutAccount: rows.filter((row) => !row.userId).length,
      visits: confidential ? count((row) => row.kind === "visit" || row.kind === "next_visit") : null,
      accidentsToDeclare: confidential ? count((row) => row.kind === "accident") : null,
      membersWithoutFile: members.length,
      leaveRequests: leaveRequests.length,
      leaveRequestDays: calendarFor ? requested.reduce((sum, row) => sum + leaveDays(row, calendarFor(row.userId)), 0) : 0,
      hoursToApprove,
    },
    deadlines: deadlines.slice(0, 200),
    departures,
    onLeave: [...away].map(([employeeId, absence]) => ({ employeeId, name: names.get(employeeId) ?? "", ...absence })).sort((a, b) => a.name.localeCompare(b.name)),
    // Day and month only: the year of birth is not on the dashboard.
    birthdays: rows
      .filter((row) => row.birthDate)
      .map((row) => ({ employeeId: String(row._id), name: fullName(row), day: nextBirthday(dayOrNull(row.birthDate) as string, today) }))
      .filter((row) => daysBetween(today, row.day) <= BIRTHDAY_DAYS)
      .sort((a, b) => a.day.localeCompare(b.day)),
    departments: [...departments].map(([key, total]) => ({ key, count: total })).sort((a, b) => b.count - a.count),
    contracts: CONTRACT_TYPES.map((type) => ({ type, count: rows.filter((row) => row.contractType === type).length })).filter((row) => row.count > 0),
  };
}
