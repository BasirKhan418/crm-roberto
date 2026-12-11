/** One path for a project: the trade's steps, and the status that follows them (lib/projects/step-status.ts). */
import { describe, expect, it } from "vitest";

import { alignStepAndStatus, projectStep, statusForStep, stepForStatus } from "@/lib/projects/step-status";
import type { WorkflowStepLike } from "@/lib/workflows/constants";

function steps(...keys: string[]): { steps: WorkflowStepLike[] } {
  return {
    steps: keys.map((key, index) => ({ key, label: { en: key, fr: key }, color: "gray", order: index, isInitial: index === 0, isFinal: index === keys.length - 1 })) as WorkflowStepLike[],
  };
}

const construction = steps("prospect", "signed", "preparation", "in_progress", "acceptance", "closed");
const design = steps("brief", "concept", "revisions", "approved", "delivered");

describe("statusForStep", () => {
  it.each([
    ["prospect", "draft"],
    ["signed", "planned"],
    ["preparation", "planned"],
    ["in_progress", "in_progress"],
    ["acceptance", "in_progress"],
    ["closed", "completed"],
    ["unknown", null],
    [null, null],
  ])("%s → %s", (step, status) => expect(statusForStep(construction, step)).toBe(status));
});

describe("stepForStatus", () => {
  it("picks the first step with that status, keeps the current one when it already fits, the last one to reopen", () => {
    expect(stepForStatus(construction, "planned")).toBe("signed");
    expect(stepForStatus(construction, "planned", { current: "preparation" })).toBe("preparation");
    expect(stepForStatus(construction, "in_progress", { current: "closed", pick: "last" })).toBe("acceptance");
    expect(stepForStatus(construction, "completed")).toBe("closed");
  });
  it("has no step for a side state, or for a status the trade does not use", () => {
    expect(stepForStatus(construction, "on_hold")).toBeNull();
    expect(stepForStatus(construction, "cancelled")).toBeNull();
    expect(stepForStatus(design, "planned")).toBeNull();
  });
});

describe("projectStep", () => {
  it("is the stored step, or the one that goes with the status of an older project", () => {
    expect(projectStep(construction, { workflowStep: "acceptance", status: "planned" })).toBe("acceptance");
    expect(projectStep(construction, { workflowStep: null, status: "in_progress" })).toBe("in_progress");
    expect(projectStep(construction, { workflowStep: "gone", status: "draft" })).toBe("prospect");
    expect(projectStep(construction, { workflowStep: null, status: "cancelled" })).toBe("prospect");
  });
});

describe("alignStepAndStatus (migration)", () => {
  it("moves whichever is behind, never backwards", () => {
    expect(alignStepAndStatus(construction, { workflowStep: "prospect", status: "planned" })).toEqual({ workflowStep: "signed", status: "planned" });
    expect(alignStepAndStatus(construction, { workflowStep: "in_progress", status: "draft" })).toEqual({ workflowStep: "in_progress", status: "in_progress" });
    expect(alignStepAndStatus(construction, { workflowStep: null, status: "in_progress" })).toEqual({ workflowStep: "in_progress", status: "in_progress" });
  });
  it("leaves alone what already agrees, side states, and a status the trade has no step for", () => {
    expect(alignStepAndStatus(construction, { workflowStep: "preparation", status: "planned" })).toBeNull();
    expect(alignStepAndStatus(construction, { workflowStep: "prospect", status: "on_hold" })).toBeNull();
    expect(alignStepAndStatus(construction, { workflowStep: "prospect", status: "cancelled" })).toBeNull();
    expect(alignStepAndStatus(design, { workflowStep: "brief", status: "planned" })).toBeNull();
  });
});
