/**
 * Human resources (29 Dec 2026): the 11 legal public holidays of Luxembourg (pure). A holiday taken over one of them
 * does not use a day of leave, and nobody is expected to work that day.
 */
import { addDays } from "@/lib/calendar/view";

/** Easter Sunday (Gregorian calendar, Meeus / Jones / Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function luxembourgHolidays(year: number): string[] {
  const easter = easterSunday(year);
  return [`${year}-01-01`, addDays(easter, 1), `${year}-05-01`, `${year}-05-09`, addDays(easter, 39), addDays(easter, 50), `${year}-06-23`, `${year}-08-15`, `${year}-11-01`, `${year}-12-25`, `${year}-12-26`].sort();
}

/** The public holidays from `from` to `to`; none when the company is not in Luxembourg. */
export function holidaySet(from: string, to: string, luxembourg: boolean): Set<string> {
  const out = new Set<string>();
  if (!luxembourg) return out;
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year += 1) for (const day of luxembourgHolidays(year)) if (day >= from && day <= to) out.add(day);
  return out;
}
