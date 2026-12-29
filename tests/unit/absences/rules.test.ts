import { describe, expect, it } from "vitest";

import { ABSENCE_STATUSES, type AbsenceStatus } from "@/lib/absences/constants";
import { canSeeTeamAbsences, canTransitionAbsence, cancelDecision, overlappingDays } from "@/lib/absences/rules";
import { companyHolidays } from "@/lib/hr/public-holidays";
import { companySchedule, leaveDays } from "@/lib/hr/time";
import { createAbsenceSchema } from "@/validators/absence.schema";

const WEEK = { schedule: companySchedule({ workingDays: [1, 2, 3, 4, 5], dayStart: "08:00", dayEnd: "17:00" }), holidays: companyHolidays(true) };

const ALLOWED: Record<AbsenceStatus, AbsenceStatus[]> = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["cancelled"],
  rejected: [],
  cancelled: [],
};

describe("absence status machine", () => {
  const cases = ABSENCE_STATUSES.flatMap((from) => ABSENCE_STATUSES.map((to) => ({ from, to, allowed: ALLOWED[from].includes(to) })));
  it.each(cases)("$from → $to: $allowed", ({ from, to, allowed }) => {
    expect(canTransitionAbsence(from, to)).toBe(allowed);
  });
});

describe("team scope (M05-D2)", () => {
  it.each([
    [{ canView: true, canCreate: true, canManage: true }, true],
    [{ canView: true, canCreate: true, canManage: false }, false],
    [{ canView: true, canCreate: false, canManage: false }, true],
    [{ canView: false, canCreate: false, canManage: false }, false],
  ])("%o → %s", (permissions, result) => {
    expect(canSeeTeamAbsences(permissions)).toBe(result);
  });
});

describe("cancelDecision", () => {
  it.each([
    ["pending", true, false, { ok: true, noteRequired: false }],
    ["pending", false, true, { ok: true, noteRequired: false }],
    ["approved", false, true, { ok: true, noteRequired: true }],
    ["approved", true, true, { ok: true, noteRequired: true }],
    ["approved", true, false, { ok: false, status: 403 }],
    ["pending", false, false, { ok: false, status: 403 }],
    ["rejected", true, true, { ok: false, status: 409 }],
    ["cancelled", true, false, { ok: false, status: 409 }],
  ] as const)("%s, owner %s, manager %s → %o", (status, isOwner, canManage, result) => {
    expect(cancelDecision({ status, isOwner, canManage })).toEqual(result);
  });
});

describe("days of an absence (the shared rule, Monday to Friday)", () => {
  it.each([
    // 2026-12-07 is a Monday.
    [{ startDate: "2026-12-07", endDate: "2026-12-11" }, 5],
    [{ startDate: "2026-12-07", endDate: "2026-12-13" }, 5],
    [{ startDate: "2026-12-12", endDate: "2026-12-13" }, 0],
    [{ startDate: "2026-12-07", endDate: "2026-12-07", halfDayStart: true }, 0.5],
    [{ startDate: "2026-12-07", endDate: "2026-12-11", halfDayStart: true, halfDayEnd: true }, 4],
    [{ startDate: "2026-12-11", endDate: "2026-12-14", halfDayEnd: true }, 1.5],
    [{ startDate: "2026-12-12", endDate: "2026-12-14", halfDayStart: true }, 1],
    [{ startDate: "2026-12-14", endDate: "2026-12-07" }, 0],
    [{ startDate: "2026-10-23", endDate: "2026-10-27" }, 3],
  ])("%o → %s", (input, result) => {
    expect(leaveDays(input, WEEK)).toBe(result);
  });
});

describe("overlappingDays", () => {
  it.each([
    ["2026-12-01", "2026-12-10", "2026-12-08", "2026-12-12", ["2026-12-08", "2026-12-09", "2026-12-10"]],
    ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", []],
    ["2026-12-05", "2026-12-05", "2026-12-01", "2026-12-31", ["2026-12-05"]],
  ])("%s..%s ∩ %s..%s", (a, b, c, d, result) => {
    expect(overlappingDays(a, b, c, d)).toEqual(result);
  });
});

describe("createAbsenceSchema", () => {
  const base = { type: "holiday", startDate: "2026-12-07", endDate: "2026-12-11" };
  it("accepts a plain request and strips unknown keys", () => {
    const parsed = createAbsenceSchema.parse({ ...base, companyId: "x", createdBy: "y", reviewedBy: "z" });
    expect(parsed).toEqual(base);
  });
  it.each([
    [{ ...base, endDate: "2026-12-06" }, "endDate"],
    [{ ...base, startDate: "2026-02-30" }, "startDate"],
    [{ ...base, type: "party" }, "type"],
    [{ ...base, startDate: "2026-12-07", endDate: "2026-12-07", halfDayStart: true, halfDayEnd: true }, "halfDayEnd"],
    [{ ...base, startDate: "2026-01-01", endDate: "2027-01-02" }, "endDate"],
    [{ ...base, reason: "x".repeat(1001) }, "reason"],
    [{ ...base, attachment: { storageKey: "k", fileName: "a.exe", mimeType: "application/x-msdownload" } }, "attachment.mimeType"],
    [{ ...base, attachment: { storageKey: "k", fileName: "a.pdf", mimeType: "application/pdf", sizeBytes: 10 * 1024 * 1024 + 1 } }, "attachment.sizeBytes"],
  ])("rejects %o on %s", (input, field) => {
    const result = createAbsenceSchema.safeParse(input);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.map((issue) => issue.path.join("."))).toContain(field);
  });
});
