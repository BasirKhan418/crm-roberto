import { NextRequest, NextResponse } from "next/server";

import { isFeedbackScreenshotType } from "@/lib/feedback/constants";
import { feedbackUploadPresignSchema } from "@/lib/feedback/schemas";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { buildValidationError } from "@/utils/api/validation";

const URL_EXPIRES_IN_SECONDS = 60 * 5;

/**
 * POST /api/feedback/upload-presign (company-self) → `{success, uploadUrl, key}`: a 5-minute upload URL for one
 * support screenshot (image, at most 10 MB), stored privately under the caller's company.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const parsed = feedbackUploadPresignSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const mimeType = parsed.data.mimeType.toLowerCase();
    if (!isFeedbackScreenshotType(mimeType)) {
      return NextResponse.json({ success: false, message: createI18nKey("feedback.errors.imageOnly") }, { status: 415 });
    }
    const key = buildCompanyStorageKey({ companyId: auth.companyId, area: "feedback", fileName: parsed.data.fileName });
    const uploadUrl = await getStorageDriver().presignPut({ key, contentType: mimeType, expiresIn: URL_EXPIRES_IN_SECONDS });
    return NextResponse.json({ success: true, uploadUrl, key, expiresIn: URL_EXPIRES_IN_SECONDS });
  } catch (error) {
    return internalError("POST /api/feedback/upload-presign", error);
  }
}
