import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";
import { buildValidationError } from "@/utils/api/validation";
import { checklistPresignSchema } from "@/validators/checklist.schema";

/**
 * POST /api/checklists/upload-presign (checklists:edit, feature construction): a checklist photo (JPEG, PNG, HEIC,
 * WebP; ≤ 10 MB) → presigned PUT (≤ 300 s) for companies/<companyId>/checklists/<yyyy>/<mm>/<uuid>-<name>. The key is
 * then sent as photo.storageKey with PATCH …/items/[itemId] (photoMediaId stays null until M06 media).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "checklists", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = checklistPresignSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const check = validateUpload({ area: "checklists", contentType: parsed.data.mimeType, sizeBytes: parsed.data.sizeBytes });
    if (!check.ok) {
      const field = check.reason === "content_type" ? "mimeType" : "sizeBytes";
      return NextResponse.json(
        { success: false, message: check.message, errors: [{ field, message: check.message, code: "custom" }], fieldErrors: { [field]: [check.message] }, missingFields: [] },
        { status: 400 }
      );
    }
    const storageKey = buildCompanyStorageKey({ companyId: auth.companyId, area: "checklists", fileName: parsed.data.fileName });
    const expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS;
    const uploadUrl = await getStorageDriver().presignPut({ key: storageKey, contentType: parsed.data.mimeType, expiresIn });
    return NextResponse.json({ success: true, item: { uploadUrl, storageKey, expiresIn } });
  } catch (error) {
    return internalError("POST /api/checklists/upload-presign", error);
  }
}
