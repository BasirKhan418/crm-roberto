/**
 * M09/B7 (T1): lib/terminology.ts — precedence CompanySettings.terminology → applied template terminology → default
 * `terms.*` label, EN / FR fallback, singular / plural keys, and the PDF / email label helper (unchanged labels when
 * the company has no terminology).
 */
import { describe, expect, it } from "vitest";

import { defaultTerm, resolveTerm, resolveTermOverride, withTermLabels, type TerminologySources } from "@/lib/terminology";

const sources: TerminologySources = {
  company: new Map([["client", { en: "Owner", fr: "Maître d'ouvrage" }]]),
  templates: [
    { project: { en: "Job site", fr: "Chantier" }, projects: { en: "Job sites", fr: "" }, client: { en: "Customer", fr: "Client final" } },
    { project: { en: "Older", fr: "Ancien" }, task: { en: "Work order", fr: "Ordre de travail" }, projects: { en: "Olders", fr: "Anciens" } },
  ],
};

describe("resolveTerm precedence", () => {
  it("company terminology wins over the templates, the latest applied template over older ones, then the default", () => {
    expect(resolveTerm(sources, "client", "en")).toBe("Owner");
    expect(resolveTerm(sources, "client", "fr")).toBe("Maître d'ouvrage");
    expect(resolveTerm(sources, "project", "fr")).toBe("Chantier");
    expect(resolveTerm(sources, "task", "en")).toBe("Work order");
    expect(resolveTerm(sources, "workItem", "fr")).toBe("Poste");
    expect(resolveTerm(sources, "site", "en")).toBe("Site");
  });

  it("falls through a layer whose label is empty for the locale (per-locale precedence)", () => {
    // Layer 1 has "projects" only in EN; FR comes from the older template.
    expect(resolveTerm(sources, "project", "en", "other")).toBe("Job sites");
    expect(resolveTerm(sources, "project", "fr", "other")).toBe("Anciens");
    expect(resolveTerm({ company: { project: { en: "  ", fr: null } } }, "project", "en")).toBe("Project");
  });

  it("plural: the plural key or the spec spelling 'projects'; a singular-only rename never invents a plural", () => {
    expect(resolveTerm(sources, "projects", "en")).toBe("Job sites");
    expect(resolveTerm({ company: { task: { en: "Work order", fr: "Ordre de travail" } } }, "tasks", "fr")).toBe("Tâches");
    expect(resolveTerm({ company: { task: { en: "Work order", fr: "Ordre de travail" } } }, "task", "fr", "other")).toBe("Tâches");
    expect(resolveTerm(null, "clients", "en")).toBe("Clients");
  });

  it("defaults: EN / FR from terms.*, unknown keys fall back to the key itself", () => {
    expect(defaultTerm("project", "en")).toBe("Project");
    expect(defaultTerm("project", "fr", "other")).toBe("Projets");
    expect(defaultTerm("workItems", "en")).toBe("Work items");
    expect(defaultTerm("lot", "fr")).toBe("lot");
    expect(resolveTerm(undefined, "lot", "en")).toBe("lot");
    // Custom (non-default) keys can still be renamed by a company or a template.
    expect(resolveTerm({ company: { lot: { en: "Lot", fr: "Lot" } } }, "lot", "en")).toBe("Lot");
    expect(resolveTerm({ company: { lot: { en: "Lot", fr: "Lot" } } }, "lot", "en", "other")).toBe("Lot");
  });

  it("accepts a single terminology map (Map or plain object), incl. a map whose term key is 'company'", () => {
    expect(resolveTerm(new Map([["project", { en: "Site", fr: "Site" }]]), "project", "en")).toBe("Site");
    expect(resolveTerm({ project: { en: "Site", fr: "Site" } }, "project", "fr")).toBe("Site");
    expect(resolveTerm({ company: { en: "Firm", fr: "Société" } }, "company", "fr")).toBe("Société");
    expect(resolveTerm({ company: null }, "project", "en")).toBe("Project");
    expect(resolveTermOverride({ templates: [null, undefined] }, "project", "en")).toBeNull();
    expect(resolveTermOverride({ hasOwnProperty: { en: "x", fr: "y" } } as never, "toString", "en")).toBeNull();
  });
});

describe("withTermLabels (server PDFs / emails)", () => {
  const labels = { title: "AMENDMENT", project: "Project", client: "Customer", total: "Total" };

  it("replaces only the mapped labels that have a company / template term", () => {
    expect(withTermLabels(labels, sources, "en", { project: "project", client: "client", total: undefined })).toEqual({ title: "AMENDMENT", project: "Job site", client: "Owner", total: "Total" });
  });

  it("keeps every label unchanged for a company without terminology", () => {
    const untouched = withTermLabels(labels, { company: null, templates: [] }, "fr", { project: "project", client: "client" });
    expect(untouched).toEqual(labels);
    expect(untouched).not.toBe(labels);
  });
});
