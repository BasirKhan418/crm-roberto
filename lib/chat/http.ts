/**
 * M06/B6: shared helpers of the project chat routes (internal, class `company`) and of the public external portal
 * (class `public-token`). Route files only export handlers; everything else lives here.
 */
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import { resolveExternalToken, touchParticipantLastSeen, type ExternalContext } from "@/db/repository/external-participant";
import { findVisibleThread, type ChatAccess, type ThreadRow } from "@/db/repository/project-thread";
import { EXTERNAL_POST_IP_RATE_LIMIT, EXTERNAL_TOKEN_RATE_LIMIT } from "@/lib/chat/constants";
import { hashExternalToken } from "@/lib/chat/token";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { assertProjectAccess, type ProjectAccessRow } from "@/lib/projects/access";
import { failureResponse } from "@/lib/projects/http";
import type { ProjectWriteAction } from "@/lib/projects/status";
import { projectReadOnlyResponse, projectWriteFailure } from "@/lib/projects/write-guard";
import { consumeRateLimit } from "@/lib/rate-limit";
import type { CompanyQuotas } from "@/lib/media/constants";
import { getCompanyQuotas, quotaExceededResponse, type QuotaExceededError } from "@/lib/usage/quotas";
import { getClientIp } from "@/utils/api/request";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** Every M06 chat route: projectChat permission + construction feature (00-GROUND-RULES §4.1). */
export const CHAT_MODULE = "projectChat" as const;

export function chatAccessOf(auth: Granted): ChatAccess {
  return {
    userId: auth.user.id,
    role: String(auth.user.role ?? ""),
    name: String(auth.user.name ?? ""),
    canView: auth.permissions.canView,
    canCreate: auth.permissions.canCreate,
    canEdit: auth.permissions.canEdit,
    canManage: auth.permissions.canManage,
  };
}

/** assertProjectAccess (M06-D6) → the project row, or the 404 response. */
/** `write` — client report 18 Dec 2026 I4: a cancelled or closed project takes no new thread, message or guest (409). */
export async function projectGate(
  auth: Granted,
  projectId: string,
  options: { write?: boolean | ProjectWriteAction } = {}
): Promise<{ ok: true; project: ProjectAccessRow } | { ok: false; response: NextResponse }> {
  const access = await assertProjectAccess({ companyId: auth.companyId, projectId, userId: auth.user.id, role: auth.user.role });
  if (!access.ok) return { ok: false, response: NextResponse.json({ success: false, message: access.message }, { status: access.status }) };
  if (options.write) {
    const refusal = projectReadOnlyResponse(access.project, options.write === true ? "write" : options.write);
    if (refusal) return { ok: false, response: refusal };
  }
  return { ok: true, project: access.project };
}

/** Project gate + visible thread (M06-D10) → 404 otherwise (another company's or a hidden thread looks unknown). */
export async function threadGate(
  auth: Granted,
  projectId: string,
  threadId: string,
  options: { write?: boolean | ProjectWriteAction } = {}
): Promise<{ ok: true; project: ProjectAccessRow; thread: ThreadRow } | { ok: false; response: NextResponse }> {
  const gate = await projectGate(auth, projectId, options);
  if (!gate.ok) return gate;
  const thread = await findVisibleThread({ companyId: auth.companyObjectId, projectId: gate.project._id, threadId, access: chatAccessOf(auth) });
  if (!thread) return { ok: false, response: NextResponse.json({ success: false, message: createI18nKey("projectChat.threadNotFound") }, { status: 404 }) };
  return { ok: true, project: gate.project, thread };
}

export type ChatCompany = { name: string; ownerUserId: mongoose.Types.ObjectId | null; featureFlags: CompanyFeatureFlags; quotas: CompanyQuotas };

/** Company data a new message needs (paid options, quotas, owner locale for external emails). */
export async function chatCompanyOf(companyId: mongoose.Types.ObjectId, featureFlags: CompanyFeatureFlags): Promise<ChatCompany> {
  await ConnectDb();
  const [row, quotas] = await Promise.all([
    Company.findOne({ _id: companyId }).select("name ownerUserId").lean<{ name?: string; ownerUserId?: mongoose.Types.ObjectId | null } | null>(),
    getCompanyQuotas(companyId),
  ]);
  return { name: row?.name ?? "", ownerUserId: row?.ownerUserId ?? null, featureFlags, quotas };
}

/** Repository failure → response (402 quota body when the failure carries a QuotaExceededError). */
export function chatFailure(failure: { status: number; message: string; field?: string; quotaError?: QuotaExceededError }): NextResponse {
  if (failure.status === 402 && failure.quotaError) return quotaExceededResponse(failure.quotaError);
  return failureResponse(failure);
}

// ── public external portal ───────────────────────────────────────────────────

export const EXTERNAL_NO_STORE_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };

/** Neutral 404 for every invalid / expired / revoked / unknown link (never says which). */
export function externalNotFound(): NextResponse {
  return NextResponse.json({ success: false, message: createI18nKey("external.linkInvalid") }, { status: 404, headers: EXTERNAL_NO_STORE_HEADERS });
}

export function externalJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: EXTERNAL_NO_STORE_HEADERS });
}

function tooManyRequests(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { success: false, message: createI18nKey("external.tooManyRequests") },
    { status: 429, headers: { ...EXTERNAL_NO_STORE_HEADERS, "Retry-After": String(retryAfterSeconds) } }
  );
}

/**
 * Every public route: 60 requests / minute per token (keyed by the token's hash, even for unknown tokens), plus
 * 20 message posts / minute per IP on POST; then the token → participant / company / project resolution (404
 * otherwise) and the throttled lastSeenAt write. NO session is read: the company comes only from the participant.
 */
export async function externalGuard(request: NextRequest, rawToken: string, options: { messagePost?: boolean; write?: boolean } = {}): Promise<{ ok: true; ctx: ExternalContext; token: string } | { ok: false; response: NextResponse }> {
  const token = safeDecode(rawToken);
  const perToken = await consumeRateLimit({ key: `external:token:${hashExternalToken(token)}`, limit: EXTERNAL_TOKEN_RATE_LIMIT.limit, windowSeconds: EXTERNAL_TOKEN_RATE_LIMIT.windowSeconds });
  if (!perToken.allowed) return { ok: false, response: tooManyRequests(perToken.retryAfterSeconds) };
  if (options.messagePost) {
    const ip = getClientIp(request) ?? "unknown";
    const perIp = await consumeRateLimit({ key: `external:post-ip:${ip}`, limit: EXTERNAL_POST_IP_RATE_LIMIT.limit, windowSeconds: EXTERNAL_POST_IP_RATE_LIMIT.windowSeconds });
    if (!perIp.allowed) return { ok: false, response: tooManyRequests(perIp.retryAfterSeconds) };
  }
  const now = new Date();
  const ctx = await resolveExternalToken(token, now);
  if (!ctx) return { ok: false, response: externalNotFound() };
  await touchParticipantLastSeen(ctx.participant, now);
  if (options.write) {
    // Client report 18 Dec 2026 I4: a guest reads the conversations of a cancelled / closed project but posts nothing.
    const readOnly = await projectWriteFailure(ctx.participant.companyId, ctx.participant.projectId);
    if (readOnly) return { ok: false, response: externalJson({ success: false, code: readOnly.code, message: readOnly.message }, 409) };
  }
  return { ok: true, ctx, token };
}

function safeDecode(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? "");
  } catch {
    return "";
  }
}
