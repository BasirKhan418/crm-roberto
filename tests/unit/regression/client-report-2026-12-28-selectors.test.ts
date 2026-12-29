/** Client report 28 Dec 2026 UX-24: the searchable selectors (search rules, request, place of the list). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SearchCombobox } from "@/components/materials/SearchCombobox";
import { listPlacement } from "@/components/materials/list-placement";
import { recordOptionsKey } from "@/hooks/useRecordOptions";
import { matchesSearch, recordNamed, recordOptionOf } from "@/lib/contacts/record-options";
import { translate } from "@/lib/i18n/messages";

describe("a name is found as people type it", () => {
  it("ignores accents, case and the order of the words", () => {
    expect(matchesSearch("electricite dup", "Dupont Électricité SARL")).toBe(true);
    expect(matchesSearch("ÉLEC", "Dupont electricite")).toBe(true);
    expect(matchesSearch("dupont paris", "Dupont Électricité", "Luxembourg")).toBe(false);
    expect(matchesSearch("", "anything")).toBe(true);
  });
  it("takes special characters literally", () => {
    expect(matchesSearch("(a+b)*", "Société (a+b)* SA")).toBe(true);
    expect(matchesSearch(".*", "Société")).toBe(false);
  });
  it("names a company by its company name and finds the exact name again", () => {
    const company = recordOptionOf({ _id: "1", fullName: "Jean Muller", companyName: "Muller & Fils", email: "info@muller.lu", city: "Esch" });
    expect(company).toEqual({ _id: "1", name: "Muller & Fils", hint: "Jean Muller · info@muller.lu · Esch", person: "Jean Muller" });
    const person = recordOptionOf({ _id: "2", fullName: "Léa Weber", companyName: "" });
    expect(person).toEqual({ _id: "2", name: "Léa Weber", hint: null });
    expect(recordNamed([company, person], "  lea  WEBER ")?._id).toBe("2");
    expect(recordNamed([company, person], "jean muller")?._id).toBe("1");
    expect(recordNamed([company, person], "Muller")).toBeNull();
  });
});

describe("the request of a selector", () => {
  it("searches on the server, with the right of the screen", () => {
    expect(recordOptionsKey("client", " Dupont ", { role: "insurer" })).toBe("/api/clients/options?limit=50&role=insurer&search=Dupont");
    expect(recordOptionsKey("expenseSupplier", "")).toBe("/api/expenses/lookups/options?kind=supplier&limit=50");
    expect(recordOptionsKey("project", "PRJ", { statuses: ["planned", "in_progress"] })).toBe("/api/projects?limit=50&search=PRJ&sortBy=number&sortOrder=desc&status=planned%2Cin_progress");
  });
  it("says how many records are not shown, in both languages", () => {
    expect(translate("fr", "recordPicker.more", { shown: 50, total: 2100 })).toContain("50 affichés sur 2100");
    expect(translate("en", "recordPicker.more", { shown: 50, total: 2100 })).toContain("50 of 2100 shown");
  });
});

describe("the list stays on the visible screen", () => {
  const desktop = { top: 0, left: 0, width: 1280, height: 800 };
  it("goes under the field when there is room", () => {
    expect(listPlacement({ top: 100, bottom: 140, left: 200, width: 300 }, desktop, 800)).toEqual({ left: 200, width: 300, maxHeight: 288, top: 144 });
  });
  it("goes above it at the bottom of the screen", () => {
    expect(listPlacement({ top: 700, bottom: 740, left: 200, width: 300 }, desktop, 800)).toEqual({ left: 200, width: 300, maxHeight: 288, bottom: 104 });
  });
  it("uses only what the keyboard of a phone leaves, and never leaves the sides", () => {
    const phone = { top: 0, left: 0, width: 375, height: 400 };
    const at = listPlacement({ top: 300, bottom: 340, left: 250, width: 110 }, phone, 700);
    expect(at).toEqual({ left: 147, width: 220, maxHeight: 288, bottom: 404 });
  });
});

describe("the field itself", () => {
  const props = { inputId: "x", query: "", onQueryChange: () => {}, options: [], onSelect: () => {}, emptyText: "none", clearLabel: "remove", testId: "x", selectionOnly: true };
  it("is a labelled search field when nothing is chosen, and tells the window what it holds", () => {
    const empty = renderToStaticMarkup(createElement(SearchCombobox, { ...props, selected: null, placeholder: "Tous les clients" }));
    expect(empty).toContain('role="combobox"');
    expect(empty).toContain('aria-expanded="false"');
    expect(empty).toContain('placeholder="Tous les clients"');
    expect(empty).toContain('data-guard-value=""');
    // The search text is not a change of the window.
    expect(empty).toContain("data-guard-ignore");
    const chosen = renderToStaticMarkup(createElement(SearchCombobox, { ...props, selected: { id: "42", label: "Dupont" } }));
    expect(chosen).toContain('data-guard-value="42"');
    expect(chosen).toContain('value="Dupont"');
    expect(chosen).toContain('aria-label="remove"');
  });
});
