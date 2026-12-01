/**
 * M02/B7: pure workflow engine (validation rules, transition guard, next steps).
 */
import { describe, expect, it } from "vitest";

import type { WorkflowDefinitionLike } from "@/lib/workflows/constants";
import { allowedNextSteps, canTransition, effectiveStep, findStep, initialStep, roleMayUse, validateDefinition } from "@/lib/workflows/engine";
import { createWorkflowSchema, transitionRecordSchema, updateWorkflowSchema, workflowAutomationSchema } from "@/validators/workflow.schema";

const label = (text: string) => ({ en: text, fr: text });

function quoteWorkflow(): WorkflowDefinitionLike {
  return {
    entity: "quote",
    name: label("Quote approval"),
    steps: [
      { key: "to_approve", label: label("To approve"), order: 0, isInitial: true },
      { key: "approved", label: label("Approved"), order: 1 },
      { key: "sent", label: label("Sent"), order: 2, isFinal: true },
    ],
    transitions: [
      { from: "to_approve", to: "approved", allowedRoles: ["administrator", "manager"], requireComment: true },
      { from: "approved", to: "sent", allowedRoles: [] },
      { from: "approved", to: "to_approve" },
    ],
    automations: [{ trigger: { onEnterStep: "approved" }, action: { type: "notify_roles", roles: ["administrator"] } }],
  };
}

function codes(def: WorkflowDefinitionLike): string[] {
  const result = validateDefinition(def);
  return result.ok ? [] : result.issues.map((issue) => issue.code);
}

describe("validateDefinition", () => {
  it("accepts a valid workflow", () => {
    expect(validateDefinition(quoteWorkflow())).toEqual({ ok: true });
  });

  it("requires at least 2 steps", () => {
    const def = quoteWorkflow();
    def.steps = [{ key: "only", label: label("Only"), order: 0, isInitial: true, isFinal: true }];
    def.transitions = [];
    def.automations = [];
    expect(codes(def)).toEqual(["workflow.minSteps"]);
  });

  it("rejects more than 30 steps", () => {
    const def = quoteWorkflow();
    def.steps = Array.from({ length: 31 }, (_, index) => ({
      key: `step_${index}`,
      label: label(`Step ${index}`),
      order: index,
      isInitial: index === 0,
      isFinal: index === 30,
    }));
    def.transitions = [];
    def.automations = [];
    expect(codes(def)).toEqual(["workflow.maxSteps"]);
  });

  it("rejects duplicate and invalid step keys", () => {
    const def = quoteWorkflow();
    def.steps[1] = { ...def.steps[1], key: "to_approve" };
    def.transitions = [];
    def.automations = [];
    expect(codes(def)).toContain("workflow.duplicateStepKey");

    const invalid = quoteWorkflow();
    invalid.steps[2] = { ...invalid.steps[2], key: "Sent!" };
    invalid.transitions = [];
    invalid.automations = [];
    expect(codes(invalid)).toContain("workflow.invalidStepKey");
  });

  it.each([
    ["no initial step", [false, false, false]],
    ["two initial steps", [true, true, false]],
  ])("requires exactly one initial step (%s)", (_name, initials) => {
    const def = quoteWorkflow();
    def.steps = def.steps.map((step, index) => ({ ...step, isInitial: initials[index] }));
    expect(codes(def)).toContain("workflow.initialStepCount");
  });

  it("requires a final step", () => {
    const def = quoteWorkflow();
    def.steps = def.steps.map((step) => ({ ...step, isFinal: false }));
    expect(codes(def)).toEqual(["workflow.finalStepRequired"]);
  });

  it("rejects transitions to or from unknown steps", () => {
    const def = quoteWorkflow();
    def.transitions.push({ from: "approved", to: "archived" });
    expect(codes(def)).toEqual(["workflow.unknownStep"]);
  });

  it("rejects a transition leaving a final step", () => {
    const def = quoteWorkflow();
    def.transitions.push({ from: "sent", to: "approved" });
    expect(codes(def)).toEqual(["workflow.transitionFromFinal"]);
  });

  it("rejects a self transition", () => {
    const def = quoteWorkflow();
    def.transitions.push({ from: "approved", to: "approved" });
    expect(codes(def)).toEqual(["workflow.selfTransition"]);
  });

  it("rejects a duplicate from→to", () => {
    const def = quoteWorkflow();
    def.transitions.push({ from: "approved", to: "sent", requireComment: true });
    expect(codes(def)).toEqual(["workflow.duplicateTransition"]);
  });

  it("rejects automations on unknown steps", () => {
    const def = quoteWorkflow();
    def.automations = [{ trigger: { onEnterStep: "lost" }, action: { type: "notify_roles", roles: ["manager"] } }];
    expect(codes(def)).toEqual(["workflow.unknownStep"]);
  });

  it("allows 10 automations per step and rejects the 11th", () => {
    const def = quoteWorkflow();
    const automation = { trigger: { onEnterStep: "sent" }, action: { type: "notify_roles", roles: ["manager"] } };
    def.automations = Array.from({ length: 10 }, () => automation);
    expect(codes(def)).toEqual([]);
    def.automations.push(automation);
    expect(codes(def)).toEqual(["workflow.tooManyAutomations"]);
  });

  it("reports the issue path", () => {
    const def = quoteWorkflow();
    def.transitions.push({ from: "sent", to: "approved" });
    const result = validateDefinition(def);
    expect(result.ok ? [] : result.issues).toEqual([{ path: "transitions.3", code: "workflow.transitionFromFinal" }]);
  });
});

