import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";

import { companyIndustry } from "@/lib/industry/company-industry";
import { hiddenModulesForTrade } from "@/lib/industry/modules";
import ConnectDb from "@/db/connectDb";
import CompanySettings from "@/db/models/CompanySettings";
import Account from "@/db/models/Account";
import User from "@/db/models/User";
import { createI18nKey as i18nKey, messageMatchText } from "@/lib/i18n/messages";
import { userMaySeePrices } from "@/lib/financials/access";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import type { ModulePermissionsMap, PermissionModuleKey } from "@/lib/permissions";
import { denyIfCompanyInactive } from "@/lib/company-route-access";
import { loadTerminologySources } from "@/db/repository/industry-templates";
import { flattenTerminology, type TerminologyMap } from "@/lib/terminology-client";
import { moveToAnotherCompany } from "@/lib/session";
import checkMe from "@/utils/middlewares/checkMe";
import ConnectDbForTrial from "@/db/connectDb";
import CompanyRegistration from "@/db/models/CompanyRegistration";
import { hasLinkedEmployee } from "@/db/repository/hr-employee";
import { loadCompanyTrial } from "@/db/repository/trial";
import { trialDaysLeft, trialPhase } from "@/lib/trial/config";

/**
 * Free trial (additive key `user.trial`): phase, end date and days left, for the banner and the "subscribe" prompts.
 * null = the company never had the trial. Never throws.
 */
async function trialFor(companyId: string | null | undefined) {
    if (!companyId) return null;
    try {
        const trial = await loadCompanyTrial(companyId);
        const phase = trialPhase(trial);
        if (phase === "none" || !trial) return null;
        const now = new Date();
        return {
            phase,
            endsAt: new Date(trial.endsAt).toISOString(),
            daysLeft: phase === "active" ? trialDaysLeft(trial.endsAt, now) : 0,
            retentionEndsAt: trial.retentionEndsAt ? new Date(trial.retentionEndsAt).toISOString() : null,
        };
    } catch (error) {
        console.warn("GET /api/me: trial unavailable", { error: error instanceof Error ? error.message : String(error) });
        return null;
    }
}

