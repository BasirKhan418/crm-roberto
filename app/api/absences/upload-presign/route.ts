import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";
import { buildValidationError } from "@/utils/api/validation";
import { absencePresignSchema } from "@/validators/absence.schema";

/**
 * POST /api/absences/upload-presign (absences:create, feature businessCenter): checks the declared file (PDF, JPEG,
 * PNG, HEIC; ≤ 10 MB) and returns a presigned PUT (≤ 300 s) for companies/<companyId>/absences/<yyyy>/<mm>/<uuid>-<name>.
 * The key is then sent as attachment.storageKey with POST /api/absences. The company comes from the session only.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "absences", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = absencePresignSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const check = validateUpload({ area: "absences", contentType: parsed.data.mimeType, sizeBytes: parsed.data.sizeBytes });
    if (!check.ok) {
      const field = check.reason === "content_type" ? "mimeType" : "sizeBytes";
      return NextResponse.json(
        { success: false, message: check.message, errors: [{ field, message: check.message, code: "custom" }], fieldErrors: { [field]: [check.message] }, missingFields: [] },
        { status: 400 }
      );
    }
    const storageKey = buildCompanyStorageKey({ companyId: auth.companyId, area: "absences", fileName: parsed.data.fileName });
    const expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS;
    const uploadUrl = await getStorageDriver().presignPut({ key: storageKey, contentType: parsed.data.mimeType, expiresIn });
    return NextResponse.json({ success: true, item: { uploadUrl, storageKey, expiresIn } });
  } catch (error) {
    return internalError("POST /api/absences/upload-presign", error);
  }
}
