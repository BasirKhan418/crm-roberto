/**
 * Human resources (29 Dec 2026): daily reminders, run with the calendar cron. Each date is reminded once: a
 * qualification, training or licence before it expires and an appointment 7 days before (HR and the employee), the
 * next check-up, the end of a trial period and of a contract (HR only). The send is claimed first with a conditional
 * update, so repeated or concurrent runs never send twice; changing a date clears its mark. Health reminders go to
 * hrConfidential:manage only. People who left and suspended / deleted companies are skipped. Server-only.
 */
import mongoose, { type Model } from "mongoose";

import Company from "@/db/models/Company";
import Employee from "@/db/models/Employee";
import EmployeeCredential from "@/db/models/EmployeeCredential";
import EmployeeHealthVisit from "@/db/models/EmployeeHealthVisit";
import { hrManagerIds } from "@/db/repository/hr-employee";
import { hereOn } from "@/db/repository/work-calendar";
import { businessToday } from "@/lib/calendar/view";
import { ADEM_LEAD_DAYS, CONTRACT_LEAD_DAYS, daysBetween, fullName, LEAD_DAYS_MAX, NEXT_VISIT_LEAD_DAYS, PERMIT_LEAD_DAYS, TRIAL_LEAD_DAYS, VISIT_LEAD_DAYS } from "@/lib/hr/constants";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers, type NotifyLocale } from "@/lib/notifications/notify";
import { dateToDay, dayToDate } from "@/lib/planning/constants";

type ObjectIdT = mongoose.Types.ObjectId;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyModel = Model<any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any> & { _id: ObjectIdT; companyId: ObjectIdT };
type EmployeeRow = { _id: ObjectIdT; companyId: ObjectIdT; userId?: ObjectIdT | null; firstName: string; lastName?: string; leftAt?: Date | null };
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;
/** A date that is long past (files entered late) is not announced: the dashboard shows it. */
const PAST_DAYS = 30;

type Pass = { model: AnyModel; dateField: string; mark: string; kind: string; leadDays: (row: Row) => number; maxLead: number; filter?: Record<string, unknown>; label?: (row: Row) => string | null; toEmployee: boolean; confidential?: boolean };
const PASSES: Pass[] = [
  { model: EmployeeCredential, dateField: "expiresOn", mark: "notifiedAt", kind: "credential", leadDays: (row) => row.leadDays ?? 0, maxLead: LEAD_DAYS_MAX, filter: { status: "completed" }, label: (row) => row.title, toEmployee: true },
  { model: EmployeeHealthVisit, dateField: "visitDate", mark: "visitNotifiedAt", kind: "visit", leadDays: () => VISIT_LEAD_DAYS, maxLead: VISIT_LEAD_DAYS, filter: { status: "planned" }, toEmployee: true, confidential: true },
  { model: EmployeeHealthVisit, dateField: "nextDueDate", mark: "nextNotifiedAt", kind: "next_visit", leadDays: () => NEXT_VISIT_LEAD_DAYS, maxLead: NEXT_VISIT_LEAD_DAYS, filter: { status: "done" }, toEmployee: false, confidential: true },
  { model: Employee, dateField: "trialEndDate", mark: "trialNotifiedAt", kind: "trial_end", leadDays: () => TRIAL_LEAD_DAYS, maxLead: TRIAL_LEAD_DAYS, toEmployee: false },
  { model: Employee, dateField: "contractEndDate", mark: "contractNotifiedAt", kind: "contract_end", leadDays: () => CONTRACT_LEAD_DAYS, maxLead: CONTRACT_LEAD_DAYS, toEmployee: false },
  { model: Employee, dateField: "admin.permitExpiresOn", mark: "permitNotifiedAt", kind: "permit", leadDays: () => PERMIT_LEAD_DAYS, maxLead: PERMIT_LEAD_DAYS, toEmployee: true, confidential: true },
  { model: Employee, dateField: "admin.ademUntil", mark: "ademNotifiedAt", kind: "adem_end", leadDays: () => ADEM_LEAD_DAYS, maxLead: ADEM_LEAD_DAYS, toEmployee: false, confidential: true },
];

const formatDay = (day: string, locale: NotifyLocale) => new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(dayToDate(day));

