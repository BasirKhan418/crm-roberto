/**
 * Human resources (29 Dec 2026): who works on which day. Every count of days or hours (Absences, HR files, leave
 * balances, working hours, planning) reads the calendar of the person here and counts with lib/hr/time.ts, so a public
 * holiday or a day off in a part-time week gives the same result everywhere. Every query is filtered by companyId.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Employee from "@/db/models/Employee";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { companyHolidays, type Holidays } from "@/lib/hr/public-holidays";
import { companySchedule, type ScheduleDay, type WorkCalendar } from "@/lib/hr/time";
import { dateToDay, dayToDate } from "@/lib/planning/constants";

type ObjectIdT = mongoose.Types.ObjectId;
export type CompanyTime = { schedule: ScheduleDay[]; holidays: Holidays };
type PersonDates = { schedule?: ScheduleDay[] | null; startDate?: Date | null; leftAt?: Date | null };

/** What the company sets for everyone: the working time of the planning, and the public holidays of Luxembourg. */
export async function companyTime(companyId: ObjectIdT): Promise<CompanyTime> {
  const { planning } = await loadCompanyPlanningContext(companyId);
  return { schedule: companySchedule(planning), holidays: companyHolidays(planning.publicHolidays) };
}

/** The person's own week, else the company's. An empty own schedule counts as none. */
export const scheduleOf = (own: ScheduleDay[] | null | undefined, company: ScheduleDay[]): { custom: boolean; days: ScheduleDay[] } =>
  own?.length ? { custom: true, days: own.map((row) => ({ day: row.day, start: row.start, end: row.end, breakMinutes: row.breakMinutes ?? 0 })) } : { custom: false, days: company };

/** The calendar of one person: their week, from their first to their last day in the company. */
export const calendarOf = (person: PersonDates | null | undefined, company: CompanyTime): WorkCalendar => ({
  schedule: scheduleOf(person?.schedule, company.schedule).days,
  holidays: company.holidays,
  activeFrom: person?.startDate ? dateToDay(person.startDate) : null,
  activeTo: person?.leftAt ? dateToDay(person.leftAt) : null,
});

/** The calendars of user accounts; an account without an employee file follows the company's working time. */
export async function memberCalendars(companyId: ObjectIdT, userIds: ReadonlyArray<unknown>): Promise<(userId: unknown) => WorkCalendar> {
  await ConnectDb();
  const ids = [...new Set(userIds.filter(Boolean).map(String))].filter((id) => /^[a-f0-9]{24}$/i.test(id));
  const [company, rows] = await Promise.all([
    companyTime(companyId),
    ids.length ? Employee.find({ companyId, userId: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } }).select("userId schedule startDate leftAt").lean<Array<PersonDates & { userId: ObjectIdT }>>() : [],
  ]);
  const people = new Map(rows.map((row) => [String(row.userId), row]));
  return (userId) => calendarOf(people.get(String(userId ?? "")), company);
}

/** Filter on `leftAt`: still in the company on that day (nobody has left, or their last day is that day or later). */
export const hereOn = (day: string) => ({ $not: { $lt: dayToDate(day) } });
