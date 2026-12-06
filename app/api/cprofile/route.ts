import { SESSION_COOKIE_SAME_SITE, shouldUseSecureCookies } from "@/lib/auth-cookie";
import { NextResponse,NextRequest } from "next/server";
import { createCompanyProfileInputSchema, createCompanyProfileSchema, updateCompanyProfileSchema } from "@/validators/cprofile.schema";
import { createCompanyProfile, getCompanyProfileByUserId, updateCompanyProfileByUserId } from "@/db/repository/cprofile";
import { buildValidationError } from "@/utils/api/validation";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import User from "@/db/models/User";
import ConnectDb from "@/db/connectDb";
import { sendWelcomeEmail } from "@/emails/auth/sendWelcomeEmail";
import { cookies } from "next/headers";
import { resolveLocaleFromRequest } from "@/lib/i18n/locale";
import { signAuthToken } from "@/lib/auth-session";
import { getCompanyOwnerAccess } from "@/lib/company-owner-access";
import { createI18nKey } from "@/lib/i18n/messages";

const forbiddenResponse = () =>
    NextResponse.json({ message: createI18nKey("serverMessages.onlyCompanyAdministratorsCanModifyTheCompany"), success: false }, { status: 403 });

export const POST = async (request: NextRequest) => {
    try{
        const data = await request.json() as Record<string, unknown>;
        const locale = resolveLocaleFromRequest(request, {
            rawLocale: typeof data.locale === "string" ? data.locale : null,
        });

        const auth = await authorizeSelfRoute();
        if (!auth.success) return auth.response;
        const me = { user: auth.user };

        const { ownerUserId: profileUserId, canManageCompany: canEdit } = await getCompanyOwnerAccess(me.user);
        if (!canEdit) {
            return forbiddenResponse();
        }

        const parsedInput = createCompanyProfileInputSchema.safeParse(data);
        if (!parsedInput.success) {
            return NextResponse.json(buildValidationError(parsedInput.error), { status: 400 });
        }

        const validatedData = createCompanyProfileSchema.safeParse({ ...parsedInput.data, user: profileUserId });

        if (!validatedData.success) {
            return NextResponse.json(buildValidationError(validatedData.error), { status: 400 });
        }

        const existing = await getCompanyProfileByUserId(auth.tenant, profileUserId);
        const profileExists = existing.success && !!existing.profile;
        const isNotFound = !existing.success && existing.message === createI18nKey("serverMessages.companyProfileNotFound");

        if (!profileExists && !isNotFound) {
            return NextResponse.json({ message: existing.message || createI18nKey("serverMessages.unableToVerifyCompanyProfile"), success: false }, { status: 500 });
        }

        let result;
        if (profileExists) {
            result = await updateCompanyProfileByUserId(auth.tenant, profileUserId, parsedInput.data);
        } else {
            result = await createCompanyProfile(validatedData.data);
        }

        if (!result.success) {
            return NextResponse.json(result, { status: 500 });
        }

        await ConnectDb();
        await User.findByIdAndUpdate(me.user.id, { isOnboardingComplete: true });

        if (!profileExists) {
            await sendWelcomeEmail({ email: me.user.email, name: me.user.name || "User", locale });
        }

        const newToken = signAuthToken({
            id: me.user.id,
            name: me.user.name,
            email: me.user.email,
            locale: me.user.locale,
            isOnboardingComplete: true,
            isEmailVerified: me.user.isEmailVerified,
            role: me.user.role,
            companyId: me.user.companyId,
        });
        const cookieStore = await cookies();
        cookieStore.set("token", newToken, {
            httpOnly: true,
            secure: await shouldUseSecureCookies(),
            sameSite: SESSION_COOKIE_SAME_SITE,
            maxAge: 7 * 24 * 60 * 60,
            path: "/",
        });
        return NextResponse.json(result);
    }
    catch(error){
        return NextResponse.json({ message: "Error creating company profile"+error, success: false });
    }
}

export const GET = async () => {
    try {
        const auth = await authorizeSelfRoute();
        if (!auth.success) return auth.response;
        const me = { user: auth.user };

        const { ownerUserId: profileUserId, canManageCompany: canEdit } = await getCompanyOwnerAccess(me.user);
        const result = await getCompanyProfileByUserId(auth.tenant, profileUserId);
        if (!result.success) {
            return NextResponse.json({ ...result, canEdit }, { status: 404 });
        }

        return NextResponse.json({ ...result, canEdit });
    }
    catch (error) {
        return NextResponse.json({ message: "Error fetching company profile" + error, success: false }, { status: 500 });
    }
}

export const PATCH = async (request: NextRequest) => {
    try {
        const auth = await authorizeSelfRoute();
        if (!auth.success) return auth.response;
        const me = { user: auth.user };

        const { ownerUserId: profileUserId, canManageCompany: canEdit } = await getCompanyOwnerAccess(me.user);
        if (!canEdit) {
            return forbiddenResponse();
        }

        const data = await request.json();
        const sanitizedData = { ...data };
        delete sanitizedData.user;
        delete sanitizedData.logoUrl;
        delete sanitizedData.logoKey;

        const parsedUpdate = updateCompanyProfileSchema.safeParse(sanitizedData);
        if (!parsedUpdate.success) {
            return NextResponse.json(buildValidationError(parsedUpdate.error), { status: 400 });
        }

        const result = await updateCompanyProfileByUserId(auth.tenant, profileUserId, parsedUpdate.data);
        if (!result.success) {
            return NextResponse.json(result, { status: 404 });
        }

        return NextResponse.json(result);
    }
    catch (error) {
        return NextResponse.json({ message: "Error updating company profile" + error, success: false }, { status: 500 });
    }
}