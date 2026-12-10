/**
 * QA A-11: "how long until the appointment", computed from the moment the reminder is actually sent.
 * Timed events: "in 5 minutes", "in 1 hour and 30 minutes", "in 2 days and 3 hours"; "now" within the minute;
 * "started 2 minutes ago" if a reminder ever leaves late. All-day events: "today", "tomorrow", "in 3 days"
 * (Luxembourg calendar days). Plain Intl, EN/FR, no library.
 */
import { translate } from "@/lib/i18n/messages";
import { BUSINESS_TIME_ZONE, zonedParts } from "@/lib/tasks/dates";

export type TimeUntil =
  | { kind: "upcoming"; duration: string }
  | { kind: "now" }
  | { kind: "started"; duration: string }
  | { kind: "day"; relativeDay: string };

type Locale = "en" | "fr";
type Unit = "day" | "hour" | "minute";

function unit(locale: Locale, value: number, name: Unit): string {
  return new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: "long" }).format(value);
}

/** 95 → "1 hour and 35 minutes"; 1500 → "1 day and 1 hour" (two units at most, the smaller one rounded). */
export function formatDuration(totalMinutes: number, locale: Locale): string {
  const minutes = Math.max(1, Math.round(totalMinutes));
  const parts: string[] = [];
  if (minutes < 60) {
    parts.push(unit(locale, minutes, "minute"));
  } else if (minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    parts.push(unit(locale, hours, "hour"));
    if (rest > 0) parts.push(unit(locale, rest, "minute"));
  } else {
    let days = Math.floor(minutes / (24 * 60));
    let hours = Math.round((minutes - days * 24 * 60) / 60);
    if (hours === 24) {
      days += 1;
      hours = 0;
    }
    parts.push(unit(locale, days, "day"));
    if (hours > 0) parts.push(unit(locale, hours, "hour"));
  }
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(parts);
}

function luxDayNumber(instant: Date): number {
  const parts = zonedParts(instant, BUSINESS_TIME_ZONE);
  return Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000;
}

export function timeUntil(event: { start: Date | string; allDay?: boolean | null }, sentAt: Date, locale: Locale): TimeUntil {
  const start = new Date(event.start);
  if (event.allDay) {
    // All-day items are stored at 00:00 UTC of their day (D21): compare calendar days.
    const eventDay = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()) / 86_400_000;
    const days = Math.round(eventDay - luxDayNumber(sentAt));
    return { kind: "day", relativeDay: new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day") };
  }
  const minutes = Math.round((start.getTime() - sentAt.getTime()) / 60_000);
  if (minutes === 0) return { kind: "now" };
  if (minutes < 0) return { kind: "started", duration: formatDuration(-minutes, locale) };
  return { kind: "upcoming", duration: formatDuration(minutes, locale) };
}

/** "in 5 minutes" (subject, "Starts" row, notification) and "starts in 5 minutes" (email sentence). */
export function timeUntilTexts(timing: TimeUntil, locale: Locale): { short: string; phrase: string } {
  const vars = { duration: "duration" in timing ? timing.duration : "", day: timing.kind === "day" ? timing.relativeDay : "" };
  return {
    short: translate(locale, `calendar.timeUntil.short.${timing.kind}`, vars),
    phrase: translate(locale, `calendar.timeUntil.phrase.${timing.kind}`, vars),
  };
}
