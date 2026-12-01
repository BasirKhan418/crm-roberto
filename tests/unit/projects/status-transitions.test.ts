import { describe, expect, it } from "vitest";

import {
  allowedProjectStatuses,
  canDeleteProject,
  canTransitionProjectStatus,
  isProjectStatus,
  PROJECT_STATUSES,
  type ProjectStatusValue,
} from "@/lib/projects/status";

const ALLOWED: Record<ProjectStatusValue, ProjectStatusValue[]> = {
  draft: ["planned", "cancelled"],
  planned: ["in_progress", "on_hold", "cancelled"],
  in_progress: ["on_hold", "completed", "cancelled"],
  on_hold: ["in_progress", "cancelled"],
  completed: ["in_progress"],
  cancelled: [],
};

const matrix = PROJECT_STATUSES.flatMap((from) => PROJECT_STATUSES.map((to) => ({ from, to, expected: ALLOWED[from].includes(to) })));

describe("project status machine (M03 §5 B1)", () => {
  it.each(matrix)("administrator: $from → $to is $expected", ({ from, to, expected }) => {
    expect(canTransitionProjectStatus(from, to, "administrator").ok).toBe(expected);
  });

  it("only an administrator (or super admin) reopens a completed project", () => {
    expect(canTransitionProjectStatus("completed", "in_progress", "super_admin")).toEqual({ ok: true });
    for (const role of ["manager", "standard_user", "technician", null]) {
      expect(canTransitionProjectStatus("completed", "in_progress", role)).toEqual({ ok: false, code: "project.reopenAdminOnly" });
    }
  });

  it("invalid edges report project.invalidTransition whatever the role", () => {
    expect(canTransitionProjectStatus("draft", "completed", "manager")).toEqual({ ok: false, code: "project.invalidTransition" });
    expect(canTransitionProjectStatus("cancelled", "draft", "administrator")).toEqual({ ok: false, code: "project.invalidTransition" });
  });

  it("allowed next statuses depend on the role", () => {
    expect(allowedProjectStatuses("completed", "manager")).toEqual([]);
    expect(allowedProjectStatuses("completed", "administrator")).toEqual(["in_progress"]);
    expect(allowedProjectStatuses("planned", "technician")).toEqual(["in_progress", "on_hold", "cancelled"]);
  });

  it.each(PROJECT_STATUSES)("delete allowed only for draft/cancelled: %s", (status) => {
    expect(canDeleteProject(status)).toBe(status === "draft" || status === "cancelled");
  });

  it("recognises statuses", () => {
    expect(isProjectStatus("on_hold")).toBe(true);
    expect(isProjectStatus("archived")).toBe(false);
    expect(isProjectStatus(3)).toBe(false);
  });
});
