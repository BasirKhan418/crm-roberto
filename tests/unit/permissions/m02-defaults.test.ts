import { describe, expect, it } from "vitest";

import { ROLE_MATRIX_MODULES } from "@/db/repository/role-matrix";
import { APP_ROLES, getDefaultModulePermissions, type PermissionModuleAction } from "@/lib/permissions";
import { hasModuleActionAccess } from "@/lib/module-access";

const ACTIONS: PermissionModuleAction[] = ["view", "create", "edit", "delete", "export", "manage"];

// 00-GROUND-RULES §4.1: customFields / workflows = manage / view / – / – / – / view / –
// (administrator / manager / standard / secretary / technician / read_only / accountant); super_admin = administrator.
const EXPECTED: Record<(typeof APP_ROLES)[number], "manage" | "view" | "none"> = {
  super_admin: "manage",
  administrator: "manage",
  manager: "view",
  standard_user: "none",
  secretary: "none",
  technician: "none",
  read_only: "view",
  external_accountant: "none",
};

const cases = APP_ROLES.flatMap((role) =>
  (["customFields", "workflows"] as const).flatMap((moduleKey) =>
    ACTIONS.map((action) => {
      const level = EXPECTED[role];
      const expected = level === "manage" ? true : level === "view" ? action === "view" : false;
      return { role, moduleKey, action, expected };
    })
  )
);

describe("M02 module permission defaults", () => {
  it.each(cases)("$role × $moduleKey × $action → $expected", ({ role, moduleKey, action, expected }) => {
    expect(hasModuleActionAccess({ role, moduleKey, action })).toBe(expected);
  });

  it("registers both modules in the role matrix", () => {
    expect(ROLE_MATRIX_MODULES).toContain("customFields");
    expect(ROLE_MATRIX_MODULES).toContain("workflows");
  });

  it("leaves the existing settings defaults unchanged", () => {
    expect(getDefaultModulePermissions("manager", "settings").canView).toBe(false);
    expect(getDefaultModulePermissions("administrator", "settings").canManage).toBe(true);
  });
});
