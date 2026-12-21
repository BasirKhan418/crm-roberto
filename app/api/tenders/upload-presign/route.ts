import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";
import { buildValidationError } from "@/utils/api/validation";
import { tenderAttachmentPresignSchema, tenderPresignSchema } from "@/validators/tender.schema";

/**
 * POST /api/tenders/upload-presign (tenders:create, feature construction): checks the declared file (PDF, Excel,
 * CSV, Word, JPEG, PNG, HEIC, WebP; ≤ 30 MB) and returns a presigned PUT (≤ 300 s) for
 * companies/<companyId>/tenders/<yyyy>/<mm>/<uuid>-<name>. The company comes from the session only.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const body = await readJson(request);
    // Client spec 21 Dec 2026 §2.2: attachments of the tender (plans, specifications, datasheets…).
    if (body && typeof body === "object" && (body as { purpose?: unknown }).purpose === "attachment") {
      const attachment = tenderAttachmentPresignSchema.safeParse(body);
      if (!attachment.success) return NextResponse.json(buildValidationError(attachment.error), { status: 400 });
      const key = buildCompanyStorageKey({ companyId: auth.companyId, area: "tenders", fileName: attachment.data.fileName });
      const uploadUrl = await getStorageDriver().presignPut({ key, contentType: attachment.data.mimeType, expiresIn: DEFAULT_PRESIGN_EXPIRES_SECONDS });
      return NextResponse.json({ success: true, item: { uploadUrl, storageKey: key, expiresIn: DEFAULT_PRESIGN_EXPIRES_SECONDS } });
    }
    const parsed = tenderPresignSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const check = validateUpload({ area: "tenders", contentType: parsed.data.mimeType, sizeBytes: parsed.data.sizeBytes });
    if (!check.ok) {
      const field = check.reason === "content_type" ? "mimeType" : "sizeBytes";
      return NextResponse.json(
        { success: false, message: check.message, errors: [{ field, message: check.message, code: "custom" }], fieldErrors: { [field]: [check.message] }, missingFields: [] },
        { status: 400 }
      );
    }

    const storageKey = buildCompanyStorageKey({ companyId: auth.companyId, area: "tenders", fileName: parsed.data.fileName });
    const expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS;
    const uploadUrl = await getStorageDriver().presignPut({ key: storageKey, contentType: parsed.data.mimeType, expiresIn });
    return NextResponse.json({ success: true, item: { uploadUrl, storageKey, expiresIn } });
  } catch (error) {
    return internalError("POST /api/tenders/upload-presign", error);
  }
}
