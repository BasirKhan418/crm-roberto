/**
 * M09/F1 (T1 "useTerm"): the client terminology formatter behind hooks/useTerm.ts (lib/terminology-client.ts).
 *  - flattenTerminology merges company → templates per key AND locale, and resolves exactly like the layered sources.
 *  - term(): precedence company → applied template → default `terms.*` (EN / FR), plural, capitalize.
 *  - termOr / termLabel: WITHOUT terminology every existing label is returned unchanged (byte-identical), with one the
 *    entity word is replaced (case kept, whole words only, plural before singular, no double replacement).
 */
import { describe, expect, it } from "vitest";

import { resolveTerm, type TerminologySources } from "@/lib/terminology";
import { applyCase, createTermFormatter, flattenTerminology, replaceTermInLabel } from "@/lib/terminology-client";

const construction = {
  project: { en: "Job site", fr: "Chantier" },
  projects: { en: "Job sites", fr: "Chantiers" },
  task: { en: "Work order", fr: "Ordre de travail" },
  tasks: { en: "Work orders", fr: "Ordres de travail" },
  client: { en: "Client", fr: "Maître d'ouvrage" },
  clients: { en: "Clients", fr: "Maîtres d'ouvrage" },
};

describe("flattenTerminology", () => {
  it("returns an empty map without sources", () => {
    expect(flattenTerminology(null)).toEqual({});
    expect(flattenTerminology(undefined)).toEqual({});
    expect(flattenTerminology({ company: null, templates: [] })).toEqual({});
  });

  it("company wins over templates, per key and per locale; latest template first; blanks ignored", () => {
    const sources: TerminologySources = {
      company: new Map([
        ["project", { en: "Site", fr: "  " }],
        ["junk", null],
      ]),
      templates: [{ project: { en: "Job site", fr: "Chantier" }, task: { fr: "Intervention" } }, { task: { en: "Ticket", fr: "Ticket" } }, null],
    };
    const flat = flattenTerminology(sources);
    expect(flat).toEqual({ project: { en: "Site", fr: "Chantier" }, task: { en: "Ticket", fr: "Intervention" } });
    for (const key of ["project", "projects", "task", "tasks", "client", "workItem", "site", "unknownKey"]) {
      for (const locale of ["en", "fr"] as const) {
        for (const count of ["one", "other"] as const) {
          expect(resolveTerm(flat, key, locale, count)).toBe(resolveTerm(sources, key, locale, count));
        }
      }
    }
  });

  it("ignores non-object layers and labels", () => {
    expect(flattenTerminology({ company: "bad" as never, templates: "bad" as never })).toEqual({});
    expect(flattenTerminology({ company: { project: "Job site" as never } })).toEqual({});
  });
});

describe("term() precedence (company → template → default)", () => {
  it("defaults to terms.* in EN and FR", () => {
    const en = createTermFormatter(null, "en");
    const fr = createTermFormatter({}, "fr");
    expect(en.term("project")).toBe("Project");
    expect(en.term("project", { plural: true })).toBe("Projects");
    expect(en.term("projects")).toBe("Projects");
    expect(fr.term("task", { plural: true })).toBe("Tâches");
    expect(fr.term("workItem")).toBe("Poste");
    expect(en.hasOverride("project")).toBe(false);
  });

  it("company terminology over the applied template over the default", () => {
    const sources: TerminologySources = { company: { project: { en: "Building site", fr: "" } }, templates: [construction] };
    const en = createTermFormatter(flattenTerminology(sources), "en");
    const fr = createTermFormatter(flattenTerminology(sources), "fr");
    expect(en.term("project")).toBe("Building site");
    expect(fr.term("project")).toBe("Chantier");
    expect(en.term("project", { plural: true })).toBe("Job sites");
    expect(en.term("workItem")).toBe("Work item");
    expect(en.hasOverride("projects")).toBe(true);
    expect(en.hasOverride("workItem")).toBe(false);
  });

  it("capitalize: true / false / as stored; acronyms are never lower-cased", () => {
    const en = createTermFormatter(construction, "en");
    expect(en.term("project", { capitalize: false })).toBe("job site");
    expect(en.term("project", { capitalize: true })).toBe("Job site");
    expect(createTermFormatter({ project: { en: "IT project" } }, "en").term("project", { capitalize: false })).toBe("IT project");
    expect(createTermFormatter({ project: { en: "site" } }, "en").term("project", { capitalize: true })).toBe("Site");
    expect(applyCase("", true)).toBe("");
    expect(applyCase("x", false)).toBe("x");
    expect(applyCase("Ab", undefined)).toBe("Ab");
  });
});

