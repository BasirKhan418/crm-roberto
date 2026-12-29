/**
 * M06/F1–F2: what the materials / purchase-order screens offer to the signed-in user (client-safe, from /api/me's role,
 * module permissions and feature flags). The API stays the authority: these flags only hide actions the server would
 * refuse anyway (M06-D5 money rule, B3 consumption rule, B4 purchase-order rights).
 */
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { hasModuleActionAccess } from "@/lib/module-access";
import { normalizeRole, type ModulePermissionsMap } from "@/lib/permissions";

export type UiUser = {
  id?: string | null;
  role?: string | null;
  modulePermissions?: ModulePermissionsMap | null;
  featureFlags?: Partial<CompanyFeatureFlags> | null;
};

const can = (user: UiUser | null | undefined, moduleKey: Parameters<typeof hasModuleActionAccess>[0]["moduleKey"], action: Parameters<typeof hasModuleActionAccess>[0]["action"]) =>
  hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });

/** Field staff reach only their own projects (M06-D6); with materials:view they may record a consumption there (B3). */
export function isFieldStaff(role: string | null | undefined): boolean {
  const normalized = normalizeRole(role);
  return normalized === "technician" || normalized === "standard_user";
}

/**
 * M06-D5 on the client: catalogue:manage OR projectFinancials:view (the latter needs the Business Center, like
 * canViewProjectFinancials). Used only to decide whether a price INPUT is shown; prices are displayed only when the
 * API returned them.
 */
export function canViewMaterialCostUi(user: UiUser | null | undefined): boolean {
  if (can(user, "catalogue", "manage")) return true;
  return user?.featureFlags?.businessCenter !== false && can(user, "projectFinancials", "view");
}

export type MaterialsUiAccess = {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /** Stock adjustments (inventory corrections). */
  canAdjust: boolean;
  canViewCost: boolean;
  /** Reserve / release stock for a requirement (materials:edit). */
  canReserve: boolean;
  /** Site consumption: materials:edit, or field staff (only their projects reach them). */
  canConsume: boolean;
  /** "Create purchase orders for shortages" (purchaseOrders:create). */
  canOrderShortages: boolean;
  /** Links to /purchase-orders/<id> (purchaseOrders:view). */
  canViewPurchaseOrders: boolean;
};

export function materialsUiAccess(user: UiUser | null | undefined): MaterialsUiAccess {
  const construction = user?.featureFlags?.construction === true;
  const view = construction && can(user, "materials", "view");
  const edit = view && can(user, "materials", "edit");
  return {
    canView: view,
    canCreate: view && can(user, "materials", "create"),
    canEdit: edit,
    canDelete: view && can(user, "materials", "delete"),
    canAdjust: view && can(user, "materials", "manage"),
    canViewCost: canViewMaterialCostUi(user),
    canReserve: edit,
    canConsume: edit || (view && isFieldStaff(user?.role)),
    canOrderShortages: construction && can(user, "purchaseOrders", "create"),
    canViewPurchaseOrders: construction && can(user, "purchaseOrders", "view"),
  };
}

export type RequirementStockAction = "reserve" | "release" | "consume";

/**
 * Stock actions offered for one requirement of the project Materials tab. Reserve needs free stock and an uncovered
 * need; Release a reservation; Consume a reservation or free stock. Nothing on a cancelled requirement. The API stays
 * the authority (409 when stock is missing meanwhile).
 */
export function requirementActionsFor(
  requirement: { status: string; requiredQty: number; reservedQty: number; consumedQty: number; available: number },
  access: Pick<MaterialsUiAccess, "canReserve" | "canConsume">
): RequirementStockAction[] {
  if (requirement.status === "cancelled") return [];
  const actions: RequirementStockAction[] = [];
  const need = requirement.requiredQty - requirement.reservedQty - requirement.consumedQty;
  if (access.canReserve && need > 0 && requirement.available > 0) actions.push("reserve");
  if (access.canReserve && requirement.reservedQty > 0) actions.push("release");
  if (access.canConsume && (requirement.reservedQty > 0 || requirement.available > 0)) actions.push("consume");
  return actions;
}

/** UX-22: who may record a delivery (mirror of lib/purchasing/receipt-access.ts): the office, or field staff on their sites. */
export function canReceiveGoodsUi(user: UiUser | null | undefined): boolean {
  if (user?.featureFlags?.construction !== true) return false;
  return can(user, "purchaseOrders", "edit") || (isFieldStaff(user?.role) && can(user, "materials", "view"));
}

export type PurchaseOrdersUiAccess = {
  canView: boolean;
  canCreate: boolean;
  /** Edit a draft, submit, send, record deliveries, cancel (B4: purchaseOrders:edit). */
  canEdit: boolean;
  /** Approve, reject, close short, accept an over-delivery (purchaseOrders:manage). */
  canManage: boolean;
  /** Delete a draft (purchaseOrders:delete). */
  canDelete: boolean;
  canViewCost: boolean;
  /** Delivery-note photo of a receipt (projectMedia:create on the PO's project). */
  canAttachDeliveryNote: boolean;
  /** Project links (projects:view, Business Center). */
  canViewProjects: boolean;
};

export function purchaseOrdersUiAccess(user: UiUser | null | undefined): PurchaseOrdersUiAccess {
  const construction = user?.featureFlags?.construction === true;
  const view = construction && can(user, "purchaseOrders", "view");
  return {
    canView: view,
    canCreate: view && can(user, "purchaseOrders", "create"),
    canEdit: view && can(user, "purchaseOrders", "edit"),
    canManage: view && can(user, "purchaseOrders", "manage"),
    canDelete: view && can(user, "purchaseOrders", "delete"),
    canViewCost: canViewMaterialCostUi(user),
    canAttachDeliveryNote: construction && can(user, "projectMedia", "create"),
    canViewProjects: user?.featureFlags?.businessCenter !== false && can(user, "projects", "view"),
  };
}
