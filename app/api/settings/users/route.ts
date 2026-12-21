import { NextRequest, NextResponse } from "next/server";

import { canSignIn, ensureAccount } from "@/db/repository/accounts";
import {
  createCompanyInvitation,
  getCompanyInvitationBranding,
  listCompanyUsers,
  updateCompanyUser,
} from "@/db/repository/company";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import {
  inviteUserSchema,
  updateCompanyUserSchema,
} from "@/validators/invitation.schema";
import { buildValidationError } from "@/utils/api/validation";
import { checkActivationUserLimit, checkInvitationUserLimit, userLimitResponse } from "@/db/repository/user-limit";
import { requireModulePermission } from "@/lib/role-matrix";
import { sendInvitationEmail } from "@/emails/auth/sendInvitationEmail";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { resolveLocaleFromRequest } from "@/lib/i18n/locale";
import { createConnectionLog } from "@/db/repository/connection-log";
import { getClientIp } from "@/utils/api/request";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";

function getAppBaseUrl(request: NextRequest) {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/$/, "");
  return request.nextUrl.origin;
}

export async function GET() {
  try {
    // M01/B7: session + company context + active company (403 "Company suspended").
    const auth = await authorizeSelfRoute();
    if (!auth.success) {
      if (auth.response.status === 400) {
        return NextResponse.json(
          { success: false, message: i18nKey("users.companyContextMissing") },
          { status: 400 }
        );
      }
      return auth.response;
    }
    const me = { user: { ...auth.user, companyId: auth.companyId } };

    const permission = await requireModulePermission({ companyId: me.user.companyId, role: me.user.role, moduleKey: "users", action: "view" });
    if (!permission.success) {
      const message =
        permission.message === "Forbidden" ? i18nKey("users.forbidden") : permission.message;
      return NextResponse.json({ success: false, message }, { status: 403 });
    }

    const result = await listCompanyUsers(me.user.companyId);
    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    // M03/B6: hourlyCostRate is company-internal cost; only projectFinancials:view callers receive it.
    const canViewCost = await canViewProjectFinancials(auth);
    const users = result.users.map((user) =>
      stripFinancials(
        "user",
        {
          ...user,
          _id: String(user._id),
          companyId: undefined,
          hourlyCostRate: (user as { hourlyCostRate?: number | null }).hourlyCostRate ?? null,
          // Client spec 21 Dec 2026 §3.4: the « voir les prix » switch (null = the role decides).
          canSeePrices: (user as { canSeePrices?: boolean | null }).canSeePrices ?? null,
          createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null,
          lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt).toISOString() : null,
          accessRevokedAt: user.accessRevokedAt ? new Date(user.accessRevokedAt).toISOString() : null,
        },
        canViewCost
      )
    );

    return NextResponse.json({ success: true, users }, { status: 200 });
  } catch (error) {
    console.error("GET /api/settings/users failed", error);
    return NextResponse.json(
      { success: false, message: i18nKey("users.fetchUsersError") },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    // M01/B7: session + company context + active company (403 "Company suspended").
    const auth = await authorizeSelfRoute();
    if (!auth.success) {
      if (auth.response.status === 400) {
        return NextResponse.json(
          { success: false, message: i18nKey("users.companyContextMissing") },
          { status: 400 }
        );
      }
      return auth.response;
    }
    const me = { user: { ...auth.user, companyId: auth.companyId } };

    const permission = await requireModulePermission({ companyId: me.user.companyId, role: me.user.role, moduleKey: "users", action: "create" });
    if (!permission.success) {
      const message =
        permission.message === "Forbidden" ? i18nKey("users.forbidden") : permission.message;
      return NextResponse.json({ success: false, message }, { status: 403 });
    }

    const body = await request.json();
    const validation = inviteUserSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(buildValidationError(validation.error), { status: 400 });
    }

    // M09/B2: plan user limit (active users + pending invitations) → 409.
    const seat = await checkInvitationUserLimit({ companyId: me.user.companyId, email: validation.data.email });
    if (!seat.allowed) return userLimitResponse(seat);

    const result = await createCompanyInvitation({
      companyId: me.user.companyId,
      invitedByUserId: me.user.id,
      email: validation.data.email,
      role: validation.data.role,
      name: validation.data.name,
    });

    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    if (!result.token) {
      return NextResponse.json(
        { success: false, message: i18nKey("users.invitationTokenGenerationFailed") },
        { status: 500 }
      );
    }

    const baseUrl = getAppBaseUrl(request);
    const invitationUrl = `${baseUrl}/signup?invitationToken=${encodeURIComponent(result.token)}`;
    const locale = resolveLocaleFromRequest(request, {
      rawLocale: me.user.locale || null,
    });
    const brandingResult = await getCompanyInvitationBranding(me.user.companyId);
    const branding = brandingResult.success ? brandingResult.branding : null;

    // Told to the invited person only (in the email), never in this response to the inviting company.
    const hasAccount = canSignIn(await ensureAccount(validation.data.email));
    const emailDelivery = await sendInvitationEmail({
      email: validation.data.email,
      invitationUrl,
      invitedByName: me.user.name,
      inviteeName: validation.data.name,
      role: validation.data.role,
      expiresAt: result.invitationExpiresAt,
      companyName: branding?.companyName || undefined,
      companyLogoUrl: branding?.logoUrl || undefined,
      locale,
      hasAccount,
    });

    const responseMessage = emailDelivery.success
      ? i18nKey("users.invitationCreatedAndEmailSent")
      : i18nKey("users.invitationCreatedEmailFailed");

    return NextResponse.json({
      success: true,
      message: responseMessage,
      data: {
        userId: result.userId,
        invitationExpiresAt: result.invitationExpiresAt,
        invitationUrl,
        emailDelivery: {
          success: emailDelivery.success,
          message: emailDelivery.message,
        },
      },
    });
  } catch (error) {
    console.error("POST /api/settings/users failed", error);
    return NextResponse.json(
      { success: false, message: i18nKey("users.inviteUserError") },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    // M01/B7: session + company context + active company (403 "Company suspended").
    const auth = await authorizeSelfRoute();
    if (!auth.success) {
      if (auth.response.status === 400) {
        return NextResponse.json(
          { success: false, message: i18nKey("users.companyContextMissing") },
          { status: 400 }
        );
      }
      return auth.response;
    }
    const me = { user: { ...auth.user, companyId: auth.companyId } };

    const body = await request.json();
    const validation = updateCompanyUserSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(buildValidationError(validation.error), { status: 400 });
    }

    const actionPermission = await requireModulePermission({
      companyId: me.user.companyId,
      role: me.user.role,
      moduleKey: "users",
      action: validation.data.role ? "edit" : "delete",
    });

    if (!actionPermission.success) {
      const message =
        actionPermission.message === "Forbidden" ? i18nKey("users.forbidden") : actionPermission.message;
      return NextResponse.json({ success: false, message }, { status: 403 });
    }

    if (validation.data.userId === me.user.id) {
      return NextResponse.json(
        {
          success: false,
          message: i18nKey("users.cannotSelfManage"),
        },
        { status: 400 }
      );
    }

    const usersResult = await listCompanyUsers(me.user.companyId);
    if (!usersResult.success) {
      return NextResponse.json(usersResult, { status: 400 });
    }

    const target = usersResult.users.find((user) => String(user._id) === validation.data.userId);
    if (!target) {
      return NextResponse.json(
        { success: false, message: i18nKey("users.userNotFound") },
        { status: 404 }
      );
    }

    // M09/B2: reactivating a suspended user or restoring a revoked invitation takes a seat → 409 beyond the limit.
    const seat = await checkActivationUserLimit({
      userId: validation.data.userId,
      companyId: me.user.companyId,
      accountStatus: validation.data.account_status,
      restoreInvitation: validation.data.revokeAccess === false,
    });
    if (!seat.allowed) return userLimitResponse(seat);

    const result = await updateCompanyUser({
      companyId: me.user.companyId,
      userId: validation.data.userId,
      role: validation.data.role,
      account_status: validation.data.account_status,
      revokeAccess: validation.data.revokeAccess,
    });

    if (result.success && validation.data.revokeAccess) {
      void createConnectionLog({
        userId: validation.data.userId,
        companyId: me.user.companyId,
        role: target.role,
        eventType: 'revoke_access',
        ipAddress: getClientIp(request),
        userAgent: request.headers.get('user-agent'),
      });
    }

    if (result.success && validation.data.account_status === 'suspended') {
      void createConnectionLog({
        userId: validation.data.userId,
        companyId: me.user.companyId,
        role: target.role,
        eventType: 'force_logout',
        ipAddress: getClientIp(request),
        userAgent: request.headers.get('user-agent'),
      });
    }

    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  } catch (error) {
    console.error("PATCH /api/settings/users failed", error);
    return NextResponse.json(
      { success: false, message: i18nKey("users.updateUserError") },
      { status: 500 }
    );
  }
}
