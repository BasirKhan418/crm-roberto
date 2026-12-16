/**
 * Garage portal (automotive requirements §18): helpers shared by the staff routes that create / e-mail links and by
 * the public token routes (rate limit, no-store headers, 404 that never tells why).
 */
import { NextRequest, NextResponse } from "next/server";

import Company from "@/db/models/Company";
import { createI18nKey } from "@/lib/i18n/messages";
import { hashExternalToken } from "@/lib/chat/token";
import { PORTAL_RATE_LIMIT } from "@/lib/garage/portal";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/utils/api/request";

export const PORTAL_NO_STORE_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };

export const portalNotFound = () => NextResponse.json({ success: false, message: createI18nKey("garage.portal.errors.unavailable") }, { status: 404, headers: PORTAL_NO_STORE_HEADERS });

export async function portalRateLimited(request: NextRequest, token: string): Promise<NextResponse | null> {
  const ip = getClientIp(request) ?? "unknown";
  const limit = await consumeRateLimit({ key: `portal:${ip}:${hashExternalToken(token)}`, limit: PORTAL_RATE_LIMIT.limit, windowSeconds: PORTAL_RATE_LIMIT.windowSeconds });
  if (limit.allowed) return null;
  return NextResponse.json({ success: false, message: createI18nKey("serverMessages.tooManyRequests") }, { status: 429, headers: { ...PORTAL_NO_STORE_HEADERS, "Retry-After": String(limit.retryAfterSeconds) } });
}

export function portalRequestLocale(request: NextRequest): "en" | "fr" {
  return request.headers.get("accept-language")?.toLowerCase().startsWith("en") ? "en" : "fr";
}

export async function companyNameOf(companyId: unknown): Promise<string> {
  const company = await Company.findOne({ _id: companyId }).select("name").lean<{ name?: string } | null>();
  return company?.name ?? "";
}

export function formatPortalExpiry(date: Date | string, locale: "en" | "fr"): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "long", timeZone: "Europe/Luxembourg" }).format(new Date(date));
}
