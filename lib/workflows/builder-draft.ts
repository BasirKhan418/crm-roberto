/**
 * M02/F6: pure draft model of the workflow builder (no React, no DB). The builder edits a draft whose
 * transitions and automations point to steps by a local uid, so renaming a new step's key never breaks
 * them; draftToPayload turns it into the API body validated by createWorkflowSchema / validateDefinition.
 */
import {
  WORKFLOW_STEP_KEY_PATTERN,
  type LocalizedName,
  type WorkflowActionType,
  type WorkflowStepColor,
} from "./constants";

export type DraftStep = {
  uid: string;
  key: string;
  /** Saved steps keep their key (records may be in them). */
  keyLocked: boolean;
  /** The user typed the key: stop deriving it from the English label. */
  keyTouched: boolean;
  label: LocalizedName;
  color: WorkflowStepColor;
  isInitial: boolean;
  isFinal: boolean;
};

export type DraftTransition = { fromUid: string; toUid: string; allowedRoles: string[]; requireComment: boolean };

export type DraftAutomation = {
  uid: string;
  stepUid: string;
  type: WorkflowActionType;
  userIds: string[];
  roles: string[];
  taskTitle: LocalizedName;
  taskAssigneeId: string | null;
  /** Kept as typed; parsed on save. */
  taskDueInDays: string;
  isActive: boolean;
};

export type WorkflowDraft = {
  name: LocalizedName;
  steps: DraftStep[];
  transitions: DraftTransition[];
  automations: DraftAutomation[];
};

/** Shape read from GET /api/workflows (only what the builder needs). */
export type WorkflowSource = {
  name: LocalizedName;
  steps: Array<{ key: string; label: LocalizedName; color?: string | null; order: number; isInitial?: boolean; isFinal?: boolean }>;
  transitions: Array<{ from: string; to: string; allowedRoles?: string[]; requireComment?: boolean }>;
  automations?: Array<{
    trigger: { onEnterStep: string };
    action: {
      type: string;
      userIds?: unknown[];
      roles?: string[];
      taskTitle?: { en?: string | null; fr?: string | null } | null;
      taskAssigneeId?: unknown;
      taskDueInDays?: number | null;
    };
    isActive?: boolean;
  }>;
};

export type WorkflowPayload = {
  name: LocalizedName;
  steps: Array<{ key: string; label: LocalizedName; color: WorkflowStepColor; order: number; isInitial: boolean; isFinal: boolean }>;
  transitions: Array<{ from: string; to: string; allowedRoles: string[]; requireComment: boolean }>;
  automations: Array<{
    trigger: { onEnterStep: string };
    action: {
      type: WorkflowActionType;
      userIds: string[];
      roles: string[];
      taskTitle?: LocalizedName;
      taskAssigneeId: string | null;
      taskDueInDays: number | null;
    };
    isActive: boolean;
  }>;
};

const COLORS: readonly WorkflowStepColor[] = ["gray", "blue", "amber", "green", "red", "purple"];

function asColor(value: string | null | undefined): WorkflowStepColor {
  return (COLORS as readonly string[]).includes(value ?? "") ? (value as WorkflowStepColor) : "gray";
}

/** "À vérifier !" → "a_verifier" (same rule as custom-field keys). May return "" when nothing usable is left. */
export function slugifyStepKey(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .replace(/_+$/, "")
    .slice(0, 40)
    .replace(/_+$/, "");
}

