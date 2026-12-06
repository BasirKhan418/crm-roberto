import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { cache } from "react";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import type { RoleMatrixModuleKey } from "@/db/repository/role-matrix";
import { buildUserScopeQuery, getCompanyUserObjectIds } from "@/lib/company-scope";
import type { CompanyFeatureFlags, CompanyFeatureKey } from "@/lib/company-features";
import { configuredFeatureFlags, entitlementContextForCompany, entitlementsSummary, type EntitlementsSummary } from "@/lib/modules/entitlements";
import type { ModulePermissionSet, PermissionModuleAction } from "@/lib/permissions";
import { requireModulePermission } from "@/lib/role-matrix";
import type { TenantScope } from "@/lib/tenant";
import getMe, { type AuthorizedUser } from "@/utils/middlewares/useMe";
import { trialPhase, type TrialState } from "@/lib/trial/config";
import { trialExpiredResponse } from "@/lib/trial/http";

/** The caller's company as loaded once by the authorizer. */
export type AuthorizedCompany = {
  id: string;
  name: string;
  status: "active" | "suspended";
  featureFlags: CompanyFeatureFlags;
};

type Denied = { success: false; response: NextResponse };

type CompanyContext = {
  user: AuthorizedUser;
  /** The session's company (never from request input). */
  companyId: string;
  companyObjectId: mongoose.Types.ObjectId;
  company: AuthorizedCompany;
  /**
   * M09/B2 (additive): the company's resolved entitlements — modules map, limits (maxUsers / storageGb, null =
   * unlimited), hidden module keys (menus only) and the licence summary. `company.featureFlags` is their
   * backward-compatible flag map.
   */
  entitlements: EntitlementsSummary;
  /** Scope for repository calls: pass to companyScopeFilter()/scopedFilter() (lib/tenant.ts). */
  tenant: TenantScope;
};

export type CompanyRouteAccess =
  | Denied
  | (CompanyContext & {
      success: true;
      /** Effective role-matrix permissions of the caller for `moduleKey`. */
      permissions: ModulePermissionSet;
      /**
       * IDs of every user in the caller's company.
       * @deprecated Legacy user-owned scoping. Use `companyId` (records carry companyId since M01).
       */
      companyUserIds: mongoose.Types.ObjectId[];
      /**
       * Builds a filter matching records created by any member of the caller's company.
       * @deprecated Use companyScopeFilter() from lib/tenant.ts with `companyId`.
       */
      scope: (field: string) => Record<string, unknown>;
    });

export type SelfRouteAccess = Denied | (CompanyContext & { success: true });

function deny(status: number, message: string): Denied {
  return { success: false, response: NextResponse.json({ success: false, message }, { status }) };
}

type CompanyRow = {
  _id: mongoose.Types.ObjectId;
  name?: string;
  status?: string;
  deletedAt?: Date | null;
  featureFlags?: Partial<CompanyFeatureFlags>;
  trial?: TrialState;
};

/**
 * Loads the company once per request: React cache() memoizes per server request in Next.js,
 * so several authorizations in the same request share one query. Outside a request scope
 * (scripts, tests) it simply calls through.
 */
const loadCompanyForRequest = cache(async (companyId: string): Promise<CompanyRow | null> => {
  await ConnectDb();
  return Company.findOne({ _id: new mongoose.Types.ObjectId(companyId) })
    .select("name status deletedAt featureFlags trial")
    .lean<CompanyRow | null>();
});

/**
 * M09-D22: the flags a company had configured before its licence ENDED (cancelled after grace / lapsed trial), kept
 * per resolved context for the routes that must stay usable after the end (M09 §4.5 contract: "cancelled, after
 * grace → export allowed", data never held hostage). Suspension is never bypassed (denied before this point).
 */
const flagsBeforeLicenceEnd = new WeakMap<object, CompanyFeatureFlags>();

/** Free trial over (not converted): the workspace is read-only (view / export) until the company subscribes. */
const expiredTrialContexts = new WeakSet<object>();
const READ_ONLY_ACTIONS = new Set<PermissionModuleAction>(["view", "export"]);

