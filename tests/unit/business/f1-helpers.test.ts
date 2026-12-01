/**
 * M03/F1: pure helpers of the shared Business Center UI: SWR keys (sorted params, empty values dropped, arrays as
 * csv), due-date states on Europe/Luxembourg days, avatar initials.
 */
import { describe, expect, it } from "vitest";

import { dueState } from "@/components/business/DueDateBadge";
import { initials } from "@/components/business/UserAvatarStack";
import { buildKey } from "@/hooks/business-query";

describe("buildKey", () => {
  it("sorts params, drops empty values and joins arrays", () => {
    expect(buildKey("/api/tasks", { status: ["todo", "blocked"], assigneeId: "me", search: "", page: 1, projectId: null, overdue: undefined })).toBe(
      "/api/tasks?assigneeId=me&page=1&status=todo%2Cblocked"
    );
    expect(buildKey("/api/projects", {})).toBe("/api/projects");
    expect(buildKey("/api/projects", { status: [] })).toBe("/api/projects");
  });
});

describe("dueState (Europe/Luxembourg)", () => {
  const now = new Date("2026-12-01T10:00:00.000Z");
  it.each([
    ["2026-11-30T12:00:00.000Z", false, "overdue"],
    ["2026-12-01T22:30:00.000Z", false, "today"],
    ["2026-12-01T23:30:00.000Z", false, "soon"],
    ["2026-12-03T12:00:00.000Z", false, "soon"],
    ["2026-12-04T12:00:00.000Z", false, "later"],
    ["2026-11-30T12:00:00.000Z", true, "done"],
  ])("%s (done=%s) → %s", (due, done, state) => {
    expect(dueState(due, done, now)).toBe(state);
  });
  it("returns null without a due date", () => {
    expect(dueState(null, false, now)).toBeNull();
  });
});

describe("initials", () => {
  it.each([["Alpha Technician", "AT"], ["Élodie", "ÉL"], ["  ", "?"], ["Jean Paul Marie", "JM"]])("%s → %s", (name, value) => {
    expect(initials(name)).toBe(value);
  });
});
