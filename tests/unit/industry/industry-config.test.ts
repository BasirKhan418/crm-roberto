/**
 * The 12 industry templates are connected to the whole workspace: modules (construction family only for building
 * trades), terminology, fields, workflows with automations, dashboard blocks, default landing page.
 */
import { describe, expect, it } from "vitest";

import { DASHBOARD_BLOCKS, defaultBlockOrder } from "@/lib/dashboard/blocks";
import { CONSTRUCTION_FAMILY, hiddenModulesAfterIndustry, isBuildingTrade, modulesHiddenForIndustry, showsConstruction } from "@/lib/industry/modules";
import { getDefaultCrmLandingPath } from "@/lib/route-access";
import { KNOWN_DASHBOARD_WIDGETS } from "@/lib/templates/template-editor";
import { validatedIndustryTemplateSeeds } from "@/scripts/seed-industry-templates";

const templates = validatedIndustryTemplateSeeds();
const BUILDING_TRADES = ["construction", "electrician", "plumber", "painter", "carpenter"];

describe("the 13 industry templates", () => {
  it("are all valid and distinct", () => {
    expect(templates).toHaveLength(13);
    expect(new Set(templates.map((template) => template.key)).size).toBe(13);
  });

  it("only the building trades ask for the construction family", () => {
    const building = templates.filter((template) => isBuildingTrade(template.moduleKeys)).map((template) => template.key).sort();
    expect(building).toEqual([...BUILDING_TRADES].sort());
  });

  it.each(templates.map((template) => [template.key, template] as const))("%s: workflows, automations, dashboard and words are complete", (_key, template) => {
    expect(template.workflows.length).toBeGreaterThan(0);
    for (const workflow of template.workflows) {
      const steps = new Set(workflow.steps.map((step) => step.key));
      expect(workflow.automations.length, `${template.key} ${workflow.entity} automations`).toBeGreaterThan(0);
      for (const automation of workflow.automations) expect(steps.has(automation.trigger.onEnterStep)).toBe(true);
    }
    expect(template.dashboardWidgets.length).toBeGreaterThan(0);
    for (const widget of template.dashboardWidgets) expect(KNOWN_DASHBOARD_WIDGETS as readonly string[]).toContain(widget.key);
    expect(template.customFields.length).toBeGreaterThan(0);
    expect(Object.keys(template.terminology).length).toBeGreaterThan(0);
    for (const [term, label] of Object.entries(template.terminology)) {
      expect(label.en.trim(), `${template.key} ${term} en`).not.toBe("");
      expect(label.fr.trim(), `${template.key} ${term} fr`).not.toBe("");
    }
  });

  it("IT services never talks about job sites", () => {
    const it = templates.find((template) => template.key === "it_services")!;
    expect(it.terminology.project).toEqual({ en: "IT project", fr: "Projet informatique" });
    expect(JSON.stringify(it).toLowerCase()).not.toMatch(/chantier|job site/);
    expect(isBuildingTrade(it.moduleKeys)).toBe(false);
  });
});

describe("modules follow the industry", () => {
  it("hides the construction family outside the building trades and keeps the company's own choices", () => {
    expect(modulesHiddenForIndustry(["expenses"])).toEqual([...CONSTRUCTION_FAMILY]);
    expect(modulesHiddenForIndustry(["construction"])).toEqual([]);
    expect(hiddenModulesAfterIndustry(["tickets", "construction"], ["construction"])).toEqual(["tickets"]);
    expect(hiddenModulesAfterIndustry(["tickets"], ["expenses"])).toEqual([...new Set(["tickets", ...CONSTRUCTION_FAMILY])].sort());
  });

  it("shows the construction screens only when licensed and not hidden", () => {
    expect(showsConstruction({ featureFlags: { construction: true }, hiddenModules: [] })).toBe(true);
    expect(showsConstruction({ featureFlags: { construction: true }, hiddenModules: ["construction"] })).toBe(false);
    expect(showsConstruction({ featureFlags: { construction: false }, hiddenModules: [] })).toBe(false);
    expect(showsConstruction(null)).toBe(false);
  });

  it("a technician lands on 'My day' only when the construction module is shown", () => {
    const flags = { construction: true, financialDashboard: true };
    expect(getDefaultCrmLandingPath("technician", null, flags)).toBe("/field");
    expect(getDefaultCrmLandingPath("technician", null, flags, ["construction"])).not.toBe("/field");
  });
});

describe("dashboard layout per industry", () => {
  it("puts the industry's blocks first (after smart actions) and keeps every block", () => {
    const it = templates.find((template) => template.key === "it_services")!;
    const order = defaultBlockOrder(it.dashboardWidgets.map((widget) => widget.key));
    expect(order.slice(0, 3)).toEqual(["smartActions", "operations", "myTickets"]);
    expect(new Set(order).size).toBe(order.length);
    expect(order).toHaveLength(DASHBOARD_BLOCKS.length);
    const retail = templates.find((template) => template.key === "retail")!;
    expect(defaultBlockOrder(retail.dashboardWidgets.map((widget) => widget.key))[1]).toBe("financialOverview");
  });
});
