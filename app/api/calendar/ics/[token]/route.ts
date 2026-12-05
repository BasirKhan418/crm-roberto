import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import Company from "@/db/models/Company";
import { findCalendarFeedOwner, hashFeedToken } from "@/db/repository/calendar";
import { appBaseUrl } from "@/lib/app-url";
import { buildCalendarFeed, resolveCalendarAccess } from "@/lib/calendar/feed";
import { buildIcs } from "@/lib/calendar/ics";
import { icsCacheKey, readIcsCache, writeIcsCache } from "@/lib/calendar/ics-cache";
import { loadTenantScope } from "@/lib/company-scope";
import { translate } from "@/lib/i18n/messages";
import { resolvedFeatureFlagsOf } from "@/lib/modules/entitlements";
import { consumeRateLimit } from "@/lib/rate-limit";
import { dayStartOffset } from "@/lib/tasks/dates";
import { createI18nKey } from "@/lib/i18n/messages";

type RouteParams = { params: Promise<{ token: string }> };

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("serverMessages.notFound") }, { status: 404, headers: { "Cache-Control": "no-store" } });

function rateLimitPerHour(): number {
  const value = Number(process.env.ICS_RATE_LIMIT_PER_HOUR);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 60;
}

function icsResponse(body: string) {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="roby-calendar.ics"',
      "Cache-Control": "private, max-age=900",
      "X-Robots-Tag": "noindex",
    },
  });
}

/**
 * GET /api/calendar/ics/[token] (public-token, M03 §5 B3.5): read-only RFC 5545 feed of the token owner's calendar,
 * today − 30 days … today + 180 days. The company is resolved from the token's user record; unknown/revoked token,
 * inactive user, suspended company, Business Center off or no calendar:view → 404. 60 requests/hour per token → 429.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token: rawParam } = await params;
    const token = decodeURIComponent(rawParam ?? "").replace(/\.ics$/i, "");
    if (!/^[A-Za-z0-9_-]{32,200}$/.test(token)) return notFound();

    const limit = await consumeRateLimit({ key: `ics:${hashFeedToken(token)}`, limit: rateLimitPerHour(), windowSeconds: 3600 });
    if (!limit.allowed) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.tooManyRequests") }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });
    }

    const owner = await findCalendarFeedOwner(token);
    if (!owner?.companyId) return notFound();
    const company = await Company.findOne({ _id: owner.companyId })
      .select("name status deletedAt featureFlags")
      .lean<{ _id: mongoose.Types.ObjectId; name?: string; status?: string; deletedAt?: Date | null; featureFlags?: Record<string, boolean> } | null>();
    if (!company || company.deletedAt || (company.status ?? "active") !== "active") return notFound();
    // M09-D12: the flags come from the entitlements (legacy flags when the company has no subscription).
    const resolved = await resolvedFeatureFlagsOf(company);
    if (!resolved || resolved.suspended) return notFound();
    const featureFlags = resolved.featureFlags;
    if (!featureFlags.businessCenter) return notFound();

    const access = await resolveCalendarAccess({ companyId: String(owner.companyId), role: owner.role, featureFlags });
    if (!access.view.calendar) return notFound();

    const now = new Date();
    const locale = owner.locale === "en" ? "en" : "fr";
    const base = appBaseUrl(request.nextUrl.origin);
    // M03-D71: every check above runs on each request; only the built body is reused (≤ 60 s).
    const cacheKey = icsCacheKey({
      userId: String(owner._id),
      companyId: String(owner.companyId),
      role: owner.role ?? null,
      locale,
      access,
      featureFlags,
      companyName: company.name ?? "",
      base,
    });
    const cached = readIcsCache(cacheKey, now.getTime());
    if (cached !== null) return icsResponse(cached);

    const feed = await buildCalendarFeed({
      companyId: owner.companyId,
      scope: await loadTenantScope(owner.companyId),
      userId: String(owner._id),
      role: owner.role,
      access,
      featureFlags,
      from: dayStartOffset(now, -30),
      to: dayStartOffset(now, 181),
      locale,
    });
    const body = buildIcs({
      calendarName: translate(locale, "calendar.ics.calendarName", { company: company.name ?? "" }),
      now,
      items: feed.items.map((item) => ({
        uid: `${item.id}@roby.lu`,
        title: item.title,
        start: new Date(item.start),
        end: new Date(item.end),
        allDay: item.allDay,
        description: item.event?.description ?? null,
        location: item.event?.location ?? null,
        url: `${base}${item.link}`,
      })),
    });
    writeIcsCache(cacheKey, body, now.getTime());
    return icsResponse(body);
  } catch (error) {
    console.error("[GET /api/calendar/ics/[token]]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
