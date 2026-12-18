/**
 * Garage sector (automotive requirements §6): shared gate of the reception-report routes. projects:<action> with the
 * business centre; the company's trade must use vehicles (else 404); the project must be visible to the user
 * (lib/projects/access.ts: field staff only on their repair orders, else 404).
 */
import { NextRequest, NextResponse } from "next/server";

import type { ReceptionActor, ReceptionProject } from "@/db/repository/vehicle-reception";
import { authorizeCompanyRoute, type CompanyRouteAccess } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectReadOnlyResponse } from "@/lib/projects/write-guard";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { assertProjectAccess } from "@/lib/projects/access";
import { getClientIp } from "@/utils/api/request";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

export async function receptionGate(
  projectId: string,
  action: "view" | "edit"
): Promise<{ ok: true; auth: Granted; project: ReceptionProject } | { ok: false; response: NextResponse }> {
  const auth = await authorizeCompanyRoute({ moduleKey: "projects", action, feature: "businessCenter" });
  if (!auth.success) return { ok: false, response: auth.response };
  const notFound = () => NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
  if (!(await usesVehiclesCompany(auth.companyObjectId))) return { ok: false, response: notFound() };
  const access = await assertProjectAccess({ companyId: auth.companyObjectId, projectId, userId: auth.user.id, role: auth.user.role });
  if (!access.ok) return { ok: false, response: notFound() };
  // Client report 18 Dec 2026 I4: the reception report of a cancelled or closed repair order is read-only.
  const readOnly = action === "edit" ? projectReadOnlyResponse(access.project) : null;
  if (readOnly) return { ok: false, response: readOnly };
  return { ok: true, auth, project: access.project as ReceptionProject };
}

export function receptionActorOf(auth: Granted, request: NextRequest): ReceptionActor {
  return {
    userId: auth.user.id,
    role: String(auth.user.role ?? ""),
    locale: auth.user.locale === "en" ? "en" : "fr",
    ip: getClientIp(request),
    userAgent: request.headers.get("user-agent"),
  };
}