/** A valid key not in `taken`: the base when possible, else base_2, base_3… ("step" when the base is unusable). */
export function uniqueStepKey(base: string, taken: Set<string>): string {
  const root = WORKFLOW_STEP_KEY_PATTERN.test(base) ? base : "step";
  if (!taken.has(root)) return root;
  for (let index = 2; ; index += 1) {
    const suffix = `_${index}`;
    const candidate = `${root.slice(0, 40 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function newDraftStep(params: { uid: string; label: LocalizedName; taken: Set<string>; color?: WorkflowStepColor }): DraftStep {
  return {
    uid: params.uid,
    key: uniqueStepKey(slugifyStepKey(params.label.en), params.taken),
    keyLocked: false,
    keyTouched: false,
    label: params.label,
    color: params.color ?? "gray",
    isInitial: false,
    isFinal: false,
  };
}

/** A new workflow: first step (initial) → last step (final), one move between them. */
export function emptyDraft(params: { first: LocalizedName; last: LocalizedName; nextUid: () => string }): WorkflowDraft {
  const first = { ...newDraftStep({ uid: params.nextUid(), label: params.first, taken: new Set(), color: "blue" }), isInitial: true };
  const last = { ...newDraftStep({ uid: params.nextUid(), label: params.last, taken: new Set([first.key]), color: "green" }), isFinal: true };
  return {
    name: { en: "", fr: "" },
    steps: [first, last],
    transitions: [{ fromUid: first.uid, toUid: last.uid, allowedRoles: [], requireComment: false }],
    automations: [],
  };
}

export function draftFromWorkflow(source: WorkflowSource, nextUid: () => string): WorkflowDraft {
  const steps = [...source.steps]
    .sort((a, b) => a.order - b.order)
    .map<DraftStep>((step) => ({
      uid: nextUid(),
      key: step.key,
      keyLocked: true,
      keyTouched: true,
      label: { en: step.label?.en ?? "", fr: step.label?.fr ?? "" },
      color: asColor(step.color),
      isInitial: Boolean(step.isInitial),
      isFinal: Boolean(step.isFinal),
    }));
  const uidOf = new Map(steps.map((step) => [step.key, step.uid]));
  const transitions = source.transitions
    .filter((transition) => uidOf.has(transition.from) && uidOf.has(transition.to))
    .map<DraftTransition>((transition) => ({
      fromUid: uidOf.get(transition.from)!,
      toUid: uidOf.get(transition.to)!,
      allowedRoles: [...(transition.allowedRoles ?? [])],
      requireComment: Boolean(transition.requireComment),
    }));
  const automations = (source.automations ?? [])
    .filter((automation) => uidOf.has(automation.trigger?.onEnterStep))
    .map<DraftAutomation>((automation) => ({
      uid: nextUid(),
      stepUid: uidOf.get(automation.trigger.onEnterStep)!,
      type: (["notify_users", "notify_roles", "create_task"].includes(automation.action.type)
        ? automation.action.type
        : "notify_roles") as WorkflowActionType,
      userIds: (automation.action.userIds ?? []).map(String),
      roles: [...(automation.action.roles ?? [])],
      taskTitle: { en: automation.action.taskTitle?.en ?? "", fr: automation.action.taskTitle?.fr ?? "" },
      taskAssigneeId: automation.action.taskAssigneeId ? String(automation.action.taskAssigneeId) : null,
      taskDueInDays: automation.action.taskDueInDays === null || automation.action.taskDueInDays === undefined ? "" : String(automation.action.taskDueInDays),
      isActive: automation.isActive !== false,
    }));
  return { name: { en: source.name?.en ?? "", fr: source.name?.fr ?? "" }, steps, transitions, automations };
}

/** Sets the step's English/French label; a new step's key follows the English label until the user types one. */
export function renameStep(draft: WorkflowDraft, uid: string, label: Partial<LocalizedName>): WorkflowDraft {
  return {
    ...draft,
    steps: draft.steps.map((step) => {
      if (step.uid !== uid) return step;
      const next = { ...step, label: { ...step.label, ...label } };
      if (label.en !== undefined && !step.keyLocked && !step.keyTouched) {
        const taken = new Set(draft.steps.filter((other) => other.uid !== uid).map((other) => other.key));
        next.key = uniqueStepKey(slugifyStepKey(label.en), taken);
      }
      return next;
    }),
  };
}

export function setStepKey(draft: WorkflowDraft, uid: string, key: string): WorkflowDraft {
  return {
    ...draft,
    steps: draft.steps.map((step) => (step.uid === uid && !step.keyLocked ? { ...step, key, keyTouched: true } : step)),
  };
}

/** Exactly one initial step: marking one unmarks the others. */
export function setInitialStep(draft: WorkflowDraft, uid: string): WorkflowDraft {
  return { ...draft, steps: draft.steps.map((step) => ({ ...step, isInitial: step.uid === uid })) };
}

/** Removing a step also removes the moves and automatic actions that use it. */
export function removeStep(draft: WorkflowDraft, uid: string): WorkflowDraft {
  return {
    ...draft,
    steps: draft.steps.filter((step) => step.uid !== uid),
    transitions: draft.transitions.filter((transition) => transition.fromUid !== uid && transition.toUid !== uid),
    automations: draft.automations.filter((automation) => automation.stepUid !== uid),
  };
}

export function hasTransition(draft: WorkflowDraft, fromUid: string, toUid: string): boolean {
  return draft.transitions.some((transition) => transition.fromUid === fromUid && transition.toUid === toUid);
}

export function toggleTransition(draft: WorkflowDraft, fromUid: string, toUid: string): WorkflowDraft {
  if (fromUid === toUid) return draft;
  if (hasTransition(draft, fromUid, toUid)) {
    return { ...draft, transitions: draft.transitions.filter((transition) => !(transition.fromUid === fromUid && transition.toUid === toUid)) };
  }
  return { ...draft, transitions: [...draft.transitions, { fromUid, toUid, allowedRoles: [], requireComment: false }] };
}

/** Moves in step order (row, then column), for the rules list. */
export function orderedTransitions(draft: WorkflowDraft): DraftTransition[] {
  const position = new Map(draft.steps.map((step, index) => [step.uid, index]));
  return [...draft.transitions].sort(
    (a, b) => (position.get(a.fromUid) ?? 0) - (position.get(b.fromUid) ?? 0) || (position.get(a.toUid) ?? 0) - (position.get(b.toUid) ?? 0)
  );
}

function parseDays(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/** API body (POST /api/workflows without `entity`, or PATCH /api/workflows/[id]). Step order = list position. */
export function draftToPayload(draft: WorkflowDraft): WorkflowPayload {
  const keyOf = new Map(draft.steps.map((step) => [step.uid, step.key.trim()]));
  return {
    name: { en: draft.name.en.trim(), fr: draft.name.fr.trim() },
    steps: draft.steps.map((step, index) => ({
      key: step.key.trim(),
      label: { en: step.label.en.trim(), fr: step.label.fr.trim() },
      color: step.color,
      order: index,
      isInitial: step.isInitial,
      isFinal: step.isFinal,
    })),
    transitions: orderedTransitions(draft)
      .filter((transition) => keyOf.has(transition.fromUid) && keyOf.has(transition.toUid))
      .map((transition) => ({
        from: keyOf.get(transition.fromUid)!,
        to: keyOf.get(transition.toUid)!,
        allowedRoles: [...transition.allowedRoles],
        requireComment: transition.requireComment,
      })),
    automations: draft.automations
      .filter((automation) => keyOf.has(automation.stepUid))
      .map((automation) => ({
        trigger: { onEnterStep: keyOf.get(automation.stepUid)! },
        action: {
          type: automation.type,
          userIds: automation.type === "notify_users" ? [...automation.userIds] : [],
          roles: automation.type === "notify_roles" ? [...automation.roles] : [],
          ...(automation.type === "create_task"
            ? { taskTitle: { en: automation.taskTitle.en.trim(), fr: automation.taskTitle.fr.trim() } }
            : {}),
          taskAssigneeId: automation.type === "create_task" ? automation.taskAssigneeId : null,
          taskDueInDays: automation.type === "create_task" ? parseDays(automation.taskDueInDays) : null,
        },
        isActive: automation.isActive,
      })),
  };
}
