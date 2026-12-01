import { describe, expect, it } from "vitest";

import { ROLE_MATRIX_MODULES } from "@/db/repository/role-matrix";
import { COMPANY_FEATURE_KEYS, DEFAULT_COMPANY_FEATURE_FLAGS, normalizeCompanyFeatureFlags } from "@/lib/company-features";
import { hasModuleActionAccess } from "@/lib/module-access";
import { APP_ROLES, type PermissionModuleAction } from "@/lib/permissions";

const ACTIONS: PermissionModuleAction[] = ["view", "create", "edit", "delete", "export", "manage"];
type Level = "full" | "edit" | "view" | "none";

// 00-GROUND-RULES §4.1 (super_admin = administrator).
const TABLE: Record<string, Record<(typeof APP_ROLES)[number], Level>> = {
  projects: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "view", technician: "view", read_only: "view", external_accountant: "none" },
  tasks: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "edit", technician: "edit", read_only: "view", external_accountant: "none" },
  calendar: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "edit", technician: "edit", read_only: "view", external_accountant: "none" },
  documents: { super_admin: "full", administrator: "full", manager: "full", standard_user: "edit", secretary: "edit", technician: "view", read_only: "view", external_accountant: "none" },
  projectFinancials: { super_admin: "view", administrator: "view", manager: "view", standard_user: "none", secretary: "none", technician: "none", read_only: "view", external_accountant: "none" },
};

function expected(level: Level, action: PermissionModuleAction): boolean {
  if (level === "full") return true;
  if (level === "edit") return action === "view" || action === "create" || action === "edit";
  if (level === "view") return action === "view";
  return false;
}

const cases = Object.entries(TABLE).flatMap(([moduleKey, levels]) =>
  APP_ROLES.flatMap((role) => ACTIONS.map((action) => ({ moduleKey, role, action, result: expected(levels[role], action) })))
);

describe("M03 module permission defaults", () => {
  it.each(cases)("$role × $moduleKey × $action → $result", ({ moduleKey, role, action, result }) => {
    expect(hasModuleActionAccess({ role, moduleKey: moduleKey as never, action })).toBe(result);
  });

  it("registers the five modules in the role matrix", () => {
    for (const key of Object.keys(TABLE)) expect(ROLE_MATRIX_MODULES).toContain(key);
  });

  it("registers the businessCenter feature, default on, missing key → on, explicit false kept", () => {
    expect(COMPANY_FEATURE_KEYS).toContain("businessCenter");
    expect(DEFAULT_COMPANY_FEATURE_FLAGS.businessCenter).toBe(true);
    expect(normalizeCompanyFeatureFlags({ expenses: true }).businessCenter).toBe(true);
    expect(normalizeCompanyFeatureFlags({ businessCenter: false }).businessCenter).toBe(false);
  });
});
