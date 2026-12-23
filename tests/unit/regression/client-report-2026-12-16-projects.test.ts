/**
 * Client test report 16 Dec 2026, project screens and amendments (pure helpers):
 * - one rounding rule for « Budget consommé » (overview and Finances);
 * - « Matériaux » expenses classified as materials by category key / slug;
 * - History rows name audited fields and values in words (« Étape : Signé → Préparation »);
 * - a material unit that is really a quantity ("30") is not repeated after the quantity;
 * - original works of an older project without numbers get display numbers (amendment editor, view, PDF).
 */
import { describe, expect, it } from "vitest";

import { auditChangeLine, type TimelineEntry } from "@/lib/media/ui-timeline";
import { displayUnit, formatQuantityWithUnit } from "@/lib/materials/ui-format";
import { expenseCostBucket, isMaterialExpenseCategory } from "@/lib/profitability/expense-bucket";
import { formatProfitabilityPercent } from "@/lib/profitability/format";
import { withDisplayNumbers } from "@/lib/work-items/display-numbers";

const NNBSP = /[  ]/g;
const plain = (text: string) => text.replace(NNBSP, " ");

describe("budget consumed: one rounding rule (1 decimal)", () => {
  it("0.83 % reads « 0,8 % » / « 0.8% » everywhere, no budget → the empty text", () => {
    expect(plain(formatProfitabilityPercent("fr", 0.83))).toBe("0,8 %");
    expect(formatProfitabilityPercent("en", 0.83)).toBe("0.8%");
    expect(plain(formatProfitabilityPercent("fr", 12))).toBe("12 %");
    expect(formatProfitabilityPercent("fr", null, "—")).toBe("—");
    expect(formatProfitabilityPercent("en", Number.NaN, "-")).toBe("-");
  });
});

describe("expense category → cost bucket", () => {
  it("« Matériaux » by canonical key, slug or name is materials", () => {
    expect(isMaterialExpenseCategory({ canonicalKey: "materiaux", slug: "materiaux", name: "Matériaux" })).toBe(true);
    expect(isMaterialExpenseCategory({ slug: "materials" })).toBe(true);
    expect(isMaterialExpenseCategory({ name: "Matériaux de construction" })).toBe(true);
    expect(expenseCostBucket({ nameEn: "Building materials" })).toBe("materials");
  });
  it("any other category, or none, stays an expense", () => {
    expect(expenseCostBucket({ canonicalKey: "fuel", slug: "fuel", name: "Carburant" })).toBe("expenses");
    expect(expenseCostBucket({ canonicalKey: "equipment-supplies" })).toBe("expenses");
    expect(expenseCostBucket(null)).toBe("expenses");
  });
});

const audit = (refs: Record<string, unknown>): TimelineEntry => ({ type: "audit", id: "a1", at: "2026-12-16T10:00:00.000Z", actor: { id: null, name: null }, summary: "", refs });

describe("History: audited fields in words", () => {
  const steps: Record<string, string> = { signed: "Signé", preparation: "Préparation" };
  const options = { locale: "fr" as const, stepLabel: (key: string) => steps[key] ?? null };

  it("workflow step: « Étape : Signé → Préparation »", () => {
    expect(auditChangeLine(audit({ field: "workflowStep", from: "signed", to: "preparation" }), options)).toBe("Étape : Signé → Préparation");
    expect(auditChangeLine(audit({ field: "workflowStep", from: "signed", to: "preparation" }), { locale: "en", stepLabel: options.stepLabel })).toBe("Step: Signé → Préparation");
  });
  it("status, dates and tags in words; ids and structured values show the field only", () => {
    expect(auditChangeLine(audit({ field: "status", from: "planned", to: "in_progress" }), options)).toBe("Statut : Planifié → En cours");
    expect(auditChangeLine(audit({ field: "startDate", from: null, to: "2026-12-07T00:00:00.000Z" }), { locale: "en" })).toBe("Start date: – → 7 Dec 2026");
    expect(auditChangeLine(audit({ field: "tags", from: "[]", to: '["toit","urgent"]' }), { locale: "en" })).toBe("Tags: – → toit, urgent");
    expect(auditChangeLine(audit({ field: "supervisorId", from: "64b7f0c2a1b2c3d4e5f60718", to: null }), options)).toBe("Responsable"); // spec 21 Dec 2026 §3.5: « Chef de chantier » is now « Responsable »
    expect(auditChangeLine(audit({ field: "budget" }), options)).toBe("Budget");
    // Client list 23 Dec 2026 §7: the record is named in the title (« Conversation created »), not repeated below it.
    expect(auditChangeLine(audit({ field: "thread:64b7f0c2a1b2c3d4e5f60718" }), { locale: "en" })).toBeNull();
  });
});

describe("material unit typed as a quantity", () => {
  it("« 30 » is not a unit: « Nécessaire 30 », not « Nécessaire 30 30 »", () => {
    expect(displayUnit("30")).toBe("");
    expect(displayUnit("12,5")).toBe("");
    expect(displayUnit(" m² ")).toBe("m²");
    expect(displayUnit(null)).toBe("");
    expect(formatQuantityWithUnit("fr", 30, displayUnit("30"))).toBe("30");
  });
});

describe("display numbers of an older project's works", () => {
  it("numbers the original works by position when none has a number; amendment items keep A1.1", () => {
    const rows = [
      { id: "s1", kind: "section", level: 0, number: null, source: "quote" },
      { id: "i1", kind: "item", level: 1, number: null, source: "quote" },
      { id: "i2", kind: "item", level: 1, number: null, source: "quote" },
      { id: "n1", kind: "note", level: 1, number: null, source: "quote" },
      { id: "s2", kind: "section", level: 0, number: null, source: "quote" },
      { id: "i3", kind: "item", level: 0, number: null, source: "quote" },
      { id: "a1", kind: "item", level: 0, number: "A1.1", source: "amendment" },
    ];
    expect(withDisplayNumbers(rows).map((row) => row.number)).toEqual(["1", "1.1", "1.2", null, "2", "2.1", "A1.1"]);
  });
  it("leaves a project with its own numbering unchanged", () => {
    const rows = [
      { kind: "item", level: 0, number: "10", source: "quote" },
      { kind: "item", level: 0, number: null, source: "quote" },
    ];
    expect(withDisplayNumbers(rows).map((row) => row.number)).toEqual(["10", null]);
  });
});
