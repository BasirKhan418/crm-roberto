/**
 * M06/B3–B4: shared helpers of the materials / requirements / purchase-order routes (route files export only HTTP
 * handlers). The project gate is assertProjectAccess (M06-D6): another company's project, or a project a field-staff
 * user is not on → 404, never 403.
 */
import { NextResponse } from "next/server";

import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { canViewMaterialCost } from "@/lib/materials/cost-access";
import type { ProjectWriteAction } from "@/lib/projects/status";
import { projectReadOnlyResponse } from "@/lib/projects/write-guard";
import { accessibleProjectIds, assertProjectAccess, isFieldStaffRole, type ProjectAccessRow } from "@/lib/projects/access";

export type GrantedAccess = Extract<CompanyRouteAccess, { success: true }>;

export async function projectGate(
  auth: GrantedAccess,
  projectId: string,
  options: { write?: boolean | ProjectWriteAction } = {}
): Promise<{ ok: true; project: ProjectAccessRow; restricted: boolean } | { ok: false; response: NextResponse }> {
  const access = await assertProjectAccess({ companyId: auth.companyObjectId, projectId, userId: auth.user.id, role: auth.user.role });
  if (!access.ok) return { ok: false, response: NextResponse.json({ success: false, message: access.message }, { status: access.status }) };
  // Client report 17 Dec 2026 (I4): a cancelled or closed project is read-only — no new need, reservation,
  // consumption, order or photo. Reading stays possible.
  // Client report 18 Dec 2026 I4: the rule is the shared assertProjectWritable (lib/projects/status.ts).
  if (options.write) {
    const refusal = projectReadOnlyResponse(access.project, options.write === true ? "write" : options.write);
    if (refusal) return { ok: false, response: refusal };
  }
  return { ok: true, project: access.project, restricted: access.restricted };
}

export function forbidden(): NextResponse {
  return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });
}

/** M06-D5: material purchase prices, movement costs, PO money and overview totals. */
export function costVisible(auth: GrantedAccess): Promise<boolean> {
  return canViewMaterialCost(auth);
}

/**
 * Site consumption (M06/B3): materials:edit, OR field staff (technician / standard user, materials:view by default)
 * on a project they are on (the project gate already proved it: `restricted` access is only granted to their
 * projects). Secretaries and read-only users (view only, not field staff) are refused.
 */
export function mayConsume(auth: GrantedAccess, gate: { restricted: boolean }): boolean {
  if (auth.permissions.canEdit) return true;
  return isFieldStaffRole(auth.user.role) && gate.restricted;
}

/**
 * M06/B4: the purchase-order actor of a request: role, purchaseOrders:manage, feature flags (manager notifications) and,
 * for field staff given purchase-order rights by a role override, the projects they may reach (M06-D6).
 */
export async function purchaseOrderActor(auth: GrantedAccess, canManage = auth.permissions.canManage) {
  return {
    userId: auth.user.id,
    role: String(auth.user.role ?? ""),
    canManage,
    featureFlags: auth.company.featureFlags,
    projectIds: await accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role }),
  };
}
