/** M02/F6+T1: the workflow builder's pure draft model (lib/workflows/builder-draft.ts). */
import { describe, expect, it } from "vitest";

import {
  draftFromWorkflow,
  draftToPayload,
  emptyDraft,
  hasTransition,
  newDraftStep,
  orderedTransitions,
  removeStep,
  renameStep,
  setInitialStep,
  setStepKey,
  slugifyStepKey,
  toggleTransition,
  uniqueStepKey,
  type WorkflowSource,
} from "@/lib/workflows/builder-draft";
import { validateDefinition } from "@/lib/workflows/engine";
import { createWorkflowSchema } from "@/validators/workflow.schema";

function uids() {
  let n = 0;
  return () => `u${++n}`;
}

const seeded: WorkflowSource = {
  name: { en: "Quote approval", fr: "Validation des devis" },
  steps: [
    { key: "sent", label: { en: "Sent", fr: "Envoyé" }, color: "green", order: 2, isFinal: true },
    { key: "to_approve", label: { en: "To approve", fr: "À approuver" }, color: "amber", order: 0, isInitial: true },
    { key: "approved", label: { en: "Approved", fr: "Approuvé" }, color: "blue", order: 1 },
  ],
  transitions: [
    { from: "to_approve", to: "approved", allowedRoles: ["administrator", "manager"], requireComment: true },
    { from: "approved", to: "sent" },
    { from: "ghost", to: "sent" },
  ],
  automations: [
    { trigger: { onEnterStep: "approved" }, action: { type: "notify_users", userIds: ["64b000000000000000000001"] } },
    { trigger: { onEnterStep: "sent" }, action: { type: "create_task", taskTitle: { en: "Follow up", fr: "Relancer" }, taskAssigneeId: "64b000000000000000000002", taskDueInDays: 3 }, isActive: false },
    { trigger: { onEnterStep: "gone" }, action: { type: "notify_roles", roles: ["manager"] } },
    { trigger: { onEnterStep: "sent" }, action: { type: "teleport" } },
  ],
};

describe("slugifyStepKey / uniqueStepKey", () => {
  it.each([
    ["To approve", "to_approve"],
    ["À vérifier !", "a_verifier"],
    ["  2nd check", "nd_check"],
    ["Étape — 1", "etape_1"],
    ["!!!", ""],
    ["x".repeat(50), "x".repeat(40)],
  ])("%s → %s", (label, key) => {
    expect(slugifyStepKey(label)).toBe(key);
  });

  it("keeps a free valid key, suffixes a taken one and replaces an invalid one", () => {
    expect(uniqueStepKey("done", new Set())).toBe("done");
    expect(uniqueStepKey("done", new Set(["done"]))).toBe("done_2");
    expect(uniqueStepKey("done", new Set(["done", "done_2"]))).toBe("done_3");
    expect(uniqueStepKey("", new Set())).toBe("step");
    expect(uniqueStepKey("a", new Set(["step"]))).toBe("step_2");
    expect(uniqueStepKey("y".repeat(40), new Set(["y".repeat(40)]))).toBe(`${"y".repeat(38)}_2`);
  });
});

describe("emptyDraft", () => {
  it("is a valid two-step workflow once named", () => {
    const draft = emptyDraft({ first: { en: "To check", fr: "À vérifier" }, last: { en: "Validated", fr: "Validé" }, nextUid: uids() });
    const payload = draftToPayload({ ...draft, name: { en: " Check ", fr: "Contrôle" } });
    expect(payload.name).toEqual({ en: "Check", fr: "Contrôle" });
    expect(payload.steps.map((step) => [step.key, step.order, step.isInitial, step.isFinal])).toEqual([
      ["to_check", 0, true, false],
      ["validated", 1, false, true],
    ]);
    expect(payload.transitions).toEqual([{ from: "to_check", to: "validated", allowedRoles: [], requireComment: false }]);
    expect(createWorkflowSchema.safeParse({ entity: "client", ...payload }).success).toBe(true);
  });
});

