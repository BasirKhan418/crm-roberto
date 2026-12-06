import { SESSION_COOKIE_SAME_SITE, shouldUseSecureCookies } from "@/lib/auth-cookie";
import argon2 from "argon2";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";

import { createCompanyOwnerAccount } from "@/db/repository/company";
import { applyIndustryAtWorkspaceSetup, isPublishedTemplateKey } from "@/db/repository/industry-templates";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { signAuthToken } from "@/lib/auth-session";
import { resolveLocaleFromRequest } from "@/lib/i18n/locale";
import { buildValidationError } from "@/utils/api/validation";
import { createWorkspaceSchema } from "@/validators/auth.schema";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const validation = createWorkspaceSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(buildValidationError(validation.error), { status: 400 });
    }

    const requiredBootstrapCode = (process.env.COMPANY_BOOTSTRAP_CODE || "").trim();
    const providedBootstrapCode = (validation.data.bootstrapCode || "").trim();

    if (process.env.NODE_ENV === "production" && !requiredBootstrapCode) {
      return NextResponse.json(
        {
          success: false,
          message: createI18nKey("serverMessages.companyWorkspaceSetupIsNotConfiguredContact"),
        },
        { status: 503 }
      );
    }

    if (requiredBootstrapCode && providedBootstrapCode !== requiredBootstrapCode) {
      return NextResponse.json(
        {
          success: false,
          message: createI18nKey("serverMessages.invalidCompanySetupCodeContactSupportTo"),
        },
        { status: 403 }
      );
    }

    // M09/B6: the chosen industry must be a published template (checked BEFORE the account exists; applying it
    // afterwards can never fail the account creation).
    const industryKey = validation.data.industryKey;
    if (industryKey && !(await isPublishedTemplateKey(industryKey))) {
      const message = createI18nKey("templates.errors.unknownIndustry");
      return NextResponse.json(
        { success: false, message, errors: [{ field: "industryKey", message, code: "custom" }], fieldErrors: { industryKey: [message] }, missingFields: [] },
        { status: 400 }
      );
    }

    const locale = resolveLocaleFromRequest(request, { rawLocale: null });
    const pepper = process.env.PASSWORD_PEPPER || "";
    const passwordHash = await argon2.hash(`${validation.data.password}${pepper}`);

    const result = await createCompanyOwnerAccount({
      companyName: validation.data.companyName,
      ownerName: validation.data.name,
      email: validation.data.email,
      passwordHash,
      locale,
    });

    if (!result.success || !result.user) {
      return NextResponse.json(result, { status: 400 });
    }

    if (industryKey) {
      // Never throws; a failure is logged + AuditLog "template_apply_failed" and the workspace is still created.
      await applyIndustryAtWorkspaceSetup({ companyId: result.user.companyId, userId: String(result.user._id), industryKey, ipAddress: getClientIp(request) });
    }

    const token = signAuthToken(result.user);
    const cookieStore = await cookies();
    cookieStore.set("token", token, {
      httpOnly: true,
      secure: await shouldUseSecureCookies(),
      sameSite: SESSION_COOKIE_SAME_SITE,
      maxAge: 7 * 24 * 60 * 60,
      path: "/",
    });

    return NextResponse.json({
      success: true,
      message: createI18nKey("serverMessages.workspaceCreatedSuccessfully"),
      data: {
        isOnboardingComplete: false,
        redirectTo: "/onboarding",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: unexpectedErrorMessage(error, "Error creating workspace"),
      },
      { status: 500 }
    );
  }
}
