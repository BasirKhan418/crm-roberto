/**
 * M07/B1: role × module × action defaults of progress / amendments / completion equal the 00-GROUND-RULES §4.1 table
 * (super_admin = administrator; technician on amendments = create only: field reports), and the modules are
 * registered in the role matrix.
 */
import { describe, expect, it } from "vitest";

import { ROLE_MATRIX_MODULES } from "@/db/repository/role-matrix";
import { hasModuleActionAccess } from "@/lib/module-access";
import { APP_ROLES, getDefaultModulePermissions, type PermissionModuleAction } from "@/lib/permissions";

const ACTIONS: PermissionModuleAction[] = ["view", "create", "edit", "delete", "export", "manage"];
type Level = "full" | "edit" | "create" | "view" | "none";

const TABLE: Record<string, Record<(typeof APP_ROLES)[number], Level>> = {
  progress: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "edit", read_only: "view", external_accountant: "none" },
  amendments: { super_admin: "full", administrator: "full", manager: "full", standard_user: "none", secretary: "view", technician: "create", read_only: "view", external_accountant: "none" },
  completion: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "edit", read_only: "view", external_accountant: "none" },
};

function expected(level: Level, action: PermissionModuleAction): boolean {
  if (level === "full") return true;
  if (level === "edit") return action === "view" || action === "create" || action === "edit";
  if (level === "create") return action === "view" || action === "create";
  if (level === "view") return action === "view";
  return false;
}

const cases = Object.entries(TABLE).flatMap(([moduleKey, levels]) =>
  APP_ROLES.flatMap((role) => ACTIONS.map((action) => ({ moduleKey, role, action, result: expected(levels[role], action) })))
);

describe("M07 module permission defaults", () => {
  it.each(cases)("$role × $moduleKey × $action → $result", ({ moduleKey, role, action, result }) => {
    expect(hasModuleActionAccess({ role, moduleKey: moduleKey as never, action })).toBe(result);
  });

  it("registers the three modules in the role matrix", () => {
    for (const key of Object.keys(TABLE)) expect(ROLE_MATRIX_MODULES).toContain(key);
  });

  it.each(Object.keys(TABLE))("external_accountant has no %s permission at all", (moduleKey) => {
    const permissions = getDefaultModulePermissions("external_accountant", moduleKey as never);
    expect(Object.values(permissions).every((value) => value === false)).toBe(true);
  });
});
