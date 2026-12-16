import { NextRequest, NextResponse } from "next/server";

import CompanySettings from "@/db/models/CompanySettings";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { defaultClaimVatTreatment } from "@/lib/garage/claims-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimSettingsSchema } from "@/validators/insurance-claim.schema";

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("garage.claims.errors.notFound") }, { status: 404 });

/**
 * Garages (automotive requirements §9, §15): claim settings. The default VAT treatment of the insurer share, offered
 * on new claims and changeable per claim (to be validated with the garage's accountant).
 * GET (projects:view): the claim form reads it. PUT (settings:manage): Settings → Workshop.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return notFound();
    return NextResponse.json({ success: true, settings: { vatTreatment: await defaultClaimVatTreatment(auth) } });
  } catch (error) {
    return internalError("GET /api/claims/settings", error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return notFound();
    const parsed = claimSettingsSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    await CompanySettings.updateOne(
      { companyId: auth.companyObjectId },
      { $set: { "garage.claimVatTreatment": parsed.data.vatTreatment, updatedBy: auth.user.id } },
      { upsert: true }
    );
    return NextResponse.json({ success: true, settings: { vatTreatment: parsed.data.vatTreatment } });
  } catch (error) {
    return internalError("PUT /api/claims/settings", error);
  }
}
