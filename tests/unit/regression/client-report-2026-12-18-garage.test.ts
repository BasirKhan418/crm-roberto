/**
 * Garage QA report 18 Dec 2026, pure rules:
 * - G1: a licensed vehicle trade always shows its workshop (reception, repair tracking, quality control) even when an
 *   old template hid "construction"; building-site screens stay hidden for field-service trades;
 * - G9: garage units and repair-order numbering;
 * - RG4: « Prêt à récupérer » is suggested after an issued invoice or when every task is finished;
 * - RG10: the claim send link lasts 30 days by default, like a portal link;
 * - RG20: parts, tyres and oils count as materials;
 * - FG1: « À l'attention de » line of a company's contact person;
 * - FG2: planned hours of a repair order from the quote's hour lines.
 */
import { describe, expect, it } from "vitest";

import { suggestReadyReason } from "@/components/garage/RepairOrderNextStepHint";
import { labourHoursOf } from "@/db/repository/work-item";
import { attentionLine } from "@/lib/clients/attention";
import { FIELD_SERVICE_CAPABILITY, hiddenModulesForTrade, showsConstruction, showsSiteWork, showsWorkshop, VEHICLES_CAPABILITY } from "@/lib/industry/modules";
import { GARAGE_PROJECT_NUMBERING_PATTERN } from "@/lib/numbering/pattern";
import { isMaterialExpenseCategory } from "@/lib/profitability/expense-bucket";
import { unitLabels } from "@/lib/units/catalog";
import { claimSendSchema } from "@/validators/insurance-claim.schema";

const garage = { featureFlags: { construction: true }, hiddenModules: ["construction"], industryModules: [VEHICLES_CAPABILITY, FIELD_SERVICE_CAPABILITY] };

describe("G1: the garage workshop is never hidden by an old template", () => {
  it("shows the workshop for a licensed vehicle trade even with construction hidden", () => {
    expect(showsWorkshop(garage)).toBe(true);
    expect(showsConstruction(garage)).toBe(true);
    expect(showsSiteWork(garage)).toBe(false);
    expect(showsWorkshop({ ...garage, featureFlags: { construction: false } })).toBe(false);
    expect(showsConstruction({ featureFlags: { construction: true }, hiddenModules: ["construction"], industryModules: [] })).toBe(false);
  });

  it("the hidden list of /api/me drops construction only for a licensed vehicle trade", () => {
    expect(hiddenModulesForTrade(["construction", "aiTenderImport"], [VEHICLES_CAPABILITY], true)).toEqual(["aiTenderImport"]);
    expect(hiddenModulesForTrade(["construction"], [VEHICLES_CAPABILITY], false)).toEqual(["construction"]);
    expect(hiddenModulesForTrade(["construction"], [], true)).toEqual(["construction"]);
  });
});

describe("G9: garage words", () => {
  it("offers garage units and numbers repair orders OR-YYYY-NNN", () => {
    expect(unitLabels("fr", "garage")).toEqual(expect.arrayContaining(["pièce", "heure", "forfait", "litre"]));
    expect(unitLabels("fr", "garage")).not.toContain("m²");
    expect(GARAGE_PROJECT_NUMBERING_PATTERN).toBe("OR-{YYYY}-{SEQ:3}");
  });
});

describe("RG4: next step of a repair order", () => {
  const base = { status: "in_progress", step: "repairing", issuedInvoices: 0, openTasks: 1, tasks: 2 };
  it("suggests ready after an issued invoice or when every task is done", () => {
    expect(suggestReadyReason(base)).toBeNull();
    expect(suggestReadyReason({ ...base, issuedInvoices: 1 })).toBe("invoiced");
    expect(suggestReadyReason({ ...base, openTasks: 0 })).toBe("tasksDone");
    expect(suggestReadyReason({ ...base, step: "diagnosis", openTasks: 0 })).toBeNull();
    expect(suggestReadyReason({ ...base, step: "ready", issuedInvoices: 1 })).toBeNull();
    expect(suggestReadyReason({ ...base, status: "cancelled", issuedInvoices: 1 })).toBeNull();
  });
});

describe("RG10: claim link duration", () => {
  it("defaults to 30 days (720 h)", () => {
    const parsed = claimSendSchema.parse({ recipient: "insurer", to: ["claims@axa.test"], documentIds: ["64b7f0c2a1b2c3d4e5f60718"] });
    expect(parsed.expiresInHours).toBe(720);
  });
});

describe("RG20: garage purchases count as materials", () => {
  it.each(["spare-parts", "Pièces détachées", "tyres", "Pneumatiques", "oils-lubricants", "Huiles et lubrifiants"])("%s", (value) => {
    expect(isMaterialExpenseCategory({ slug: value })).toBe(true);
  });
  it("tools are not materials", () => {
    expect(isMaterialExpenseCategory({ slug: "tools" })).toBe(false);
  });
});

describe("FG1: contact person of a company", () => {
  it("prints « À l'attention de » with civility and job title, only for a company", () => {
    expect(attentionLine({ clientType: "company", title: "mr", firstName: "Jean", lastName: "Dupont", jobTitle: "Gestionnaire de flotte" }, "fr")).toBe("À l'attention de M. Jean Dupont, Gestionnaire de flotte");
    expect(attentionLine({ clientType: "company", firstName: "Jean", lastName: "Dupont" }, "en")).toBe("Attn: Jean Dupont");
    expect(attentionLine({ clientType: "company" }, "fr")).toBeNull();
    expect(attentionLine({ clientType: "individual", firstName: "Jean", lastName: "Dupont" }, "fr")).toBeNull();
  });
});

describe("FG2: planned hours from the quote", () => {
  it("adds the hour lines and ignores the others", () => {
    expect(labourHoursOf([{ unit: "h", quantity: 1.5 }, { unit: "heure", quantity: 2 }, { unit: "pièce", quantity: 4 }, { unit: "h", quantity: 3, lineType: "free_text" }])).toBe(3.5);
    expect(labourHoursOf([{ unit: "forfait", quantity: 1 }])).toBeNull();
    expect(labourHoursOf(null)).toBeNull();
  });
});
