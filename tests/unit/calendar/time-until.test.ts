/** QA A-11: time left until an appointment, from the actual send time (EN/FR). */
import { describe, expect, it } from "vitest";

import { formatDuration, timeUntil, timeUntilTexts } from "@/lib/calendar/time-until";

/** French Intl uses no-break spaces ("5\u00a0minutes"): compare as plain text. */
const plain = (value: unknown): unknown => (typeof value === "string" ? value.replace(/[\u00a0\u202f]/g, " ") : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)])) : value);

const sentAt = new Date("2026-12-10T08:55:00.000Z"); // 09:55 Luxembourg
const at = (iso: string) => ({ start: new Date(iso), allDay: false });

describe("formatDuration", () => {
  it.each([
    [5, "fr", "5 minutes"],
    [1, "fr", "1 minute"],
    [60, "fr", "1 heure"],
    [90, "fr", "1 heure et 30 minutes"],
    [90, "en", "1 hour and 30 minutes"],
    [24 * 60, "fr", "1 jour"],
    [2 * 24 * 60 + 185, "en", "2 days and 3 hours"],
    [24 * 60 + 23 * 60 + 50, "en", "2 days"],
  ] as const)("%i min (%s) → %s", (minutes, locale, expected) => {
    expect(plain(formatDuration(minutes, locale))).toBe(expected);
  });
});

describe("timeUntil", () => {
  it("counts from the send time, rounded to the minute", () => {
    expect(plain(timeUntil(at("2026-12-10T09:00:00.000Z"), sentAt, "fr"))).toEqual({ kind: "upcoming", duration: "5 minutes" });
    expect(plain(timeUntil(at("2026-12-10T09:00:20.000Z"), sentAt, "en"))).toEqual({ kind: "upcoming", duration: "5 minutes" });
    expect(plain(timeUntil(at("2026-12-10T10:10:00.000Z"), sentAt, "en"))).toEqual({ kind: "upcoming", duration: "1 hour and 15 minutes" });
  });

  it("says 'now' within the minute and 'started … ago' when late", () => {
    expect(timeUntil(at("2026-12-10T08:55:10.000Z"), sentAt, "fr").kind).toBe("now");
    expect(plain(timeUntil(at("2026-12-10T08:52:00.000Z"), sentAt, "fr"))).toEqual({ kind: "started", duration: "3 minutes" });
  });

  it("all-day events use Luxembourg calendar days", () => {
    expect(plain(timeUntil({ start: "2026-12-10T00:00:00.000Z", allDay: true }, sentAt, "fr"))).toEqual({ kind: "day", relativeDay: "aujourd’hui" });
    expect(plain(timeUntil({ start: "2026-12-11T00:00:00.000Z", allDay: true }, sentAt, "en"))).toEqual({ kind: "day", relativeDay: "tomorrow" });
    expect(plain(timeUntil({ start: "2026-12-13T00:00:00.000Z", allDay: true }, sentAt, "fr"))).toEqual({ kind: "day", relativeDay: "dans 3 jours" });
    // 23:30 UTC on the 10th is already the 11th in Luxembourg: the 11th is "today".
    expect(timeUntil({ start: "2026-12-11T00:00:00.000Z", allDay: true }, new Date("2026-12-10T23:30:00.000Z"), "en").kind === "day").toBe(true);
    expect(plain(timeUntil({ start: "2026-12-11T00:00:00.000Z", allDay: true }, new Date("2026-12-10T23:30:00.000Z"), "en"))).toEqual({ kind: "day", relativeDay: "today" });
  });
});

describe("timeUntilTexts", () => {
  it("gives the short form and the sentence form", () => {
    expect(plain(timeUntilTexts({ kind: "upcoming", duration: "5 minutes" }, "fr"))).toEqual({ short: "dans 5 minutes", phrase: "commence dans 5 minutes" });
    expect(plain(timeUntilTexts({ kind: "now" }, "en"))).toEqual({ short: "now", phrase: "starts now" });
    expect(plain(timeUntilTexts({ kind: "started", duration: "3 minutes" }, "fr"))).toEqual({ short: "commencé il y a 3 minutes", phrase: "a commencé il y a 3 minutes" });
    expect(plain(timeUntilTexts({ kind: "day", relativeDay: "demain" }, "fr"))).toEqual({ short: "demain", phrase: "a lieu demain" });
  });
});