describe("steps helpers", () => {
  it("initialStep, findStep and effectiveStep", () => {
    const def = quoteWorkflow();
    expect(initialStep(def)?.key).toBe("to_approve");
    expect(initialStep({ steps: [] })).toBeNull();
    expect(findStep(def, "sent")?.key).toBe("sent");
    expect(findStep(def, null)).toBeNull();
    expect(findStep(def, "gone")).toBeNull();
    expect(effectiveStep(def, "approved")).toBe("approved");
    expect(effectiveStep(def, null)).toBe("to_approve");
    expect(effectiveStep(def, "from_old_workflow")).toBe("to_approve");
    expect(effectiveStep({ steps: [] }, null)).toBeNull();
  });
});

describe("canTransition", () => {
  const def = quoteWorkflow();
  const base = { def, from: "to_approve", to: "approved", hasEditPermission: true, comment: "Checked" };

  it.each([
    ["administrator", true],
    ["manager", true],
    ["super_admin", true],
    ["secretary", false],
    ["standard_user", false],
    ["technician", false],
    ["read_only", false],
    [null, false],
  ])("restricted transition for %s → allowed %s", (role, allowed) => {
    const result = canTransition({ ...base, role });
    expect(result.ok).toBe(allowed);
    if (!result.ok) expect(result.code).toBe("workflow.roleNotAllowed");
  });

  it("refuses without the module edit permission even for a listed role", () => {
    expect(canTransition({ ...base, role: "manager", hasEditPermission: false })).toEqual({ ok: false, code: "workflow.roleNotAllowed" });
  });

  it("an empty role list allows anyone with edit permission", () => {
    expect(canTransition({ def, from: "approved", to: "sent", role: "secretary", hasEditPermission: true }).ok).toBe(true);
    expect(canTransition({ def, from: "approved", to: "sent", role: "secretary", hasEditPermission: false })).toEqual({
      ok: false,
      code: "workflow.roleNotAllowed",
    });
  });

  it.each([null, "", "   ", undefined])("requires a comment (%j)", (comment) => {
    expect(canTransition({ ...base, role: "manager", comment })).toEqual({ ok: false, code: "workflow.commentRequired" });
  });

  it.each([
    ["to_approve", "sent"],
    ["sent", "approved"],
    ["approved", "approved"],
    ["approved", "unknown"],
    [null, "approved"],
  ])("refuses the edge %s → %s", (from, to) => {
    expect(canTransition({ def, from, to, role: "administrator", hasEditPermission: true, comment: "x" })).toEqual({
      ok: false,
      code: "workflow.invalidTransition",
    });
  });

  it("returns the transition when allowed", () => {
    const result = canTransition({ ...base, role: "manager" });
    expect(result.ok && result.transition.to).toBe("approved");
  });

  it("refuses a transition whose target step was removed", () => {
    const broken = { ...def, steps: def.steps.filter((step) => step.key !== "approved") };
    expect(canTransition({ ...base, def: broken, role: "administrator" })).toEqual({ ok: false, code: "workflow.invalidTransition" });
  });
});

