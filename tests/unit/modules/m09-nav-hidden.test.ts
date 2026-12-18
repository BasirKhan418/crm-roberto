/**
 * M09/F1: hidden modules hide MENU entries only (lib/route-access.ts moduleKeyForNavPath / isNavPathHidden).
 * Every mapped key is a real catalogue module; canAccessCrmPath (pages) ignores hidden modules entirely.
 */
import { describe, expect, it } from "vitest";

import { CATALOGUE_MODULE_KEYS } from "@/lib/modules/catalogue";
import { canAccessCrmPath, isNavPathHidden, moduleKeyForNavPath } from "@/lib/route-access";

describe("moduleKeyForNavPath", () => {
  it.each([
    ["/dashboard", "financialDashboard"],
    ["/exports", "exports"],
    ["/expenses", "expenses"],
    ["/expenses/new", "expenses"],
    ["/tickets", "tickets"],
    ["/construction", "construction"],
    ["/field", "construction"],
    ["/tenders/abc/review", "construction"],
    // Universal Planning spec (18 Dec 2026): planning, absences and fleet are Business Center (every sector).
    ["/planning", "businessCenter"],
    ["/team/absences", "businessCenter"],
    ["/fleet", "businessCenter"],
    ["/settings/planning", "businessCenter"],
    ["/materials", "construction"],
    ["/purchase-orders/1", "construction"],
    ["/projects", "businessCenter"],
    ["/tasks", "businessCenter"],
    ["/calendar", "businessCenter"],
    ["/documents", "businessCenter"],
    ["/profitability", "businessCenter"],
    ["/settings/custom-fields", "customFields"],
    ["/settings/workflows", "workflows"],
    ["/settings/roles", "advancedRoles"],
    ["/settings/expenses", "expenses"],
    ["/settings/site-reminders", "construction"],
    ["/settings/checklists", "construction"],
    ["/settings/users", "users"],
    ["/settings", "settings"],
    ["/settings/numbering", "settings"],
    ["/clients/1", "clients"],
    ["/suppliers", "suppliers"],
    ["/catalogue", "catalogue"],
    ["/quotes", "quotes"],
    ["/invoices", "invoices"],
    ["/notes", "notes"],
  ])("%s → %s", (path, key) => {
    expect(moduleKeyForNavPath(path)).toBe(key);
    expect(CATALOGUE_MODULE_KEYS).toContain(key);
  });

  it("unknown paths and look-alike prefixes map to nothing", () => {
    expect(moduleKeyForNavPath("/profile")).toBeNull();
    expect(moduleKeyForNavPath("/")).toBeNull();
    expect(moduleKeyForNavPath("/projectsx")).toBeNull();
    expect(moduleKeyForNavPath("/teams")).toBeNull();
  });
});

describe("isNavPathHidden", () => {
  it("nothing is hidden without hidden modules", () => {
    expect(isNavPathHidden("/expenses", undefined)).toBe(false);
    expect(isNavPathHidden("/expenses", null)).toBe(false);
    expect(isNavPathHidden("/expenses", [])).toBe(false);
  });

  it("hides the entries of the hidden modules only", () => {
    const hidden = ["expenses", "construction"];
    expect(isNavPathHidden("/expenses", hidden)).toBe(true);
    expect(isNavPathHidden("/settings/expenses", hidden)).toBe(true);
    expect(isNavPathHidden("/materials", hidden)).toBe(true);
    expect(isNavPathHidden("/construction", hidden)).toBe(true);
    expect(isNavPathHidden("/tickets", hidden)).toBe(false);
    expect(isNavPathHidden("/projects", hidden)).toBe(false);
    expect(isNavPathHidden("/profile", hidden)).toBe(false);
  });

  it("hidden ≠ disabled: page access (canAccessCrmPath) does not depend on hidden modules", () => {
    // canAccessCrmPath has no hidden-modules input at all; the page stays reachable for an administrator.
    expect(canAccessCrmPath("/expenses", "administrator", null, { expenses: true })).toBe(true);
    expect(isNavPathHidden("/expenses", ["expenses"])).toBe(true);
  });
});
