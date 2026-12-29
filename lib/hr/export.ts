/** Human resources (29 Dec 2026): the timesheets as a table (pure): one line per shift, in day order. */
import type { StaffTime } from "@/lib/hr/types";
import { translate } from "@/lib/i18n/messages";

const COLUMNS = ["number", "employee", "day", "start", "end", "break", "hours", "project", "client", "note", "status"] as const;

export function timesheetTable(time: StaffTime, locale: "en" | "fr"): { headers: string[]; rows: Array<Record<string, string | number>> } {
  const t = (key: string) => translate(locale, `hr.time.${key}`);
  const people = new Map(time.employees.map((row) => [row._id, row]));
  const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
  const rows = [...time.shifts]
    .sort((a, b) => a.day.localeCompare(b.day) || a.clockIn.localeCompare(b.clockIn))
    .map((shift) => {
      const person = people.get(shift.employeeId);
      return {
        [t("csv.number")]: person?.employeeNumber ?? "",
        [t("csv.employee")]: person?.name ?? "",
        [t("csv.day")]: shift.day,
        [t("csv.start")]: shift.start,
        [t("csv.end")]: shift.end ?? "",
        [t("csv.break")]: shift.pausedMinutes,
        [t("csv.hours")]: hours(shift.workedMinutes),
        [t("csv.project")]: shift.project?.label ?? "",
        [t("csv.client")]: shift.project?.client ?? "",
        [t("csv.note")]: shift.note ?? "",
        [t("csv.status")]: translate(locale, `hr.shiftStatuses.${shift.status}`),
      };
    });
  return { headers: COLUMNS.map((column) => t(`csv.${column}`)), rows };
}
