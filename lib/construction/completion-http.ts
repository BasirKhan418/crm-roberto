/**
 * M07/B6: shared helpers of the completion-report routes (route files export only HTTP handlers).
 *
 * Internal routes: authorizeCompanyRoute({ moduleKey: "completion", feature: "construction" }) + assertProjectAccess
 * (M06-D6: a technician / standard user not on the project gets 404).
 *
 * Who may have a report signed ON SITE (M07/B6 decision): completion:edit AND (completion:manage — managers and
 * administrators — OR a member of the project's field team as defined by lib/projects/access.ts for field staff:
 * the supervisor, a default team member, or a user with a ProjectAssignment ending at most 7 days ago). Field staff
 * already pass that membership test in assertProjectAccess; any other role with completion:edit through a role-matrix
 * override (e.g. a secretary) is checked against the same membership rule, otherwise 403 completion.signNotAllowed.
 *
 * Public routes (/api/public/completion/[token]/*): no session is read; 20 requests / minute per token (keyed by the
 * token's hash, unknown tokens included) and 30 sign/refuse POSTs / minute per IP; the company comes only from the
 * report found by the token hash (404 unknown / suspended / feature off).
 */
import { NextRequest, NextResponse } from "next/server";

import { resolveCompletionToken, type CompletionActor, type PublicCompletionContext } from "@/db/repository/completion-report";
import { hashExternalToken } from "@/lib/chat/token";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { createI18nKey } from "@/lib/i18n/messages";
import { assertProjectAccess, type ProjectAccessRow } from "@/lib/projects/access";
import { failureResponse } from "@/lib/projects/http";
import type { ProjectWriteAction } from "@/lib/projects/status";
import { projectReadOnlyResponse } from "@/lib/projects/write-guard";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/utils/api/request";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

export const COMPLETION_MODULE = "completion" as const;
export const COMPLETION_PUBLIC_TOKEN_RATE_LIMIT = { limit: 20, windowSeconds: 60 } as const;
export const COMPLETION_PUBLIC_POST_IP_RATE_LIMIT = { limit: 30, windowSeconds: 60 } as const;

/**
 * `write` — client report 18 Dec 2026 I4: the completion report (reception, its reservations, their lifting and the
 * signatures) is the "reservation" action: possible on a closed project, refused on a cancelled one (409).
 */
export async function completionGate(
  auth: Granted,
  projectId: string,
  options: { write?: boolean | ProjectWriteAction } = {}
): Promise<{ ok: true; project: ProjectAccessRow; restricted: boolean } | { ok: false; response: NextResponse }> {
  const access = await assertProjectAccess({ companyId: auth.companyObjectId, projectId, userId: auth.user.id, role: auth.user.role });
  if (!access.ok) return { ok: false, response: NextResponse.json({ success: false, message: access.message }, { status: 404 }) };
  if (options.write) {
    const refusal = projectReadOnlyResponse(access.project, options.write === true ? "reservation" : options.write);
    if (refusal) return { ok: false, response: refusal };
  }
  return { ok: true, project: access.project, restricted: access.restricted };
}

export async function completionActorOf(auth: Granted, request: NextRequest): Promise<CompletionActor> {
  return {
    userId: auth.user.id,
    name: String(auth.user.name ?? ""),
    locale: auth.user.locale === "en" ? "en" : "fr",
    canManage: auth.permissions.canManage,
    canViewMoney: await canViewProjectFinancials(auth),
    ip: getClientIp(request),
    userAgent: request.headers.get("user-agent"),
  };
}

/** See the file header: manager, or a member of the project's field team. */
export async function canSignOnsite(auth: Granted, project: ProjectAccessRow, restricted: boolean): Promise<boolean> {
  if (auth.permissions.canManage || restricted) return true;
  const membership = await assertProjectAccess({ companyId: auth.companyObjectId, projectId: project._id, userId: auth.user.id, role: "technician" });
  return membership.ok;
}

export function forbidden(key: string): NextResponse {
  return NextResponse.json({ success: false, message: createI18nKey(key) }, { status: 403 });
}

// ── public ───────────────────────────────────────────────────────────────────

export const COMPLETION_PUBLIC_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };

export function publicJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: COMPLETION_PUBLIC_HEADERS });
}

export function publicFailure(failure: { status: number; message: string; field?: string; state?: string }): NextResponse {
  if (failure.status === 400 && failure.field) {
    const response = failureResponse(failure);
    for (const [key, value] of Object.entries(COMPLETION_PUBLIC_HEADERS)) response.headers.set(key, value);
    return response;
  }
  return publicJson({ success: false, message: failure.message, ...(failure.state ? { state: failure.state } : {}) }, failure.status);
}

const notFound = () => publicJson({ success: false, message: createI18nKey("completion.public.notFound") }, 404);

function tooManyRequests(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { success: false, message: createI18nKey("completion.public.tooManyRequests") },
    { status: 429, headers: { ...COMPLETION_PUBLIC_HEADERS, "Retry-After": String(retryAfterSeconds) } }
  );
}

function safeDecode(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? "");
  } catch {
    return "";
  }
}

export async function completionPublicGuard(request: NextRequest, rawToken: string, options: { post?: boolean } = {}): Promise<{ ok: true; ctx: PublicCompletionContext } | { ok: false; response: NextResponse }> {
  const token = safeDecode(rawToken);
  const perToken = await consumeRateLimit({ key: `completion:token:${hashExternalToken(token)}`, ...COMPLETION_PUBLIC_TOKEN_RATE_LIMIT });
  if (!perToken.allowed) return { ok: false, response: tooManyRequests(perToken.retryAfterSeconds) };
  if (options.post) {
    const ip = getClientIp(request) ?? "unknown";
    const perIp = await consumeRateLimit({ key: `completion:post-ip:${ip}`, ...COMPLETION_PUBLIC_POST_IP_RATE_LIMIT });
    if (!perIp.allowed) return { ok: false, response: tooManyRequests(perIp.retryAfterSeconds) };
  }
  const ctx = await resolveCompletionToken(token);
  if (!ctx) return { ok: false, response: notFound() };
  return { ok: true, ctx };
}
