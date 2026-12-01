/**
 * M03/B3: RFC 5545 calendar writer (pure). Read-only subscription feed for Google Calendar / Outlook.
 * - Text values escape backslash, semicolon, comma and newlines (§3.3.11).
 * - Content lines are folded at 75 octets (UTF-8 safe: never splits a multi-byte character), CRLF line ends (§3.1).
 * - Timed events use UTC (DTSTART:20261201T090000Z); all-day events use VALUE=DATE with an exclusive DTEND
 *   (the stored `end` is the last day, inclusive).
 */
export type IcsItem = {
  uid: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  description?: string | null;
  location?: string | null;
  url?: string | null;
};

const NEEDS_ESCAPE = /[\\;,\r\n]/;
const ASCII_ONLY = /^[\x00-\x7f]*$/;

export function escapeIcsText(value: string): string {
  if (!NEEDS_ESCAPE.test(value)) return value;
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}

/** UTF-8 octets of one code point (a lone surrogate is encoded as U+FFFD: 3 octets, like TextEncoder). */
function utf8Octets(char: string): number {
  const code = char.codePointAt(0)!;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  return code < 0x10000 ? 3 : 4;
}

/** Folds one content line into 75-octet chunks; continuation lines start with a single space. */
export function foldIcsLine(line: string): string {
  // M03/T7: no TextEncoder buffer per line/char (the ICS feed folds thousands of lines). ≤ 25 UTF-16 units
  // can never exceed 75 octets.
  if (line.length <= 25 || (line.length <= 75 && ASCII_ONLY.test(line))) return line;
  let total = 0;
  for (const char of line) total += utf8Octets(char);
  if (total <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  let limit = 75;
  for (const char of line) {
    const bytes = utf8Octets(char);
    if (size + bytes > limit) {
      parts.push(current);
      current = "";
      size = 0;
      limit = 74; // the leading space of a continuation line counts toward its 75 octets
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const pad = (value: number) => String(value).padStart(2, "0");

export function formatIcsUtc(date: Date): string {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

/** Calendar date (YYYYMMDD) of an all-day item, read in UTC (all-day items are stored at 00:00 UTC). */
export function formatIcsDate(date: Date): string {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}

/** All-day items store their last day (inclusive) in `end`; DTEND is exclusive: the day after it (≥ start + 1 day). */
export function allDayExclusiveEnd(start: Date, end: Date): Date {
  const startDay = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const endDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  return new Date(Math.max(startDay, endDay) + 24 * 60 * 60 * 1000);
}

export function buildIcs(params: { calendarName: string; items: IcsItem[]; now: Date }): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ROBY HUB//Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(params.calendarName)}`,
    "X-PUBLISHED-TTL:PT1H",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
  ];
  const stamp = formatIcsUtc(params.now);
  for (const item of params.items) {
    lines.push("BEGIN:VEVENT", `UID:${item.uid}`, `DTSTAMP:${stamp}`);
    if (item.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDate(item.start)}`, `DTEND;VALUE=DATE:${formatIcsDate(allDayExclusiveEnd(item.start, item.end))}`);
    } else {
      const end = item.end.getTime() > item.start.getTime() ? item.end : item.start;
      lines.push(`DTSTART:${formatIcsUtc(item.start)}`, `DTEND:${formatIcsUtc(end)}`);
    }
    lines.push(`SUMMARY:${escapeIcsText(item.title)}`);
    if (item.description) lines.push(`DESCRIPTION:${escapeIcsText(item.description)}`);
    if (item.location) lines.push(`LOCATION:${escapeIcsText(item.location)}`);
    if (item.url) lines.push(`URL:${item.url}`);
    lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
