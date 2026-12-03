/**
 * M06/F1–F2: what the materials / purchase-order screens offer per role (lib/materials/ui-access.ts) with the default
 * role matrix (00-GROUND-RULES §4.1): materials full/full/view/view/view/view/–, purchaseOrders full/full/–/view/–/view/–
 * (administrator / manager / standard_user / secretary / technician / read_only / external_accountant), the construction
 * feature gate, the M06-D5 cost rule and the requirement stock actions.
 */
import { describe, expect, it } from "vitest";

import { canViewMaterialCostUi, isFieldStaff, materialsUiAccess, purchaseOrdersUiAccess, requirementActionsFor } from "@/lib/materials/ui-access";
import { canAccessCrmPath } from "@/lib/route-access";

const on = { construction: true, businessCenter: true };
const user = (role: string, featureFlags: Record<string, boolean> = on) => ({ id: "u1", role, modulePermissions: null, featureFlags });

describe("materialsUiAccess (default matrix)", () => {
  it.each([
    ["administrator", true, true, true, true],
    ["manager", true, true, true, true],
    ["standard_user", true, false, false, false],
    ["secretary", true, false, false, false],
    ["technician", true, false, false, false],
    ["read_only", true, false, false, false],
    ["external_accountant", false, false, false, false],
  ])("%s: view %s, create %s, edit %s, adjust %s", (role, view, create, edit, adjust) => {
    const access = materialsUiAccess(user(role));
    expect(access.canView).toBe(view);
    expect(access.canCreate).toBe(create);
    expect(access.canEdit).toBe(edit);
    expect(access.canReserve).toBe(edit);
    expect(access.canAdjust).toBe(adjust);
  });

  it("consume: materials:edit, or field staff (technician, standard user) with view; not secretary / read-only", () => {
    expect(materialsUiAccess(user("manager")).canConsume).toBe(true);
    expect(materialsUiAccess(user("technician")).canConsume).toBe(true);
    expect(materialsUiAccess(user("standard_user")).canConsume).toBe(true);
    expect(materialsUiAccess(user("secretary")).canConsume).toBe(false);
    expect(materialsUiAccess(user("read_only")).canConsume).toBe(false);
  });

  it("construction off (or missing) hides everything", () => {
    for (const flags of [{ construction: false, businessCenter: true }, {}] as Array<Record<string, boolean>>) {
      const access = materialsUiAccess(user("administrator", flags));
      expect(access.canView || access.canCreate || access.canConsume || access.canOrderShortages).toBe(false);
    }
    expect(materialsUiAccess(null).canView).toBe(false);
  });

  it("shortage orders follow purchaseOrders:create", () => {
    expect(materialsUiAccess(user("manager")).canOrderShortages).toBe(true);
    expect(materialsUiAccess(user("secretary")).canOrderShortages).toBe(false);
    expect(materialsUiAccess(user("secretary")).canViewPurchaseOrders).toBe(true);
    expect(materialsUiAccess(user("technician")).canViewPurchaseOrders).toBe(false);
  });

  it("an explicit override wins over the default matrix", () => {
    const overridden = { id: "u1", role: "technician", featureFlags: on, modulePermissions: { materials: { canView: true, canCreate: true, canEdit: true, canDelete: false, canExport: false, canManage: false } } };
    const access = materialsUiAccess(overridden as never);
    expect(access.canCreate).toBe(true);
    expect(access.canReserve).toBe(true);
    expect(access.canAdjust).toBe(false);
  });
});

describe("purchaseOrdersUiAccess (default matrix)", () => {
  it.each([
    ["administrator", true, true, true],
    ["manager", true, true, true],
    ["standard_user", false, false, false],
    ["secretary", true, false, false],
    ["technician", false, false, false],
    ["read_only", true, false, false],
    ["external_accountant", false, false, false],
  ])("%s: view %s, edit %s, manage %s", (role, view, edit, manage) => {
    const access = purchaseOrdersUiAccess(user(role));
    expect(access.canView).toBe(view);
    expect(access.canEdit).toBe(edit);
    expect(access.canManage).toBe(manage);
  });

  it("construction off hides purchase orders", () => {
    expect(purchaseOrdersUiAccess(user("administrator", { construction: false, businessCenter: true })).canView).toBe(false);
  });
});

