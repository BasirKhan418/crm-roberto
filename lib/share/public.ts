/**
 * M03/B5: helpers of the public share endpoints (/api/share/[token] and /download).
 */
import { NextRequest, NextResponse } from "next/server";

import { consumeRateLimit } from "@/lib/rate-limit";
import { hashShareToken, SHARE_RATE_LIMIT } from "@/lib/share/token";
import { getClientIp } from "@/utils/api/request";
import { createI18nKey } from "@/lib/i18n/messages";

export const SHARE_NO_STORE_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

export const shareNotFound = () => NextResponse.json({ success: false, message: createI18nKey("serverMessages.notFound") }, { status: 404, headers: SHARE_NO_STORE_HEADERS });

/** 30 requests / 10 minutes per IP + token, shared by the metadata and download endpoints. */
export async function shareRateLimited(request: NextRequest, token: string): Promise<NextResponse | null> {
  const ip = getClientIp(request) ?? "unknown";
  const limit = await consumeRateLimit({ key: `share:${ip}:${hashShareToken(token)}`, limit: SHARE_RATE_LIMIT.limit, windowSeconds: SHARE_RATE_LIMIT.windowSeconds });
  if (limit.allowed) return null;
  return NextResponse.json({ success: false, message: createI18nKey("serverMessages.tooManyRequests") }, { status: 429, headers: { ...SHARE_NO_STORE_HEADERS, "Retry-After": String(limit.retryAfterSeconds) } });
}