describe("draftFromWorkflow → draftToPayload", () => {
  it("round-trips a saved workflow in step order, dropping references to unknown steps or actions", () => {
    const draft = draftFromWorkflow(seeded, uids());
    expect(draft.steps.map((step) => step.key)).toEqual(["to_approve", "approved", "sent"]);
    expect(draft.steps.every((step) => step.keyLocked)).toBe(true);
    const payload = draftToPayload(draft);
    expect(payload.transitions).toEqual([
      { from: "to_approve", to: "approved", allowedRoles: ["administrator", "manager"], requireComment: true },
      { from: "approved", to: "sent", allowedRoles: [], requireComment: false },
    ]);
    expect(payload.automations).toEqual([
      {
        trigger: { onEnterStep: "approved" },
        action: { type: "notify_users", userIds: ["64b000000000000000000001"], roles: [], taskAssigneeId: null, taskDueInDays: null },
        isActive: true,
      },
      {
        trigger: { onEnterStep: "sent" },
        action: {
          type: "create_task",
          userIds: [],
          roles: [],
          taskTitle: { en: "Follow up", fr: "Relancer" },
          taskAssigneeId: "64b000000000000000000002",
          taskDueInDays: 3,
        },
        isActive: false,
      },
      {
        trigger: { onEnterStep: "sent" },
        action: { type: "notify_roles", userIds: [], roles: [], taskAssigneeId: null, taskDueInDays: null },
        isActive: true,
      },
    ]);
    expect(validateDefinition(payload).ok).toBe(true);
  });

  it("tolerates a sparse source (no automations, missing labels and colours)", () => {
    const draft = draftFromWorkflow(
      {
        name: undefined as never,
        steps: [{ key: "a_a", label: undefined as never, color: "neon", order: 0, isInitial: true }],
        transitions: [],
      },
      uids()
    );
    expect(draft.name).toEqual({ en: "", fr: "" });
    expect(draft.steps[0]).toMatchObject({ key: "a_a", label: { en: "", fr: "" }, color: "gray" });
    expect(draft.automations).toEqual([]);
  });
});

describe("editing", () => {
  const base = () => emptyDraft({ first: { en: "To check", fr: "À vérifier" }, last: { en: "Validated", fr: "Validé" }, nextUid: uids() });

  it("a new step's key follows its English label until the key is typed", () => {
    let draft = base();
    const step = newDraftStep({ uid: "n1", label: { en: "New step", fr: "Nouvelle étape" }, taken: new Set(draft.steps.map((s) => s.key)) });
    draft = { ...draft, steps: [...draft.steps, step] };
    expect(step.key).toBe("new_step");
    draft = renameStep(draft, "n1", { en: "Validated" });
    expect(draft.steps[2].key).toBe("validated_2");
    draft = renameStep(draft, "n1", { fr: "Fait" });
    expect(draft.steps[2]).toMatchObject({ key: "validated_2", label: { en: "Validated", fr: "Fait" } });
    draft = setStepKey(draft, "n1", "done");
    draft = renameStep(draft, "n1", { en: "Finished" });
    expect(draft.steps[2].key).toBe("done");
  });

  it("a saved step keeps its key", () => {
    let draft = draftFromWorkflow(seeded, uids());
    const uid = draft.steps[0].uid;
    draft = renameStep(draft, uid, { en: "Waiting" });
    draft = setStepKey(draft, uid, "waiting");
    expect(draft.steps[0]).toMatchObject({ key: "to_approve", label: { en: "Waiting" } });
  });

  it("exactly one initial step", () => {
    const draft = setInitialStep(base(), base().steps[1].uid);
    expect(draft.steps.map((step) => step.isInitial)).toEqual([false, true]);
  });

  it("toggles moves, never onto the same step, and orders them by step position", () => {
    let draft = base();
    const [a, b] = draft.steps.map((step) => step.uid);
    expect(toggleTransition(draft, a, a)).toBe(draft);
    draft = toggleTransition(draft, a, b);
    expect(hasTransition(draft, a, b)).toBe(false);
    draft = toggleTransition(draft, b, a);
    draft = toggleTransition(draft, a, b);
    expect(orderedTransitions(draft).map((t) => `${t.fromUid}>${t.toUid}`)).toEqual([`${a}>${b}`, `${b}>${a}`]);
  });

  it("moves that point to a step missing from the draft sort first and are not sent", () => {
    const draft = base();
    const [a, b] = draft.steps.map((step) => step.uid);
    const dangling = { ...draft, transitions: [...draft.transitions, { fromUid: "x", toUid: "y", allowedRoles: [], requireComment: false }, { fromUid: b, toUid: "z", allowedRoles: [], requireComment: false }] };
    expect(orderedTransitions(dangling).map((t) => `${t.fromUid}>${t.toUid}`)).toEqual(["x>y", `${a}>${b}`, `${b}>z`]);
    expect(draftToPayload(dangling).transitions).toHaveLength(1);
  });

  it("removing a step removes its moves and automatic actions", () => {
    let draft = draftFromWorkflow(seeded, uids());
    const approved = draft.steps[1].uid;
    draft = removeStep(draft, approved);
    expect(draft.steps.map((step) => step.key)).toEqual(["to_approve", "sent"]);
    expect(draft.transitions).toEqual([]);
    expect(draft.automations.map((automation) => automation.type)).toEqual(["create_task", "notify_roles"]);
  });

  it("a typed due-in-days that is not a number is sent as NaN so the schema refuses it", () => {
    const draft = draftFromWorkflow(seeded, uids());
    draft.automations[1].taskDueInDays = "soon";
    const payload = draftToPayload(draft);
    expect(Number.isNaN(payload.automations[1].action.taskDueInDays)).toBe(true);
    const parsed = createWorkflowSchema.safeParse({ entity: "quote", ...payload });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].path.join(".")).toBe("automations.1.action.taskDueInDays");
    draft.automations[1].taskDueInDays = " ";
    expect(draftToPayload(draft).automations[1].action.taskDueInDays).toBeNull();
  });
});
