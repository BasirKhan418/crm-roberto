import { NextResponse } from "next/server";

import { createI18nKey } from "@/lib/i18n/messages";
import { consumeRateLimit } from "@/lib/rate-limit";

/** Per-IP limit of the public registration endpoints → 429 with Retry-After, or null to go on. */
export async function registrationRateLimit(name: string, ip: string | null, limit: number, windowSeconds: number): Promise<NextResponse | null> {
  const result = await consumeRateLimit({ key: `register:${name}:${ip || "unknown"}`, limit, windowSeconds });
  if (result.allowed) return null;
  return NextResponse.json(
    { success: false, message: createI18nKey("registration.errors.tooManyRequests") },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds), "Cache-Control": "no-store" } }
  );
}

export function registrationFailure(result: { status: number; message: string; field?: string; retryAfterSeconds?: number }): NextResponse {
  return NextResponse.json(
    {
      success: false,
      message: result.message,
      ...(result.field ? { errors: [{ field: result.field, message: result.message, code: "custom" }], fieldErrors: { [result.field]: [result.message] } } : {}),
    },
    { status: result.status, headers: result.retryAfterSeconds ? { "Retry-After": String(result.retryAfterSeconds) } : undefined }
  );
}
