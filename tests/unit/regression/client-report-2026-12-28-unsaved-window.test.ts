/**
 * Client report 28 Dec 2026 BUG-12: the « Modifications non enregistrées » window stays until a button is pressed on
 * purpose, and the journal form behind it is never taken away by a refresh.
 */
import { describe, expect, it } from "vitest";

import { isLeftoverPress } from "@/components/navigation/leave-question";
import { dayScreen } from "@/lib/daily-reports/helpers";

describe("the question is only answered on purpose", () => {
  it("ignores a key still held down and the second click of a double click", () => {
    expect(isLeftoverPress({ type: "keydown", repeat: true })).toBe(true);
    expect(isLeftoverPress({ type: "click", detail: 2 })).toBe(true);
  });
  it("accepts a new press: key, click, tap, assistive technology (detail 0)", () => {
    expect(isLeftoverPress({ type: "keydown", repeat: false })).toBe(false);
    expect(isLeftoverPress({ type: "click", detail: 1 })).toBe(false);
    expect(isLeftoverPress({ type: "click", detail: 0 })).toBe(false);
  });
});

describe("the journal form stays on screen while it is written", () => {
  const base = { failed: false, loaded: true, hasReport: false, writing: false, canWrite: true, isFuture: false };
  it("opens as before", () => {
    expect(dayScreen({ ...base, loaded: false })).toBe("loading");
    expect(dayScreen({ ...base, loaded: false, failed: true })).toBe("error");
    expect(dayScreen(base)).toBe("form");
    expect(dayScreen({ ...base, hasReport: true })).toBe("read");
    expect(dayScreen({ ...base, canWrite: false })).toBe("none");
    expect(dayScreen({ ...base, isFuture: true })).toBe("none");
  });
  it("a failed refresh, a report that appears or a session read again never removes it", () => {
    const writing = { ...base, writing: true };
    expect(dayScreen({ ...writing, failed: true })).toBe("form");
    expect(dayScreen({ ...writing, loaded: false, failed: true })).toBe("form");
    expect(dayScreen({ ...writing, hasReport: true })).toBe("form");
    expect(dayScreen({ ...writing, canWrite: false })).toBe("form");
  });
  it("a loaded report stays readable when a later refresh fails", () => {
    expect(dayScreen({ ...base, hasReport: true, failed: true })).toBe("read");
  });
});