describe("canViewMaterialCostUi (M06-D5: catalogue:manage OR projectFinancials:view)", () => {
  it("administrator and read-only (projectFinancials:view) see costs; technician and standard user never", () => {
    expect(canViewMaterialCostUi(user("administrator"))).toBe(true);
    expect(canViewMaterialCostUi(user("read_only"))).toBe(true);
    expect(canViewMaterialCostUi(user("technician"))).toBe(false);
    expect(canViewMaterialCostUi(user("standard_user"))).toBe(false);
  });

  it("projectFinancials needs the Business Center", () => {
    expect(canViewMaterialCostUi(user("read_only", { construction: true, businessCenter: false }))).toBe(false);
  });
});

describe("isFieldStaff", () => {
  it("technician and standard user only (an unknown role normalises to standard_user, like the server's isFieldStaffRole)", () => {
    expect(isFieldStaff("technician")).toBe(true);
    expect(isFieldStaff("standard_user")).toBe(true);
    expect(isFieldStaff("manager")).toBe(false);
    expect(isFieldStaff("administrator")).toBe(false);
    expect(isFieldStaff("secretary")).toBe(false);
    expect(isFieldStaff(null)).toBe(true);
  });
});

describe("requirementActionsFor", () => {
  const all = { canReserve: true, canConsume: true };
  const base = { status: "open", requiredQty: 10, reservedQty: 0, consumedQty: 0, available: 5 };

  it("reserve when something is still needed AND free stock exists", () => {
    expect(requirementActionsFor(base, all)).toEqual(["reserve", "consume"]);
    expect(requirementActionsFor({ ...base, available: 0 }, all)).toEqual([]);
    expect(requirementActionsFor({ ...base, reservedQty: 10 }, all)).toEqual(["release", "consume"]);
  });

  it("release only with a reservation; consume with a reservation or free stock", () => {
    expect(requirementActionsFor({ ...base, reservedQty: 4, available: 0 }, all)).toEqual(["release", "consume"]);
    expect(requirementActionsFor({ ...base, reservedQty: 0, available: 0, consumedQty: 2 }, all)).toEqual([]);
  });

  it("nothing on a cancelled requirement; rights filter the actions", () => {
    expect(requirementActionsFor({ ...base, status: "cancelled", reservedQty: 3 }, all)).toEqual([]);
    expect(requirementActionsFor({ ...base, reservedQty: 3 }, { canReserve: false, canConsume: true })).toEqual(["consume"]);
    expect(requirementActionsFor({ ...base, reservedQty: 3 }, { canReserve: false, canConsume: false })).toEqual([]);
  });
});

describe("canAccessCrmPath for the M06 pages (sidebar, proxy, page guards)", () => {
  it.each([
    ["administrator", true, true],
    ["manager", true, true],
    ["standard_user", true, false],
    ["secretary", true, true],
    ["technician", true, false],
    ["read_only", true, true],
    ["external_accountant", false, false],
  ])("%s: /materials %s, /purchase-orders %s", (role, materials, orders) => {
    expect(canAccessCrmPath("/materials", role, null, on)).toBe(materials);
    expect(canAccessCrmPath("/purchase-orders", role, null, on)).toBe(orders);
    expect(canAccessCrmPath("/purchase-orders/abc", role, null, on)).toBe(orders);
  });

  it("construction off or unknown → refused, even for an administrator; similar prefixes untouched", () => {
    for (const flags of [{ construction: false }, {}, null]) {
      expect(canAccessCrmPath("/materials", "administrator", null, flags)).toBe(false);
      expect(canAccessCrmPath("/purchase-orders", "administrator", null, flags)).toBe(false);
    }
    expect(canAccessCrmPath("/materialsx", "technician", null, { construction: false })).toBe(true);
  });
});
