import { NextRequest, NextResponse } from "next/server";

import { callOpenAIJson } from "@/lib/ai/openai";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import {
  IDENTIFY_MAX_BYTES,
  IDENTIFY_MIME_TYPES,
  IDENTIFY_RATE_LIMIT,
  mergeAiAnswer,
  parseRegistrationText,
  REGISTRATION_AI_JSON_SCHEMA,
  REGISTRATION_AI_SCHEMA_NAME,
  REGISTRATION_AI_SYSTEM_PROMPT,
  type AiRegistrationAnswer,
} from "@/lib/garage/identify";
import { recognizeScanText } from "@/lib/garage/ocr";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { isHeicMimeType } from "@/lib/media/heic";
import { internalError } from "@/lib/projects/http";
import { consumeRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const bad = (key: string, status = 400) => NextResponse.json({ success: false, message: createI18nKey(key) }, { status });

/** AI is used when the company has the garage AI option and a provider is configured (AI_MOCK in tests). */
function aiAvailable(flags: { aiGarageAssist?: boolean }): boolean {
  return Boolean(flags.aiGarageAssist) && (process.env.AI_MOCK === "1" || Boolean(process.env.OPENAI_API_KEY?.trim()));
}

/**
 * POST /api/vehicles/identify (multipart: file) (clients:edit, garages; automotive requirements §4, §19): reads a photo
 * or PDF of a registration certificate or a number plate and returns suggested vehicle fields, each with its source
 * (certificate code, pattern, AI) and confidence. OCR always; the AI step only with the "Garage AI assistant" option,
 * and an AI value is kept only when it is found in the OCR text. The file is read in memory and never stored. Nothing
 * is saved: the user reviews the fields in the vehicle form (which then checks for an existing vehicle).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return bad("serverMessages.notFound", 404);

    const limit = await consumeRateLimit({ key: `vehicle-identify:${auth.user.id}`, limit: IDENTIFY_RATE_LIMIT.limit, windowSeconds: IDENTIFY_RATE_LIMIT.windowSeconds });
    if (!limit.allowed) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.tooManyRequests") }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });

    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return bad("garage.identify.errors.fileRequired");
    const mimeType = isHeicMimeType(file.type) ? "image/heic" : file.type;
    if (!(IDENTIFY_MIME_TYPES as readonly string[]).includes(mimeType)) return bad("garage.identify.errors.unsupportedType");
    if (file.size <= 0 || file.size > IDENTIFY_MAX_BYTES) return bad("garage.identify.errors.tooLarge");
    const bytes = new Uint8Array(await file.arrayBuffer());

    let text = "";
    try {
      text = await recognizeScanText(bytes, mimeType);
    } catch (error) {
      console.error("[POST /api/vehicles/identify] OCR failed", error instanceof Error ? error.message : error);
      return bad("garage.identify.errors.unreadable", 422);
    }

    let fields = parseRegistrationText(text);
    let aiUsed = false;
    if (text && aiAvailable(auth.company.featureFlags)) {
      try {
        const answer = await callOpenAIJson<AiRegistrationAnswer>({
          system: REGISTRATION_AI_SYSTEM_PROMPT,
          user: `OCR text:\n${text.slice(0, 8000)}`,
          schemaName: REGISTRATION_AI_SCHEMA_NAME,
          jsonSchema: REGISTRATION_AI_JSON_SCHEMA,
          companyId: auth.companyId,
        });
        fields = mergeAiAnswer(fields, answer, text);
        aiUsed = true;
      } catch (error) {
        // The deterministic reading stays (quota reached, provider down…).
        console.error("[POST /api/vehicles/identify] AI step skipped", error instanceof Error ? error.message : error);
      }
    }
    return NextResponse.json({ success: true, item: { fields, textFound: text.length > 0, aiUsed } });
  } catch (error) {
    return internalError("POST /api/vehicles/identify", error);
  }
}
