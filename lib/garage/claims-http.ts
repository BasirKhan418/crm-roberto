/**
 * Garage sector, phase 3 (automotive requirements §9): shared gate of the claim routes. projects:<action> with the
 * business centre; the company's trade must use vehicles (else 404). The actor carries the money visibility
 * (projectFinancials:view) and the field-staff restriction (only claims of their repair orders).
 */
import { NextRequest, NextResponse } from "next/server";

import CompanySettings from "@/db/models/CompanySettings";
import type { ClaimActor } from "@/db/repository/insurance-claim";
import { authorizeCompanyRoute, type CompanyRouteAccess } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import type { ClaimVatTreatment } from "@/lib/garage/claims";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { accessibleProjectIds } from "@/lib/projects/access";
import { getClientIp } from "@/utils/api/request";

export type ClaimGranted = Extract<CompanyRouteAccess, { success: true }>;

export async function claimGate(
  request: NextRequest,
  action: "view" | "create" | "edit" | "delete"
): Promise<{ ok: true; auth: ClaimGranted; actor: ClaimActor } | { ok: false; response: NextResponse }> {
  const auth = await authorizeCompanyRoute({ moduleKey: "projects", action, feature: "businessCenter" });
  if (!auth.success) return { ok: false, response: auth.response };
  if (!(await usesVehiclesCompany(auth.companyObjectId))) return { ok: false, response: NextResponse.json({ success: false, message: createI18nKey("garage.claims.errors.notFound") }, { status: 404 }) };
  const [canViewMoney, projectIds] = await Promise.all([
    canViewProjectFinancials(auth),
    accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role }),
  ]);
  return { ok: true, auth, actor: { userId: auth.user.id, canViewMoney, projectIds, ip: getClientIp(request) } };
}

export async function defaultClaimVatTreatment(auth: ClaimGranted): Promise<ClaimVatTreatment> {
  const settings = await CompanySettings.findOne({ companyId: auth.companyObjectId }).select("garage.claimVatTreatment").lean<{ garage?: { claimVatTreatment?: ClaimVatTreatment } } | null>();
  return settings?.garage?.claimVatTreatment ?? "insurer_pays_vat";
}
