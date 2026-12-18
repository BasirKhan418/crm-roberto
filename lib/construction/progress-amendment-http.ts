/**
 * M07/B3–B4: shared helpers of the progress and amendment routes (route files export only HTTP handlers), and of the
 * public amendment link (class public-token: rate limit per token, no-store headers, sign-route response shape).
 */
import { NextResponse } from "next/server";

import { hashExternalToken } from "@/lib/chat/token";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { createI18nKey } from "@/lib/i18n/messages";
import { assertProjectAccess, type ProjectAccessRow } from "@/lib/projects/access";
import { failureResponse } from "@/lib/projects/http";
import type { ProjectWriteAction } from "@/lib/projects/status";
import { projectReadOnlyResponse } from "@/lib/projects/write-guard";
import { consumeRateLimit } from "@/lib/rate-limit";

export type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** assertProjectAccess (M06-D6: field staff only on their projects) → the project row, or the 404 response. */
/** `write` — client report 18 Dec 2026 I4: no progress, extra work or amendment change on a cancelled / closed project (409). */
export async function constructionProjectGate(
  auth: Granted,
  projectId: string,
  options: { write?: boolean | ProjectWriteAction } = {}
): Promise<{ ok: true; project: ProjectAccessRow } | { ok: false; response: NextResponse }> {
  const access = await assertProjectAccess({ companyId: auth.companyObjectId, projectId, userId: auth.user.id, role: auth.user.role });
  if (!access.ok) return { ok: false, response: NextResponse.json({ success: false, message: access.message }, { status: 404 }) };
  if (options.write) {
    const refusal = projectReadOnlyResponse(access.project, options.write === true ? "write" : options.write);
    if (refusal) return { ok: false, response: refusal };
  }
  return { ok: true, project: access.project };
}

/** Repository failure → response. 400 with a field = validation shape; others carry `code` / `details` when known. */
export function constructionFailure(failure: { status: number; message: string; field?: string; details?: Record<string, unknown> }): NextResponse {
  if (failure.field && failure.status === 400) return failureResponse(failure);
  const code = typeof failure.details?.code === "string" ? failure.details.code : undefined;
  return NextResponse.json(
    { success: false, message: failure.message, ...(failure.field ? { field: failure.field } : {}), ...(code ? { code } : {}), ...(failure.details ? { details: failure.details } : {}) },
    { status: failure.status }
  );
}

export async function financialsOf(auth: Granted): Promise<boolean> {
  return canViewProjectFinancials(auth);
}

/** Who acts on an amendment: amendments:manage + projectFinancials:view (money visibility and writability). */
export async function amendmentActorOf(auth: Granted): Promise<{ userId: string; name: string; canManage: boolean; canViewFinancials: boolean }> {
  return { userId: auth.user.id, name: String(auth.user.name ?? ""), canManage: auth.permissions.canManage, canViewFinancials: await canViewProjectFinancials(auth) };
}

// ── public amendment link (class public-token) ───────────────────────────────

/** 10 requests / minute per token (keyed by the token's hash, also for unknown tokens), M07 §6 B4. */
export const AMENDMENT_TOKEN_RATE_LIMIT = { limit: 10, windowSeconds: 60 } as const;
export const PUBLIC_NO_STORE_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };

export function publicJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: PUBLIC_NO_STORE_HEADERS });
}

export function safeDecodeToken(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? "");
  } catch {
    return "";
  }
}

export async function amendmentTokenRateLimited(token: string): Promise<NextResponse | null> {
  const result = await consumeRateLimit({ key: `amendment:token:${hashExternalToken(token)}`, limit: AMENDMENT_TOKEN_RATE_LIMIT.limit, windowSeconds: AMENDMENT_TOKEN_RATE_LIMIT.windowSeconds });
  if (result.allowed) return null;
  return NextResponse.json(
    { success: false, message: createI18nKey("amendments.public.tooManyRequests"), error: "too_many_requests" },
    { status: 429, headers: { ...PUBLIC_NO_STORE_HEADERS, "Retry-After": String(result.retryAfterSeconds) } }
  );
}

/** Public failure → response (same body keys as app/api/sign/[token]: `error` + an i18n `message`). */
export function publicFailure(failure: { status: number; message: string; error?: string; field?: string; companyName?: string; details?: Record<string, unknown> }): NextResponse {
  const code = typeof failure.details?.code === "string" ? failure.details.code : undefined;
  return publicJson(
    {
      success: false,
      message: failure.message,
      error: failure.error ?? "not_applicable",
      ...(failure.field ? { field: failure.field } : {}),
      ...(failure.companyName ? { companyName: failure.companyName } : {}),
      ...(code ? { code } : {}),
    },
    failure.status
  );
}
