/** M03/B3: RFC 5545 writer: escaping, 75-octet folding (UTF-8 safe), all-day dates, UTC times, CRLF. */
import { describe, expect, it } from "vitest";

import { allDayExclusiveEnd, buildIcs, escapeIcsText, foldIcsLine, formatIcsDate, formatIcsUtc } from "@/lib/calendar/ics";

const octets = (value: string) => new TextEncoder().encode(value).length;

describe("escapeIcsText", () => {
  it.each([
    ["a,b", "a\\,b"],
    ["a;b", "a\\;b"],
    ["back\\slash", "back\\\\slash"],
    ["line1\nline2", "line1\\nline2"],
    ["line1\r\nline2", "line1\\nline2"],
    ["Réunion, chantier; étage\n2", "Réunion\\, chantier\\; étage\\n2"],
    ["", ""],
  ])("%j → %j", (input, expected) => {
    expect(escapeIcsText(input)).toBe(expected);
  });
});

describe("foldIcsLine", () => {
  it("keeps lines of at most 75 octets unchanged", () => {
    const line = `SUMMARY:${"a".repeat(67)}`;
    expect(octets(line)).toBe(75);
    expect(foldIcsLine(line)).toBe(line);
  });

  it("folds longer lines into ≤ 75-octet lines with a leading space, losslessly", () => {
    const line = `DESCRIPTION:${"x".repeat(200)}`;
    const folded = foldIcsLine(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts) expect(octets(part)).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((part) => part.startsWith(" "))).toBe(true);
    expect(parts.map((part, index) => (index === 0 ? part : part.slice(1))).join("")).toBe(line);
  });

  it("never splits a multi-byte character (accents, emoji)", () => {
    const line = `SUMMARY:${"é".repeat(60)}🏗️${"à".repeat(30)}`;
    const parts = foldIcsLine(line).split("\r\n");
    for (const part of parts) {
      expect(octets(part)).toBeLessThanOrEqual(75);
      expect(part).not.toContain("�");
    }
    expect(parts.map((part, index) => (index === 0 ? part : part.slice(1))).join("")).toBe(line);
  });

  it("folds exactly like the TextEncoder byte count (M03/T7): 1-, 2-, 3- and 4-octet characters and lone surrogates", () => {
    // The former implementation, kept as the reference.
    const encoder = new TextEncoder();
    const reference = (line: string) => {
      if (encoder.encode(line).length <= 75) return line;
      const parts: string[] = [];
      let current = "";
      let size = 0;
      let limit = 75;
      for (const char of line) {
        const bytes = encoder.encode(char).length;
        if (size + bytes > limit) {
          parts.push(current);
          current = "";
          size = 0;
          limit = 74;
        }
        current += char;
        size += bytes;
      }
      parts.push(current);
      return parts.join("\r\n ");
    };
    const alphabet = ["a", "Z", ";", "é", "ß", "€", "中", "🏗", "😀", "\uD800", "\uDC00", " "];
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let run = 0; run < 2_000; run += 1) {
      const length = Math.floor(random() * 120);
      const line = `SUMMARY:${Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join("")}`;
      expect(foldIcsLine(line), JSON.stringify(line)).toBe(reference(line));
    }
    // Exactly 25 UTF-16 units of 3-octet characters = 75 octets: unchanged; one more: folded.
    expect(foldIcsLine("€".repeat(25))).toBe("€".repeat(25));
    expect(foldIcsLine("€".repeat(26))).toBe(`${"€".repeat(25)}\r\n €`);
  });
});

describe("dates", () => {
  it("formats UTC date-times and dates", () => {
    expect(formatIcsUtc(new Date("2026-12-01T08:05:09.000Z"))).toBe("20261201T080509Z");
    expect(formatIcsDate(new Date("2026-03-07T00:00:00.000Z"))).toBe("20260307");
  });

  it("all-day DTEND is exclusive: the day after the (inclusive) end, at least start + 1", () => {
    const day = new Date("2026-12-07T00:00:00.000Z");
    expect(formatIcsDate(allDayExclusiveEnd(day, day))).toBe("20261208");
    expect(formatIcsDate(allDayExclusiveEnd(day, new Date("2026-12-09T00:00:00.000Z")))).toBe("20261210");
    expect(formatIcsDate(allDayExclusiveEnd(day, new Date("2026-12-01T00:00:00.000Z")))).toBe("20261208");
  });
});

describe("buildIcs", () => {
  const now = new Date("2026-12-01T10:00:00.000Z");
  const ics = buildIcs({
    calendarName: "ROBY – Alpha, Bâtiment",
    now,
    items: [
      { uid: "event-1@roby.lu", title: "Visit; site, 2", start: new Date("2026-12-02T08:00:00.000Z"), end: new Date("2026-12-02T09:30:00.000Z"), allDay: false, location: "1, rue X", url: "https://app.roby.lu/calendar?event=1" },
      { uid: "invoice_due-2@roby.lu", title: "Invoice FAC-1 due", start: new Date("2026-12-07T00:00:00.000Z"), end: new Date("2026-12-07T00:00:00.000Z"), allDay: true },
    ],
  });

  it("is a VCALENDAR with CRLF line ends and one VEVENT per item", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/\n/);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("X-WR-CALNAME:ROBY – Alpha\\, Bâtiment");
  });

  it("timed events use UTC, all-day events VALUE=DATE; DTSTAMP, UID, SUMMARY escaped, URL", () => {
    expect(ics).toContain("UID:event-1@roby.lu\r\nDTSTAMP:20261201T100000Z\r\nDTSTART:20261202T080000Z\r\nDTEND:20261202T093000Z");
    expect(ics).toContain("SUMMARY:Visit\\; site\\, 2");
    expect(ics).toContain("LOCATION:1\\, rue X");
    expect(ics).toContain("URL:https://app.roby.lu/calendar?event=1");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261207\r\nDTEND;VALUE=DATE:20261208");
  });

  it("an empty feed is still a valid calendar", () => {
    expect(buildIcs({ calendarName: "x", now, items: [] })).not.toContain("BEGIN:VEVENT");
  });
});
