/**
 * M08/B3 §5 (T1): constructionDashboard defaults (M08-D1): view for administrator, manager, standard_user,
 * technician, read_only (and super_admin); nothing for secretary and external_accountant; no other action.
 */
import { describe, expect, it } from "vitest";

import { ROLE_MATRIX_MODULES } from "@/db/repository/role-matrix";
import { hasModuleActionAccess } from "@/lib/module-access";
import { APP_ROLES, type PermissionModuleAction } from "@/lib/permissions";

const VIEW = new Set(["super_admin", "administrator", "manager", "standard_user", "technician", "read_only"]);
const ACTIONS: PermissionModuleAction[] = ["view", "create", "edit", "delete", "export", "manage"];
const cases = APP_ROLES.flatMap((role) => ACTIONS.map((action) => ({ role, action, result: action === "view" && VIEW.has(role) })));

describe("M08 constructionDashboard defaults", () => {
  it.each(cases)("$role × $action → $result", ({ role, action, result }) => {
    expect(hasModuleActionAccess({ role, moduleKey: "constructionDashboard", action })).toBe(result);
  });

  it("is registered in the role matrix", () => {
    expect(ROLE_MATRIX_MODULES).toContain("constructionDashboard");
  });
});