export async function runHrDeadlinePass(now: Date = new Date()): Promise<{ notified: number; failed: number }> {
  const totals = { notified: 0, failed: 0 };
  const today = businessToday(now);
  const managers = new Map<string, string[]>();
  const managersOf = async (companyId: ObjectIdT, confidential: boolean) => {
    const key = `${companyId}:${confidential}`;
    if (!managers.has(key)) managers.set(key, await hrManagerIds(companyId, confidential));
    return managers.get(key) as string[];
  };

  for (const pass of PASSES) {
    const todayMs = dayToDate(today).getTime();
    // $expr keeps only the rows whose own reminder day is reached, so rows that must wait never fill the batch.
    const rows = await pass.model
      .find({
        ...pass.filter,
        ...(pass.model === Employee ? { leftAt: hereOn(today) } : {}),
        [pass.mark]: null,
        [pass.dateField]: { $gte: new Date(todayMs - PAST_DAYS * DAY_MS), $lte: new Date(todayMs + pass.maxLead * DAY_MS) },
        ...(pass.kind === "credential" ? { $expr: { $lte: [{ $subtract: ["$expiresOn", { $multiply: ["$leadDays", DAY_MS] }] }, new Date(todayMs)] } } : {}),
      })
      .sort({ [pass.dateField]: 1 })
      .limit(BATCH)
      .lean<Row[]>();
    if (rows.length === 0) continue;
    const companies = new Set((await Company.find({ _id: { $in: [...new Set(rows.map((row) => String(row.companyId)))] }, status: { $ne: "suspended" }, deletedAt: null }).select("_id").lean<Array<{ _id: ObjectIdT }>>()).map((row) => String(row._id)));
    const ids = pass.model === Employee ? rows.map((row) => row._id) : rows.map((row) => row.employeeId as ObjectIdT);
    const employees = new Map((await Employee.find({ _id: { $in: ids }, leftAt: hereOn(today) }).select("_id companyId userId firstName lastName leftAt").lean<EmployeeRow[]>()).map((row) => [String(row._id), row]));

    for (const row of rows) {
      const employee = employees.get(String(pass.model === Employee ? row._id : row.employeeId));
      const date = pass.dateField.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown> | null)?.[key], row) as Date;
      const day = dateToDay(date);
      if (!employee || !companies.has(String(row.companyId)) || String(employee.companyId) !== String(row.companyId) || daysBetween(today, day) > pass.leadDays(row)) continue;
      // A next check-up already booked needs no reminder of its own.
      if (pass.kind === "next_visit" && (await EmployeeHealthVisit.exists({ companyId: row.companyId, employeeId: employee._id, _id: { $ne: row._id }, status: { $in: ["planned", "done"] }, visitDate: { $gte: row.visitDate } }))) continue;
      const claimed = await pass.model.updateOne({ _id: row._id, companyId: row.companyId, [pass.mark]: null, [pass.dateField]: date }, { $set: { [pass.mark]: now } });
      if (claimed.modifiedCount !== 1) continue;
      try {
        const name = fullName(employee);
        const label = pass.label?.(row) ?? null;
        const send = (userIds: string[], own: boolean) => {
          const link = own ? "/my-hr" : `/hr/employees/${employee._id}`;
          return notifyUsers({
            companyId: row.companyId,
            userIds,
            type: "hr_deadline",
            entityType: "employee",
            entityId: employee._id,
            entityName: own ? (label ?? name) : name,
            metadata: { link, kind: pass.kind },
            link,
            title: (locale) => translate(locale, `hr.notification.${pass.kind}${own ? "Own" : ""}Title`, { name, label: label ?? "" }),
            message: (locale) => translate(locale, `hr.notification.${daysBetween(today, day) < 0 ? "wasDue" : "due"}`, { date: formatDay(day, locale) }),
            push: true,
          });
        };
        const ownId = employee.userId ? String(employee.userId) : null;
        const hr = await managersOf(row.companyId, Boolean(pass.confidential));
        await send(hr.filter((id) => !(pass.toEmployee && id === ownId)), false);
        if (pass.toEmployee && ownId) await send([ownId], true);
        totals.notified += 1;
      } catch (error) {
        // Release the claim so the next run tries again.
        await pass.model.updateOne({ _id: row._id, [pass.mark]: now }, { $set: { [pass.mark]: null } });
        totals.failed += 1;
        console.error("[hr-deadlines] notification failed", { kind: pass.kind, recordId: String(row._id), error });
      }
    }
  }
  return totals;
}
