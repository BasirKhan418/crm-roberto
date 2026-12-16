/**
 * Garage sector, phase 4 (automotive requirements §12): shared gate of the tyre routes. Same rights as vehicles
 * (clients module: view to read, edit to change, delete to delete); the company's trade must use vehicles (else 404).
 */
import { NextResponse } from "next/server";

import { authorizeCompanyRoute, type CompanyRouteAccess } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";

export type TyreGranted = Extract<CompanyRouteAccess, { success: true }>;

export async function tyreGate(action: "view" | "edit" | "delete"): Promise<{ ok: true; auth: TyreGranted } | { ok: false; response: NextResponse }> {
  const auth = await authorizeCompanyRoute({ moduleKey: "clients", action });
  if (!auth.success) return { ok: false, response: auth.response };
  if (!(await usesVehiclesCompany(auth.companyObjectId))) return { ok: false, response: NextResponse.json({ success: false, message: createI18nKey("garage.tyres.errors.notFound") }, { status: 404 }) };
  return { ok: true, auth };
}
