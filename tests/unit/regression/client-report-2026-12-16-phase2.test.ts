/**
 * Client functional test report of 16 Dec 2026, phase 2 (pure rules): B8 free project moves and automatic steps,
 * B5 schedule matching, I4 read-only statuses, I7 numbering of unnumbered quote lines.
 */
import { describe, expect, it } from "vitest";

import { autoStepFor, shouldAdvance } from "@/db/repository/project-auto-step";
import { matchingOpenEntry } from "@/db/repository/project-billing";
import { isReadOnlyProjectStatus } from "@/lib/projects/status";
import { autoNumbersOf } from "@/lib/work-items/from-quote";
import { allowedNextSteps, canTransition, withFreeMoves } from "@/lib/workflows/engine";

const KEYS = ["prospect", "signed", "preparation", "in_progress", "acceptance", "closed"];
const DEF = {
  steps: KEYS.map((key, order) => ({ key, label: { en: key, fr: key }, color: "gray", order, isInitial: order === 0, isFinal: order === KEYS.length - 1 })),
  transitions: KEYS.slice(1).map((to, index) => ({ from: KEYS[index], to, allowedRoles: [] as string[], requireComment: false })),
};

describe("B8: free moves for projects", () => {
  it("offers every other step, not only the next one", () => {
    const strict = allowedNextSteps({ def: DEF, from: "signed", role: "manager", hasEditPermission: true }).map((o) => o.step.key);
    expect(strict).toEqual(["preparation"]);
    const free = allowedNextSteps({ def: withFreeMoves(DEF), from: "signed", role: "manager", hasEditPermission: true }).map((o) => o.step.key);
    expect(free).toEqual(["prospect", "preparation", "in_progress", "acceptance", "closed"]);
  });

  it("keeps a defined transition's own rules", () => {
    const def = { ...DEF, transitions: DEF.transitions.map((t) => (t.to === "closed" ? { ...t, requireComment: true } : t)) };
    expect(canTransition({ def: withFreeMoves(def), from: "acceptance", to: "closed", role: "manager", hasEditPermission: true })).toMatchObject({ ok: false, code: "workflow.commentRequired" });
    expect(canTransition({ def: withFreeMoves(def), from: "signed", to: "closed", role: "manager", hasEditPermission: true }).ok).toBe(true);
    expect(canTransition({ def: withFreeMoves(def), from: "signed", to: "closed", role: "manager", hasEditPermission: false }).ok).toBe(false);
  });

  it("automatic steps only move forward, only while the project runs", () => {
    expect(autoStepFor(DEF, "in_progress")).toBe("in_progress");
    expect(autoStepFor(DEF, "acceptance")).toBe("acceptance");
    expect(shouldAdvance(DEF, "signed", "planned", "in_progress")).toBe(true);
    expect(shouldAdvance(DEF, "acceptance", "in_progress", "in_progress")).toBe(false);
    expect(shouldAdvance(DEF, "signed", "on_hold", "in_progress")).toBe(false);
    expect(shouldAdvance(DEF, "closed", "completed", "acceptance")).toBe(false);
  });
});

describe("B5: an invoice marks its schedule step", () => {
  const entries = [
    { _id: "a", type: "advance", mode: "percent", value: 30, plannedDate: new Date("2026-12-01"), status: "issued" },
    { _id: "b", type: "advance", mode: "percent", value: 40, plannedDate: new Date("2027-01-15"), status: "planned" },
    { _id: "c", type: "advance", mode: "percent", value: 30, plannedDate: new Date("2027-03-01"), status: "planned" },
  ] as never[];
  it("matches the earliest open advance step with the same percentage", () => {
    expect((matchingOpenEntry(entries, { kind: "advance", mode: "percent", value: 30 }) as { _id: string } | null)?._id).toBe("c");
    expect((matchingOpenEntry(entries, { kind: "advance", mode: "percent", value: 40 }) as { _id: string } | null)?._id).toBe("b");
    expect(matchingOpenEntry(entries, { kind: "advance", mode: "percent", value: 25 })).toBeNull();
    expect(matchingOpenEntry(entries, { kind: "progress" })).toBeNull();
  });
});

describe("I4: closed projects are read-only", () => {
  it("cancelled and completed", () => {
    expect(isReadOnlyProjectStatus("cancelled")).toBe(true);
    expect(isReadOnlyProjectStatus("completed")).toBe(true);
    expect(isReadOnlyProjectStatus("in_progress")).toBe(false);
  });
});

describe("I7: unnumbered quote lines get numbers", () => {
  const line = (kind: string, level = 0) => ({ kind, level, number: null }) as never;
  it("numbers sections and items, never notes or subtotals", () => {
    expect(autoNumbersOf([line("item"), line("section"), line("item", 1), line("item", 1), line("note", 1), line("section"), line("item", 1)])).toEqual(["1", "2", "2.1", "2.2", null, "3", "3.1"]);
  });
  it("keeps numbers typed on the quote", () => {
    const typed = [{ kind: "item", level: 0, number: "A" }, { kind: "item", level: 0, number: null }] as never[];
    expect(autoNumbersOf(typed)).toEqual(["A", null]);
  });
});
