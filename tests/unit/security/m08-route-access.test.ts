/**
 * M08/B4 (T1): /construction page access = construction feature explicitly ON AND constructionDashboard:view
 * (M08-D1 defaults: administrator, manager, standard_user, technician, read_only, super_admin; not secretary nor
 * external_accountant). Sub-paths follow the same rule; an explicit module override wins over the default matrix.
 */
import { describe, expect, it } from "vitest";

import { APP_ROLES } from "@/lib/permissions";
import { canAccessCrmPath } from "@/lib/route-access";

const ON = { construction: true, businessCenter: true, financialDashboard: true };
const VIEW = new Set(["super_admin", "administrator", "manager", "standard_user", "technician", "read_only"]);
const perms = (canView: boolean) => ({
  constructionDashboard: { canView, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false },
});

describe("M08 /construction route access", () => {
  it.each(APP_ROLES.map((role) => ({ role, expected: VIEW.has(role) })))("$role (default matrix) → $expected", ({ role, expected }) => {
    expect(canAccessCrmPath("/construction", role, null, ON)).toBe(expected);
    expect(canAccessCrmPath("/construction/anything", role, null, ON)).toBe(expected);
  });

  it("construction feature off or missing hides it for every role", () => {
    for (const role of APP_ROLES) {
      expect(canAccessCrmPath("/construction", role, null, { ...ON, construction: false })).toBe(false);
      expect(canAccessCrmPath("/construction", role, null, {})).toBe(false);
      expect(canAccessCrmPath("/construction", role, null, null)).toBe(false);
    }
  });

  it("an explicit module override wins over the default matrix", () => {
    expect(canAccessCrmPath("/construction", "secretary", perms(true), ON)).toBe(true);
    expect(canAccessCrmPath("/construction", "manager", perms(false), ON)).toBe(false);
  });

  it("does not capture look-alike paths", () => {
    expect(canAccessCrmPath("/constructions", "secretary", null, {})).toBe(true);
  });
});