describe("termOr (standalone labels)", () => {
  it("keeps the existing label exactly without terminology", () => {
    const en = createTermFormatter({}, "en");
    expect(en.termOr("Projects", "project", { plural: true })).toBe("Projects");
    expect(en.termOr("Work items", "workItem", { plural: true })).toBe("Work items");
  });

  it("uses the company / template term for that form only", () => {
    const fr = createTermFormatter(construction, "fr");
    expect(fr.termOr("Projets", "project", { plural: true })).toBe("Chantiers");
    expect(fr.termOr("Projet", "project")).toBe("Chantier");
    expect(fr.termOr("Ouvrages", "workItem", { plural: true })).toBe("Ouvrages");
    // Singular renamed only: the plural label stays.
    const singularOnly = createTermFormatter({ project: { en: "Site" } }, "en");
    expect(singularOnly.termOr("Projects", "projects", { plural: true })).toBe("Projects");
    expect(singularOnly.termOr("Project", "project", { capitalize: false })).toBe("site");
  });
});

describe("termLabel / replaceTermInLabel (composite labels)", () => {
  const labels = ["New project", "All projects", "No project yet. Create the first one for a client.", "Add Client", "Projects"];

  it("returns every label unchanged without terminology (EN and FR)", () => {
    for (const locale of ["en", "fr"] as const) {
      const formatter = createTermFormatter(null, locale);
      for (const label of labels) expect(formatter.termLabel(label, "project")).toBe(label);
    }
    expect(replaceTermInLabel("", construction, "project", "en")).toBe("");
  });

  it("replaces whole words, plural and singular, keeping the first-letter case", () => {
    const en = createTermFormatter(construction, "en");
    const fr = createTermFormatter(construction, "fr");
    expect(en.termLabel("New project", "project")).toBe("New job site");
    expect(en.termLabel("All projects", "project")).toBe("All job sites");
    expect(en.termLabel("Projects", "projects")).toBe("Job sites");
    expect(en.termLabel("No project matches these filters.", "project")).toBe("No job site matches these filters.");
    expect(en.termLabel("Projection of a project", "project")).toBe("Projection of a job site");
    expect(fr.termLabel("Tous les projets", "project")).toBe("Tous les chantiers");
    expect(fr.termLabel("Mes tâches", "task")).toBe("Mes ordres de travail");
    expect(fr.termLabel("Ajouter un client", "client")).toBe("Ajouter un maître d'ouvrage");
    // EN "client" is renamed to itself: nothing to replace.
    expect(en.termLabel("Add Client", "client")).toBe("Add Client");
  });

  it("never replaces a replacement again (override containing the default word)", () => {
    const creative = { project: { en: "Creative project", fr: "Projet créatif" }, projects: { en: "Creative projects", fr: "Projets créatifs" } };
    expect(replaceTermInLabel("New project", creative, "project", "en")).toBe("New creative project");
    expect(replaceTermInLabel("All projects", creative, "project", "en")).toBe("All creative projects");
    expect(replaceTermInLabel("Nouveau projet", creative, "project", "fr")).toBe("Nouveau projet créatif");
  });

  it("singular-only override leaves the plural word alone; special characters are escaped", () => {
    expect(replaceTermInLabel("New project, all projects", { project: { en: "Site" } }, "project", "en")).toBe("New site, all projects");
    expect(replaceTermInLabel("No (x) here", { thing: { en: "Item" } }, "thing", "en")).toBe("No (x) here");
  });
});
