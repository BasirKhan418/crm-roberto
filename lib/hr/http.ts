/**
 * Human resources (29 Dec 2026): who may do what. Employee files need hr:<action>; health, accidents, ID numbers and
 * private files need hrConfidential:<action> on top. Working hours need hrTime:<action>, and reach the caller's own team
 * unless they also have hrTimeAll:view. The self routes find the caller's own file from the session only:
 * they never take an employee id. Server-only.
 */
import { NextResponse } from "next/server";

import { findOwnEmployee, type OwnEmployee } from "@/db/repository/hr-employee";
import { teamEmployeeIds } from "@/db/repository/hr-team";
import type { StaffScope } from "@/db/repository/hr-time";
import { authorizeCompanyRoute, authorizeSelfRoute, type CompanyRouteAccess, type SelfRouteAccess } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import type { PermissionModuleAction } from "@/lib/permissions";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

type Granted = Extract<CompanyRouteAccess, { success: true }>;
type Denied = Extract<CompanyRouteAccess, { success: false }>;
type SelfGranted = Extract<SelfRouteAccess, { success: true }>;

/** The employees whose hours the caller may see and correct: null = the whole company. */
async function staffScope(auth: Granted): Promise<StaffScope> {
  const all = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: "hrTimeAll", featureFlags: auth.company.featureFlags });
  return all.canView ? null : teamEmployeeIds(auth.companyObjectId, auth.user.id);
}

export async function authorizeHr(action: PermissionModuleAction): Promise<Denied | (Granted & { confidential: { view: boolean; edit: boolean }; time: { view: boolean; scope: StaffScope } })> {
  const auth = await authorizeCompanyRoute({ moduleKey: "hr", action, feature: "businessCenter" });
  if (!auth.success) return auth;
  const confidential = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: "hrConfidential", featureFlags: auth.company.featureFlags });
  const time = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: "hrTime", featureFlags: auth.company.featureFlags });
  return { ...auth, confidential: { view: confidential.canView, edit: confidential.canEdit }, time: { view: time.canView, scope: time.canView ? await staffScope(auth) : [] } };
}

/** Health and accidents: hr:view AND hrConfidential:<action>. */
export async function authorizeHrConfidential(action: PermissionModuleAction): Promise<CompanyRouteAccess> {
  const base = await authorizeCompanyRoute({ moduleKey: "hr", action: "view", feature: "businessCenter" });
  return base.success ? authorizeCompanyRoute({ moduleKey: "hrConfidential", action, feature: "businessCenter" }) : base;
}

/** Working hours of the staff (clock-ins, timesheets): administrators for everyone, managers for their team by default. */
export async function authorizeHrTime(action: PermissionModuleAction): Promise<Denied | (Granted & { staff: StaffScope })> {
  const auth = await authorizeCompanyRoute({ moduleKey: "hrTime", action, feature: "businessCenter" });
  return auth.success ? { ...auth, staff: await staffScope(auth) } : auth;
}

export async function authorizeOwnFile(): Promise<Denied | (SelfGranted & { employee: OwnEmployee })> {
  const auth = await authorizeSelfRoute();
  if (!auth.success) return auth;
  if (!auth.company.featureFlags.businessCenter) return { success: false, response: NextResponse.json({ success: false, message: "Feature disabled" }, { status: 403 }) };
  const employee = await findOwnEmployee(auth.companyObjectId, auth.user.id);
  if (!employee) return { success: false, response: NextResponse.json({ success: false, message: createI18nKey("hr.errors.noOwnFile") }, { status: 404 }) };
  return { ...auth, employee };
}