/** Shared steps: session → company context → company exists → company active. */
async function resolveCompanyContext(): Promise<Denied | ({ success: true } & CompanyContext)> {
  const me = await getMe(true);
  if (!me.success || !me.user) {
    return deny(401, me.message || "Unauthorized");
  }

  const companyId = me.user.companyId ? String(me.user.companyId) : "";
  if (!companyId || !/^[a-f0-9]{24}$/i.test(companyId)) {
    return deny(400, "Company context missing");
  }

  const company = await loadCompanyForRequest(companyId);
  if (!company || company.deletedAt) {
    return deny(404, "Company not found");
  }

  if ((company.status ?? "active") !== "active") {
    return deny(403, "Company suspended");
  }

  // M09/B2: feature flags from the entitlements (a company without a subscription resolves to its legacy flags).
  const resolved = await entitlementContextForCompany(company);
  if (!resolved) {
    return deny(404, "Company not found");
  }
  if (resolved.entitlements.suspended) {
    // A suspended subscription suspends the company like Company.status (M09 §4.5).
    return deny(403, "Company suspended");
  }

  const companyObjectId = new mongoose.Types.ObjectId(companyId);
  const selfUserIds = mongoose.Types.ObjectId.isValid(me.user.id) ? [new mongoose.Types.ObjectId(me.user.id)] : [];

  const context: { success: true } & CompanyContext = {
    success: true,
    user: me.user,
    companyId,
    companyObjectId,
    // Self scope by default (the caller's own legacy records); authorizeCompanyRoute widens it to all members.
    tenant: { companyId: companyObjectId, companyUserIds: selfUserIds },
    company: {
      id: companyId,
      name: company.name ?? "",
      status: "active",
      featureFlags: resolved.entitlements.featureFlags,
    },
    entitlements: entitlementsSummary(resolved.entitlements),
  };
  if (resolved.entitlements.expired) {
    const configured = configuredFeatureFlags(resolved.inputs);
    if (configured) flagsBeforeLicenceEnd.set(context, configured);
  }
  if (trialPhase(company.trial) === "expired") expiredTrialContexts.add(context);
  return context;
}

/**
 * Shared authorizer for every company API route (00-GROUND-RULES.md §2):
 * auth (401) → company context (400) → company exists (404) → company active (403 "Company suspended")
 * → feature entitlement when `feature` is given (403 "Feature disabled") → role-matrix permission (403).
 * The company is loaded once. Always use the returned `companyId`; never read it from the request.
 */
export async function authorizeCompanyRoute(params: {
  moduleKey: RoleMatrixModuleKey;
  action: PermissionModuleAction;
  feature?: CompanyFeatureKey;
  /**
   * M09-D22 (read-only export routes only): after the licence ENDED the route is checked against the flags the
   * company had configured, so its data stays exportable (M09 §4.5). Never set on a write route.
   */
  allowAfterLicenceEnd?: boolean;
}): Promise<CompanyRouteAccess> {
  const context = await resolveCompanyContext();
  if (!context.success) return context;

  // Expired free trial: restricted, never deleted. Reads and exports keep working on the trial's modules; any
  // change answers 402 TRIAL_EXPIRED (the CRM opens the "subscribe" dialog).
  const trialExpired = expiredTrialContexts.has(context);
  if (trialExpired && !READ_ONLY_ACTIONS.has(params.action)) {
    return { success: false, response: trialExpiredResponse() };
  }

  const featureFlags =
    (params.allowAfterLicenceEnd || (trialExpired && READ_ONLY_ACTIONS.has(params.action)) ? flagsBeforeLicenceEnd.get(context) : undefined) ?? context.company.featureFlags;

  if (params.feature && !featureFlags[params.feature]) {
    return deny(403, "Feature disabled");
  }

  const permission = await requireModulePermission({
    companyId: context.companyId,
    role: context.user.role,
    moduleKey: params.moduleKey,
    action: params.action,
    featureFlags,
  });
  if (!permission.success) {
    return deny(permission.status, permission.message);
  }

  const companyUserIds = await getCompanyUserObjectIds({ companyId: context.companyId, fallbackUserId: context.user.id });

  return {
    ...context,
    tenant: { companyId: context.companyObjectId, companyUserIds },
    permissions: permission.permissions,
    companyUserIds,
    scope: (field: string) => buildUserScopeQuery(field, companyUserIds),
  };
}

/**
 * Authorizer for "self" routes: the caller's own data every role may access (own notifications,
 * own activity feed, own preferences). Auth (401) → company context (400) → company exists (404)
 * → company active (403). No module permission. Route class stays as classified (company / company-self).
 */
export async function authorizeSelfRoute(): Promise<SelfRouteAccess> {
  return resolveCompanyContext();
}

/**
 * M01/B7: for self routes that also serve users who have no company yet (onboarding guide, change
 * password, locale): returns the denial response when the caller's company is deleted (404) or not
 * active (403 "Company suspended"); null when the company is active or the caller has no company.
 */
export async function denyIfCompanyInactive(companyId: string | null | undefined): Promise<NextResponse | null> {
  const id = companyId ? String(companyId) : "";
  if (!id || !/^[a-f0-9]{24}$/i.test(id)) return null;
  const company = await loadCompanyForRequest(id);
  if (!company || company.deletedAt) return deny(404, "Company not found").response;
  if ((company.status ?? "active") !== "active") return deny(403, "Company suspended").response;
  return null;
}
