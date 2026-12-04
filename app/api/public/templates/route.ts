import { NextRequest, NextResponse } from "next/server";

import { listPublicTemplates } from "@/db/repository/industry-templates";
import { createI18nKey } from "@/lib/i18n/messages";
import { consumeRateLimit } from "@/lib/rate-limit";
import { PUBLIC_TEMPLATES_RATE_LIMIT } from "@/lib/templates/public";
import { templateInternalError } from "@/lib/templates/http";
import { getClientIp } from "@/utils/api/request";

/**
 * GET /api/public/templates (public, no session): the PUBLISHED industry templates for the workspace-setup "Your
 * business" step — key, name, description and icon ONLY (no fields, workflows or terminology). Rate limited per IP
 * (PUBLIC_TEMPLATES_RATE_LIMIT) → 429 with Retry-After.
 */
export async function GET(request: NextRequest) {
  try {
    const ip = getClientIp(request) ?? "unknown";
    const limit = await consumeRateLimit({ key: `public-templates:${ip}`, limit: PUBLIC_TEMPLATES_RATE_LIMIT.limit, windowSeconds: PUBLIC_TEMPLATES_RATE_LIMIT.windowSeconds });
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, message: createI18nKey("templates.errors.tooManyRequests") },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds), "Cache-Control": "no-store" } }
      );
    }
    const items = await listPublicTemplates();
    return NextResponse.json({ success: true, items }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return templateInternalError("[GET /api/public/templates]", error);
  }
}
