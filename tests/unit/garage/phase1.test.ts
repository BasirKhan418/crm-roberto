/**
 * Garages & automotive repair, first lot (requirements of 16 December 2026): the garage menu (§1), the repair-order
 * steps and their statuses (§7), the migration of existing garages, the maintenance "whichever comes first" estimate
 * (§13) and the workshop photo categories (§10). Pure helpers only.
 */
import { describe, expect, it } from "vitest";

import { GARAGE_MEDIA_CATEGORIES, GENERAL_MEDIA_CATEGORIES, mediaCategoriesFor, PROJECT_MEDIA_CATEGORIES } from "@/lib/media/constants";
import { defaultUploaderDetails, problemCategoriesFor, uploaderDetailsSchema } from "@/lib/media/ui-upload";
import { GARAGE_NAV_GROUPS, NAV_GROUPS, navGroupsFor, parseNavGroupState } from "@/lib/navigation/sidebar-groups";
import { statusForStep, stepForStatus } from "@/lib/projects/step-status";
import { effectiveReminderDate, estimateDateForMileage, normalizeVin, VEHICLE_REMINDER_KIND_ORDER, VEHICLE_REMINDER_KINDS } from "@/lib/vehicles/format";
import { validateDefinition } from "@/lib/workflows/engine";
import type { WorkflowStepLike } from "@/lib/workflows/constants";
import { LEGACY_GARAGE_STEP_KEYS, planGarageSteps, type WorkflowShape } from "@/scripts/migrations/20261217-garage-repair-order-steps";
import { GARAGE_REPAIR_ORDER_EXTRA_TRANSITIONS, GARAGE_REPAIR_ORDER_STEPS } from "@/scripts/seed-industry-templates";

const DAY = 24 * 60 * 60 * 1000;

describe("garage menu (§1)", () => {
  it("has the automotive groups, every entry once", () => {
    expect(GARAGE_NAV_GROUPS.map((group) => group.key)).toEqual(["workspace", "contacts", "workshop", "claims", "sales", "purchasing", "maintenance", "internal", "configuration"]);
    const entries = GARAGE_NAV_GROUPS.flatMap((group) => [...group.entries] as string[]);
    expect(new Set(entries).size).toBe(entries.length);
    expect(entries).not.toContain("construction");
    expect(entries).not.toContain("tenders");
  });

  it("picks the menu by trade and keeps the stored choices of both menus", () => {
    expect(navGroupsFor({ garage: true })).toBe(GARAGE_NAV_GROUPS);
    expect(navGroupsFor({ garage: false })).toBe(NAV_GROUPS);
    expect(parseNavGroupState('{"workshop":true,"maintenance":false,"projects":true}')).toEqual({ workshop: true, maintenance: false, projects: true });
  });
});

const workflow = (steps: Array<[string, string, string, string]>, extra: Array<[string, string]> = []): WorkflowShape => ({
  steps: steps.map(([key, en, fr, color], order) => ({ key, label: { en, fr }, color, order, isInitial: order === 0, isFinal: order === steps.length - 1 })) as WorkflowStepLike[],
  transitions: [...steps.slice(1).map(([to], index) => ({ from: steps[index][0], to })), ...extra.map(([from, to]) => ({ from, to }))],
  automations: [],
});

describe("repair-order steps (§7)", () => {
  const current = workflow(GARAGE_REPAIR_ORDER_STEPS, GARAGE_REPAIR_ORDER_EXTRA_TRANSITIONS);

  it("is a valid workflow with the statuses of the requirements", () => {
    expect(validateDefinition({ entity: "project", name: { en: "Repair order", fr: "Ordre de réparation" }, ...current }).ok).toBe(true);
    expect(current.steps.map((step) => step.key)).toEqual([
      "scheduled",
      "received",
      "diagnosis",
      "quote_sent",
      "awaiting_insurance",
      "waiting_parts",
      "repairing",
      "quality_control",
      "ready",
      "delivered",
      "closed",
    ]);
  });

  it("maps the steps to the project status: delivered and closed are completed, the workshop steps in progress", () => {
    expect(statusForStep(current, "scheduled")).toBe("draft");
    expect(statusForStep(current, "waiting_parts")).toBe("in_progress");
    expect(statusForStep(current, "ready")).toBe("in_progress");
    expect(statusForStep(current, "delivered")).toBe("completed");
    expect(statusForStep(current, "closed")).toBe("completed");
    expect(stepForStatus(current, "completed")).toBe("delivered");
  });
});