describe("allowedNextSteps / roleMayUse", () => {
  const def = quoteWorkflow();

  it("lists only the steps the role may reach, in step order", () => {
    expect(allowedNextSteps({ def, from: "approved", role: "secretary", hasEditPermission: true }).map((item) => item.step.key)).toEqual([
      "to_approve",
      "sent",
    ]);
    expect(allowedNextSteps({ def, from: "to_approve", role: "secretary", hasEditPermission: true })).toEqual([]);
    expect(allowedNextSteps({ def, from: "to_approve", role: "manager", hasEditPermission: true })).toEqual([
      { step: def.steps[1], requireComment: true },
    ]);
    expect(allowedNextSteps({ def, from: "approved", role: "administrator", hasEditPermission: false })).toEqual([]);
  });

  it("ignores transitions to missing steps", () => {
    const broken = { ...def, transitions: [...def.transitions, { from: "approved", to: "ghost" }] };
    expect(allowedNextSteps({ def: broken, from: "approved", role: "administrator", hasEditPermission: true }).map((item) => item.step.key)).toEqual([
      "to_approve",
      "sent",
    ]);
  });

  it("roleMayUse treats undefined allowedRoles as anyone with edit", () => {
    expect(roleMayUse({ from: "a", to: "b" }, "technician", true)).toBe(true);
  });
});

describe("workflow validators", () => {
  const body = () => ({
    entity: "quote",
    name: label("Approval"),
    steps: [
      { key: "draft_step", label: label("Draft"), order: 0, isInitial: true },
      { key: "done", label: label("Done"), order: 1, isFinal: true },
    ],
    transitions: [{ from: "draft_step", to: "done", allowedRoles: ["manager"] }],
  });

  it("parses a minimal create body with defaults (inactive, gray, no automations)", () => {
    const parsed = createWorkflowSchema.parse(body());
    expect(parsed.isActive).toBe(false);
    expect(parsed.steps[0].color).toBe("gray");
    expect(parsed.automations).toEqual([]);
    expect(parsed.transitions[0].requireComment).toBe(false);
  });

  it("maps engine issues to Zod paths", () => {
    const invalid = { ...body(), transitions: [{ from: "done", to: "draft_step" }] };
    const result = createWorkflowSchema.safeParse(invalid);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([["transitions.0", "workflow.transitionFromFinal"]]);
  });

  it("rejects unknown roles, duplicate roles and missing labels", () => {
    expect(createWorkflowSchema.safeParse({ ...body(), transitions: [{ from: "draft_step", to: "done", allowedRoles: ["boss"] }] }).success).toBe(false);
    expect(
      createWorkflowSchema.safeParse({ ...body(), transitions: [{ from: "draft_step", to: "done", allowedRoles: ["manager", "manager"] }] }).success
    ).toBe(false);
    expect(createWorkflowSchema.safeParse({ ...body(), name: { en: "x", fr: " " } }).success).toBe(false);
  });

  it.each([
    [{ type: "notify_users" }, "action.userIds", "workflow.usersRequired"],
    [{ type: "notify_roles" }, "action.roles", "workflow.rolesRequired"],
    [{ type: "create_task", taskTitle: { en: "Call", fr: "" } }, "action.taskTitle", "workflow.taskTitleRequired"],
  ])("automation %j needs its targets", (action, path, message) => {
    const result = workflowAutomationSchema.safeParse({ trigger: { onEnterStep: "done" }, action });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([[path, message]]);
  });

  it("strips entity from an update body and requires one field", () => {
    expect(updateWorkflowSchema.parse({ entity: "client", name: label("X") })).toEqual({ name: label("X") });
    expect(updateWorkflowSchema.safeParse({}).success).toBe(false);
  });

  it("transition body: trims the comment, rejects operator injection in recordId", () => {
    expect(transitionRecordSchema.parse({ entity: "quote", recordId: "64b0000000000000000000ff", to: "approved", comment: "  ok " }).comment).toBe("ok");
    expect(transitionRecordSchema.parse({ entity: "quote", recordId: "64b0000000000000000000ff", to: "approved", comment: "  " }).comment).toBeNull();
    expect(transitionRecordSchema.safeParse({ entity: "quote", recordId: { $gt: "" }, to: "approved" }).success).toBe(false);
    expect(transitionRecordSchema.safeParse({ entity: "quote", recordId: "64b0000000000000000000ff", to: "approved", comment: "x".repeat(1001) }).success).toBe(
      false
    );
  });
});
