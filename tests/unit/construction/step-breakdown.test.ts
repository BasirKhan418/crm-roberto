/** Test report v3 C3: the Pilotage chart counts chantiers per journey step, on hold / cancelled apart. */
import { describe, expect, it } from "vitest";

import { stepBreakdown } from "@/lib/construction/step-breakdown";

const KEYS = ["prospect", "signed", "preparation", "in_progress", "acceptance", "closed"];
const steps = KEYS.map((key, order) => ({ key, label: { en: key, fr: `fr-${key}` }, color: "blue", order, isInitial: order === 0, isFinal: order === KEYS.length - 1 }));

describe("stepBreakdown", () => {
  it("is null without a journey", () => {
    expect(stepBreakdown([{ status: "planned" }], null)).toBeNull();
    expect(stepBreakdown([{ status: "planned" }], { steps: [] })).toBeNull();
  });

  it("counts per step in journey order, on hold and cancelled apart, empty steps left out", () => {
    const rows = stepBreakdown(
      [
        { status: "in_progress", workflowStep: "in_progress" },
        { status: "planned", workflowStep: "signed" },
        { status: "planned", workflowStep: "preparation" },
        { status: "draft", workflowStep: null },
        { status: "on_hold", workflowStep: "in_progress" },
        { status: "cancelled", workflowStep: "signed" },
        { status: "planned", workflowStep: "signed" },
      ],
      { steps: [...steps].reverse() }
    );
    expect(rows?.map((row) => [row.key, row.kind, row.count])).toEqual([
      ["prospect", "step", 1],
      ["signed", "step", 2],
      ["preparation", "step", 1],
      ["in_progress", "step", 1],
      ["on_hold", "on_hold", 1],
      ["cancelled", "cancelled", 1],
    ]);
    expect(rows?.[1]).toMatchObject({ label: { en: "signed", fr: "fr-signed" }, color: "blue" });
  });
});