describe("migration of existing garages", () => {
  const legacy = workflow(
    [
      ["received", "Vehicle received", "Véhicule reçu", "gray"],
      ["diagnosis", "Diagnosis", "Diagnostic", "purple"],
      ["quote_sent", "Quote sent", "Devis envoyé", "blue"],
      ["waiting_parts", "Waiting for parts", "En attente de pièces", "amber"],
      ["repairing", "Repairing", "En réparation", "blue"],
      ["ready", "Ready for pickup", "Prêt à être récupéré", "green"],
      ["delivered", "Delivered", "Restitué", "green"],
    ],
    [["diagnosis", "repairing"], ["quote_sent", "repairing"], ["received", "repairing"]]
  );

  it("adds the missing steps, keeps the existing labels and transitions, relabels « Devis envoyé »", () => {
    expect(legacy.steps.map((step) => step.key).sort()).toEqual([...LEGACY_GARAGE_STEP_KEYS].sort());
    const plan = planGarageSteps(legacy);
    expect(plan.action).toBe("update");
    if (plan.action !== "update") return;
    expect(plan.after.steps.map((step) => step.key)).toEqual(GARAGE_REPAIR_ORDER_STEPS.map(([key]) => key));
    expect(plan.after.steps.find((step) => step.key === "repairing")?.label).toEqual({ en: "Repairing", fr: "En réparation" });
    expect(plan.after.steps.find((step) => step.key === "quote_sent")?.label.fr).toBe("En attente d'accord client");
    expect(plan.after.steps.filter((step) => step.isFinal).map((step) => step.key)).toEqual(["closed"]);
    expect(plan.after.steps.filter((step) => step.isInitial).map((step) => step.key)).toEqual(["scheduled"]);
    expect(plan.after.transitions).toEqual(expect.arrayContaining([{ from: "received", to: "repairing" }, { from: "delivered", to: "closed" }, { from: "scheduled", to: "received" }]));
    expect(plan.after.automations.map((automation) => automation.trigger.onEnterStep).sort()).toEqual(["quality_control", "quote_sent", "ready", "waiting_parts"]);
  });

  it("is idempotent and leaves customised workflows alone", () => {
    const plan = planGarageSteps(legacy);
    if (plan.action !== "update") throw new Error("expected an update");
    expect(planGarageSteps(plan.after)).toEqual({ action: "skip", reason: "upToDate" });
    const customised = { ...legacy, steps: [...legacy.steps, { key: "washing", label: { en: "Washing", fr: "Lavage" }, order: 7 }] };
    expect(planGarageSteps(customised)).toEqual({ action: "skip", reason: "customized" });
  });
});

describe("VIN and maintenance estimates (§3, §13)", () => {
  it("normalises VINs", () => {
    expect(normalizeVin(" vf1 rja00a12345678 ")).toBe("VF1RJA00A12345678");
    expect(normalizeVin("  ")).toBeNull();
    expect(normalizeVin(null)).toBeNull();
  });

  it("estimates when a mileage is reached from at least two readings 30 days apart, never from one", () => {
    const now = new Date("2026-12-16T00:00:00Z");
    const history = [
      { km: 40000, at: new Date(now.getTime() - 200 * DAY) },
      { km: 42000, at: new Date(now.getTime() - 100 * DAY) },
      { km: 44000, at: now },
    ];
    // 20 km a day: 46 000 km in 100 days.
    expect(estimateDateForMileage(history, 46000, now)?.toISOString()).toBe(new Date(now.getTime() + 100 * DAY).toISOString());
    expect(estimateDateForMileage(history, 43000, now)?.toISOString()).toBe(now.toISOString());
    expect(estimateDateForMileage([history[2]], 46000, now)).toBeNull();
    expect(estimateDateForMileage([{ km: 40000, at: new Date(now.getTime() - 10 * DAY) }, history[2]], 46000, now)).toBeNull();
    expect(estimateDateForMileage(history, null, now)).toBeNull();
  });

  it("takes whichever comes first: the due date or the estimated mileage date", () => {
    const now = new Date("2026-12-16T00:00:00Z");
    const history = [
      { km: 40000, at: new Date(now.getTime() - 200 * DAY) },
      { km: 44000, at: now },
    ];
    const far = new Date(now.getTime() + 365 * DAY);
    expect(effectiveReminderDate({ dueDate: far, dueMileageKm: 46000 }, history, now).toISOString()).toBe(new Date(now.getTime() + 100 * DAY).toISOString());
    const near = new Date(now.getTime() + 30 * DAY);
    expect(effectiveReminderDate({ dueDate: near, dueMileageKm: 46000 }, history, now).toISOString()).toBe(near.toISOString());
  });

  it("orders every reminder type in the forms, appending new types only", () => {
    expect([...VEHICLE_REMINDER_KINDS].slice(0, 4)).toEqual(["service", "inspection", "tyres", "other"]);
    expect([...VEHICLE_REMINDER_KIND_ORDER].sort()).toEqual([...VEHICLE_REMINDER_KINDS].sort());
  });
});

describe("workshop photo categories (§10)", () => {
  it("offers the workshop stages to garages and keeps the general list elsewhere; stored values stay valid", () => {
    expect(mediaCategoriesFor({ garage: true })).toBe(GARAGE_MEDIA_CATEGORIES);
    expect(mediaCategoriesFor({ garage: false })).toBe(GENERAL_MEDIA_CATEGORIES);
    for (const category of [...GARAGE_MEDIA_CATEGORIES, ...GENERAL_MEDIA_CATEGORIES]) expect(PROJECT_MEDIA_CATEGORIES).toContain(category);
    expect([...PROJECT_MEDIA_CATEGORIES].slice(0, 7)).toEqual(["progress", "defect", "incident", "unexpected", "delivery", "document", "other"]);
  });

  it("defaults and problem reports follow the trade", () => {
    expect(defaultUploaderDetails("standard", true).category).toBe("during_repair");
    expect(defaultUploaderDetails("problem", true).category).toBe("additional_defect");
    expect(problemCategoriesFor(true)).toEqual(["additional_defect", "incident"]);
    expect(uploaderDetailsSchema("problem", true).safeParse({ phase: "during", category: "additional_defect", workItemId: null, comment: "Brake disc worn" }).success).toBe(true);
    expect(uploaderDetailsSchema("problem", true).safeParse({ phase: "during", category: "defect", workItemId: null, comment: "x" }).success).toBe(false);
  });
});