/** Dashboard blocks of the company's industry, in order (additive key `user.dashboardWidgets`). Never throws. */
async function dashboardWidgetsFor(companyId: string | null | undefined): Promise<string[]> {
    if (!companyId) return [];
    try {
        await ConnectDb();
        const settings = await CompanySettings.findOne({ companyId }).select("dashboardWidgets").lean<{ dashboardWidgets?: Array<{ key: string; order?: number }> } | null>();
        return [...(settings?.dashboardWidgets ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((widget) => widget.key);
    } catch (error) {
        console.warn("GET /api/me: dashboard widgets unavailable", { error: error instanceof Error ? error.message : String(error) });
        return [];
    }
}

/**
 * The company's trade (published IndustryTemplate key; additive key `user.industryKey`): sector examples in forms;
 * and the template's moduleKeys (additive key `user.industryModules`): industry capabilities such as "vehicles" and
 * "fieldService" (lib/industry/modules.ts). Never throws.
 */
async function industryFor(companyId: string | null | undefined): Promise<{ industryKey: string | null; industryModules: string[] }> {
    return companyIndustry(companyId);
}

/** Company details typed at sign-up (/signup), to pre-fill the onboarding form (additive key `user.signupPrefill`). */
async function signupPrefillFor(companyId: string | null | undefined, isOnboardingComplete: boolean | undefined) {
    if (!companyId || isOnboardingComplete) return null;
    try {
        await ConnectDbForTrial();
        const row = await CompanyRegistration.findOne({ companyId, status: "approved" })
            .select("companyName phone vatNumber country")
            .lean<{ companyName?: string; phone?: string | null; vatNumber?: string | null; country?: string | null } | null>();
        return row ? { companyName: row.companyName ?? "", phone: row.phone ?? "", vatNumber: row.vatNumber ?? "", country: row.country ?? "" } : null;
    } catch {
        return null;
    }
}

const CLEAR_SESSION_MESSAGES = new Set([
    i18nKey("auth.invalidToken"),
    i18nKey("auth.sessionExpired"),
    i18nKey("auth.userNotFound"),
    i18nKey("auth.accountSuspended"),
    i18nKey("auth.accountRevoked"),
    i18nKey("auth.accountTemporarilyLocked"),
    i18nKey("auth.externalAccountantPortalOnly"),
]);

/** The open company no longer lets this member in; a reset password is told apart in getSessionAccount. */
const LOST_COMPANY_MESSAGES = new Set([
    i18nKey("auth.userNotFound"),
    i18nKey("auth.accountSuspended"),
    i18nKey("auth.accountRevoked"),
    i18nKey("auth.sessionExpired"),
    i18nKey("auth.externalAccountantPortalOnly"),
]);

function shouldClearSessionCookie(message?: string) {
    if (!message) return false;

    const lowerMessage = messageMatchText(message);
    return (
        CLEAR_SESSION_MESSAGES.has(message) ||
        lowerMessage.includes("invalid session") ||
        lowerMessage.includes("session expired") ||
        lowerMessage.includes("user not found") ||
        lowerMessage.includes("suspended") ||
        lowerMessage.includes("revoked") ||
        lowerMessage.includes("locked") ||
        lowerMessage.includes("portal")
    );
}

/**
 * M09/F1: `user.terminology` (additive key) = CompanySettings.terminology merged with the applied templates
 * (lib/terminology.ts precedence). Never throws: any failure yields an empty map (default labels).
 */
async function terminologyFor(companyId: string | null | undefined): Promise<TerminologyMap> {
    if (!companyId) return {};
    try {
        return flattenTerminology(await loadTerminologySources(companyId));
    } catch (error) {
        console.warn("GET /api/me: terminology unavailable", { error: error instanceof Error ? error.message : String(error) });
        return {};
    }
}

export async function GET(request: NextRequest) {
    try {
        const searchParams = request.nextUrl.searchParams;
        const withUserFetch = searchParams.get("fch") !== null;

        let me = await checkMe(withUserFetch);
        if (!me.success && me.message && LOST_COMPANY_MESSAGES.has(me.message)) {
            // Suspended in / removed from the open company: the person keeps their other companies, without signing in
            // again. The app sees another companyId and reloads (components/workspace-guard.tsx).
            const moved = await moveToAnotherCompany("crm");
            if (moved) me = await checkMe(withUserFetch, moved.token);
        }
        if (!me.success || !me.user) {
            if (shouldClearSessionCookie(me.message)) {
                const cookieStore = await cookies();
                cookieStore.delete("token");
            }

            // A server problem says nothing about the session: 503, never 401 (the app keeps the signed-in user and retries).
            if (me.message === i18nKey("auth.fetchUserError")) {
                return NextResponse.json({ message: me.message, success: false }, { status: 503 });
            }

            const forbiddenStateMessages = new Set([
                i18nKey("auth.accountSuspended"),
                i18nKey("auth.accountRevoked"),
                i18nKey("auth.accountTemporarilyLocked"),
                i18nKey("auth.externalAccountantPortalOnly"),
            ]);
            const lowerMessage = typeof me.message === "string" ? messageMatchText(me.message) : "";
            const isForbiddenState =
                (typeof me.message === "string" && forbiddenStateMessages.has(me.message)) ||
                lowerMessage.includes("suspended") ||
                lowerMessage.includes("revoked") ||
                lowerMessage.includes("locked");
            return NextResponse.json(
                { message: me.message || "Unauthorized", success: false },
                { status: isForbiddenState ? 403 : 401 }
            );
        }

        const moduleKeys: PermissionModuleKey[] = [
            "users",
            "expenses",
            "tickets",
            "invoices",
            "clients",
            "suppliers",
            "catalogue",
            "quotes",
            "notes",
            "financialDashboard",
            "settings",
            "auditTrail",
            "customFields",
            "workflows",
            "projects",
            "tasks",
            "calendar",
            "documents",
            "projectFinancials",
            "tenders",
            "planning",
            "absences",
            "checklists",
            "hr",
            "hrConfidential",
            "hrTime",
            "hrTimeAll",
        ];

        const [modulePermissionEntries, terminology] = await Promise.all([
            Promise.all(
                moduleKeys.map(async (moduleKey) => [
                    moduleKey,
                    await getEffectiveModulePermissions({
                        companyId: me.user?.companyId,
                        role: me.user?.role,
                        moduleKey,
                    }),
                ])
            ),
            terminologyFor(me.user.companyId),
        ]);
        const [trial, dashboardWidgets, signupPrefill, industry, hasEmployeeFile] = await Promise.all([
            trialFor(me.user.companyId),
            dashboardWidgetsFor(me.user.companyId),
            signupPrefillFor(me.user.companyId, (me.user as { isOnboardingComplete?: boolean }).isOnboardingComplete),
            industryFor(me.user.companyId),
            // Human resources (29 Dec 2026): opens « My HR space » in the menu.
            hasLinkedEmployee(me.user.companyId, String((me.user as { id?: string }).id ?? "")),
        ]);
        const modulePermissions = Object.fromEntries(modulePermissionEntries) as ModulePermissionsMap;
        // Client spec 21 Dec 2026 §3.4: « voir les prix » switched off for this user → no project money in the UI either.
        const meId = String((me.user as { id?: string; _id?: unknown }).id ?? (me.user as { _id?: unknown })._id ?? "");
        if (modulePermissions.projectFinancials?.canView && meId && !(await userMaySeePrices(meId))) {
            modulePermissions.projectFinancials = { ...modulePermissions.projectFinancials, canView: false, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false };
        }

        return NextResponse.json({
            message: me.message || i18nKey("serverMessages.userDataFetchedSuccessfully"),
            success: true,
            user: {
                ...me.user,
                // Garage QA report 18 Dec 2026 (G1): a licensed vehicle trade always shows its workshop.
                hiddenModules: hiddenModulesForTrade((me.user as { hiddenModules?: string[] | null }).hiddenModules, industry.industryModules, (me.user as { featureFlags?: { construction?: boolean } | null }).featureFlags?.construction === true),
                modulePermissions,
                terminology,
                trial,
                dashboardWidgets,
                industryKey: industry.industryKey,
                industryModules: industry.industryModules,
                hasEmployeeFile,
                ...(signupPrefill ? { signupPrefill } : {}),
            },
        });
    } catch (error) {
        console.error("GET /api/me failed", error);
        return NextResponse.json(
            { message: i18nKey("auth.fetchUserError"), success: false },
            { status: 500 }
        );
    }
}

export async function PATCH(request: NextRequest) {
    try {
        const me = await checkMe(true);
        if (!me.success || !me.user) {
            return NextResponse.json({ message: me.message || "Unauthorized", success: false }, { status: 401 });
        }

        const inactive = await denyIfCompanyInactive(me.user.companyId);
        if (inactive) return inactive;

        const payload = await request.json().catch(() => null) as { locale?: unknown } | null;
        const nextLocale = payload?.locale;

        if (nextLocale !== "en" && nextLocale !== "fr") {
            return NextResponse.json({ message: i18nKey("serverMessages.invalidLocale"), success: false }, { status: 400 });
        }

        await ConnectDb();
        // The language follows the person, in all their companies.
        await Promise.all([User.updateMany({ email: me.user.email }, { $set: { locale: nextLocale } }), Account.updateOne({ email: me.user.email }, { $set: { locale: nextLocale } })]);

        return NextResponse.json({
            message: i18nKey("serverMessages.localeUpdatedSuccessfully"),
            success: true,
            user: {
                ...me.user,
                locale: nextLocale,
            },
        });
    } catch (error) {
        return NextResponse.json({ message: "Error updating locale" + error, success: false }, { status: 500 });
    }
}