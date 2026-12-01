/** M02/T1: engine behaviour on sparse definitions (lean documents may omit empty arrays). */
import { describe, expect, it } from "vitest";

import { allowedNextSteps, canTransition, findStep, initialStep, validateDefinition } from "@/lib/workflows/engine";

const sparse = { steps: undefined, transitions: undefined, automations: undefined } as never;

describe("engine on a definition without arrays", () => {
  it("validateDefinition reports the missing steps only", () => {
    expect(validateDefinition(sparse)).toEqual({ ok: false, issues: [{ path: "steps", code: "workflow.minSteps" }] });
  });

  it("has no initial step and finds nothing", () => {
    expect(initialStep(sparse)).toBeNull();
    expect(findStep(sparse, "x_y")).toBeNull();
    expect(findStep(sparse, null)).toBeNull();
  });

  it("allows no move", () => {
    expect(canTransition({ def: sparse, from: "a_a", to: "b_b", role: "administrator", hasEditPermission: true })).toEqual({
      ok: false,
      code: "workflow.invalidTransition",
    });
    expect(allowedNextSteps({ def: sparse, from: "a_a", role: "administrator", hasEditPermission: true })).toEqual([]);
  });

  it("a transition to a step that no longer exists is offered to nobody", () => {
    const def = {
      steps: [{ key: "a_a", label: { en: "A", fr: "A" }, order: 0, isInitial: true }],
      transitions: [{ from: "a_a", to: "gone" }],
    };
    expect(allowedNextSteps({ def, from: "a_a", role: null, hasEditPermission: true })).toEqual([]);
    expect(canTransition({ def, from: "a_a", to: "gone", role: undefined, hasEditPermission: true }).ok).toBe(false);
  });
});
