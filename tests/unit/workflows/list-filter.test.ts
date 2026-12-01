/** M02/F6+T1: workflowStep list filter (pure part). */
import { describe, expect, it } from "vitest";

import { isWorkflowEntity, workflowStepCondition } from "@/lib/workflows/list-filter";

const def = {
  steps: [
    { key: "to_approve", label: { en: "To approve", fr: "À approuver" }, order: 0, isInitial: true },
    { key: "approved", label: { en: "Approved", fr: "Approuvé" }, order: 1 },
    { key: "sent", label: { en: "Sent", fr: "Envoyé" }, order: 2, isFinal: true },
  ],
};

describe("workflowStepCondition", () => {
  it("matches a non-initial step exactly", () => {
    expect(workflowStepCondition(def, "approved")).toEqual({ workflowStep: "approved" });
  });

  it("matches the initial step with every key except the other steps (no step / unknown step count as initial)", () => {
    expect(workflowStepCondition(def, "to_approve")).toEqual({ workflowStep: { $nin: ["approved", "sent"] } });
  });

  it.each([
    ["unknown step", "archived"],
    ["operator injection", "$gt"],
    ["regex characters", "a.*"],
    ["uppercase", "Approved"],
    ["empty", ""],
  ])("rejects %s", (_label, key) => {
    expect(workflowStepCondition(def, key)).toBeNull();
  });

  it("returns a plain value, never an operator built from the query", () => {
    const condition = workflowStepCondition(def, "sent") as { workflowStep: unknown };
    expect(typeof condition.workflowStep).toBe("string");
  });

  it("handles a definition without steps", () => {
    expect(workflowStepCondition({ steps: undefined as never }, "sent")).toBeNull();
  });

  it("with no initial step every known step matches exactly", () => {
    expect(workflowStepCondition({ steps: [{ key: "a_b", label: { en: "A", fr: "A" }, order: 0 }] }, "a_b")).toEqual({ workflowStep: "a_b" });
  });
});

describe("isWorkflowEntity", () => {
  it.each(["client", "supplier", "quote", "invoice", "project", "task"])("%s → true", (entity) => {
    expect(isWorkflowEntity(entity)).toBe(true);
  });
  it.each(["catalogue", "user", ""])("%s → false", (entity) => {
    expect(isWorkflowEntity(entity)).toBe(false);
  });
});
