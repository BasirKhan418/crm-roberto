/** M03/B3: calendar feed rules: source filtering by module permission + feature, range, deadline days. */
import { describe, expect, it } from "vitest";

import {
  allowedCalendarSources,
  CALENDAR_SOURCES,
  GENERAL_CALENDAR_SOURCES,
  INTERNAL_CALENDAR_SOURCES,
  checkCalendarRange,
  deadlineDay,
  quoteExpiryDate,
  seesAllCalendarEvents,
  SOURCE_MODULE,
  type CalendarModuleKey,
} from "@/lib/calendar/feed-rules";

const allModules = (value: boolean): Record<CalendarModuleKey, boolean> => ({
  calendar: value,
  quotes: value,
  invoices: value,
  tasks: value,
  expenses: value,
  clients: value,
  projects: value,
});
const on = { businessCenter: true, expenses: true };

describe("allowedCalendarSources", () => {
  // Universal Planning spec (18 Dec 2026) §3 / §8: without a request the feed is the General agenda (so the ICS feed
  // to Google / Outlook is unchanged); the internal sources come only when the Internal / All agenda asks for them.
  it("every General source when every module is visible and features are on (no request = General agenda)", () => {
    const view = allModules(true);
    expect(allowedCalendarSources({ canView: (module) => view[module], featureFlags: on })).toEqual([...GENERAL_CALENDAR_SOURCES]);
    expect(allowedCalendarSources({ canView: (module) => view[module], featureFlags: on })).not.toEqual(expect.arrayContaining([...INTERNAL_CALENDAR_SOURCES]));
  });

  it("the Internal / All agenda gets the internal sources when it asks for them", () => {
    const view = allModules(true);
    expect(allowedCalendarSources({ requested: [...INTERNAL_CALENDAR_SOURCES], canView: (module) => view[module], featureFlags: on })).toEqual([...INTERNAL_CALENDAR_SOURCES]);
    expect(allowedCalendarSources({ requested: [...CALENDAR_SOURCES], canView: (module) => view[module], featureFlags: on })).toEqual([...CALENDAR_SOURCES]);
  });

  it.each(Object.entries(SOURCE_MODULE))("drops %s without view on %s", (source, module) => {
    const view = { ...allModules(true), [module]: false };
    expect(allowedCalendarSources({ requested: [...CALENDAR_SOURCES], canView: (key) => view[key], featureFlags: on })).not.toContain(source);
  });

  it("drops business-center sources when the feature is off, and supplier payments without expenses", () => {
    const view = allModules(true);
    expect(allowedCalendarSources({ canView: (key) => view[key], featureFlags: { businessCenter: false, expenses: true } })).toEqual([
      "quote_expiry",
      "invoice_due",
      "supplier_payment_due",
      "follow_up",
    ]);
    expect(allowedCalendarSources({ canView: (key) => view[key], featureFlags: { businessCenter: true, expenses: false } })).not.toContain("supplier_payment_due");
  });

  it("intersects with the requested sources (empty request = the General agenda)", () => {
    const view = { ...allModules(true), invoices: false };
    expect(allowedCalendarSources({ requested: ["invoice_due", "task_due"], canView: (key) => view[key], featureFlags: on })).toEqual(["task_due"]);
    expect(allowedCalendarSources({ requested: [], canView: () => true, featureFlags: on })).toHaveLength(GENERAL_CALENDAR_SOURCES.length);
  });

  it("a technician with the default rights (calendar, tasks, projects; no quotes/invoices/expenses/clients)", () => {
    const technician: Record<CalendarModuleKey, boolean> = { calendar: true, quotes: false, invoices: false, tasks: true, expenses: false, clients: false, projects: true };
    expect(allowedCalendarSources({ canView: (key) => technician[key], featureFlags: on })).toEqual(["event", "task_due", "project_start", "project_end"]);
  });
});

describe("checkCalendarRange", () => {
  const from = new Date("2026-12-01T00:00:00.000Z");
  it.each([
    [new Date("2026-12-31T00:00:00.000Z"), { ok: true }],
    [new Date(from.getTime() + 92 * 86_400_000), { ok: true }],
    [new Date(from.getTime() + 92 * 86_400_000 + 1), { ok: false, reason: "tooLong" }],
    [from, { ok: false, reason: "order" }],
    [new Date("2026-11-01T00:00:00.000Z"), { ok: false, reason: "order" }],
  ])("to=%s → %j", (to, expected) => {
    expect(checkCalendarRange(from, to)).toEqual(expected);
  });
});

describe("visibility and dates", () => {
  it("administrators, managers and calendar:manage see every event", () => {
    expect(seesAllCalendarEvents("administrator", false)).toBe(true);
    expect(seesAllCalendarEvents("manager", false)).toBe(true);
    expect(seesAllCalendarEvents("technician", false)).toBe(false);
    expect(seesAllCalendarEvents("secretary", true)).toBe(true);
    expect(seesAllCalendarEvents(undefined, false)).toBe(false);
  });

  it("deadlineDay = 00:00 UTC of the Luxembourg calendar date (winter and summer time)", () => {
    expect(deadlineDay(new Date("2026-12-01T23:30:00.000Z")).toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(deadlineDay(new Date("2026-12-01T22:59:00.000Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(deadlineDay(new Date("2026-07-01T22:30:00.000Z")).toISOString()).toBe("2026-07-02T00:00:00.000Z");
    expect(deadlineDay(new Date("2026-07-01T00:00:00.000Z")).toISOString()).toBe("2026-07-01T00:00:00.000Z");
  });

  it("quote expiry = date + validityDays (30 when missing)", () => {
    expect(quoteExpiryDate(new Date("2026-12-01T00:00:00.000Z"), 15).toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(quoteExpiryDate(new Date("2026-12-01T00:00:00.000Z"), null).toISOString()).toBe("2026-12-31T00:00:00.000Z");
  });
});
