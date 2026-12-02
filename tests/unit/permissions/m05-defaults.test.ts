import { describe, expect, it } from "vitest";

import { ROLE_MATRIX_MODULES } from "@/db/repository/role-matrix";
import { hasModuleActionAccess } from "@/lib/module-access";
import { APP_ROLES, type PermissionModuleAction } from "@/lib/permissions";

const ACTIONS: PermissionModuleAction[] = ["view", "create", "edit", "delete", "export", "manage"];
type Level = "full" | "edit" | "view" | "create" | "none";

// 00-GROUND-RULES §4.1 (super_admin = administrator). absences "manage" = every action; "create" = own requests.
const TABLE: Record<string, Record<(typeof APP_ROLES)[number], Level>> = {
  planning: { super_admin: "full", administrator: "full", manager: "full", standard_user: "view", secretary: "view", technician: "view", read_only: "view", external_accountant: "none" },
  absences: { super_admin: "full", administrator: "full", manager: "full", standard_user: "create", secretary: "create", technician: "create", read_only: "view", external_accountant: "none" },
  checklists: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "edit", read_only: "view", external_accountant: "none" },
};

function expected(level: Level, action: PermissionModuleAction): boolean {
  if (level === "full") return true;
  if (level === "edit") return action === "view" || action === "create" || action === "edit";
  // "create" implies view (normalizeModulePermissionSet): the team scope is decided elsewhere (M05-D2).
  if (level === "create") return action === "view" || action === "create";
  if (level === "view") return action === "view";
  return false;
}

const cases = Object.entries(TABLE).flatMap(([moduleKey, levels]) =>
  APP_ROLES.flatMap((role) => ACTIONS.map((action) => ({ moduleKey, role, action, result: expected(levels[role], action) })))
);

describe("M05 module permission defaults", () => {
  it.each(cases)("$role × $moduleKey × $action → $result", ({ moduleKey, role, action, result }) => {
    expect(hasModuleActionAccess({ role, moduleKey: moduleKey as never, action })).toBe(result);
  });

  it("registers the three modules in the role matrix", () => {
    for (const key of Object.keys(TABLE)) expect(ROLE_MATRIX_MODULES).toContain(key);
  });
});
