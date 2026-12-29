import { NextRequest, NextResponse } from "next/server";

import { healTenderOriginals } from "@/db/repository/file-recovery";
import TenderDocument from "@/db/models/TenderDocument";
import { createTender, listTenders } from "@/db/repository/tender";
import { attachmentRecord, responseInfoForCreate } from "@/db/repository/tender-response";
import { checkTenderAttachments } from "@/lib/tenders/attachments-server";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getStorageDriver } from "@/lib/storage/driver";
import { isCompanyStorageKey } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";
import { detectTenderSource, readAndHash } from "@/lib/tenders/inspect";
import { scheduleTenderExtraction } from "@/lib/tenders/schedule";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createTenderSchema, tenderListQueryInput, tenderListQuerySchema } from "@/validators/tender.schema";
import { recordConsumption } from "@/db/repository/consumption";
import { recordTrialUsage, trialQuotaPrecheck } from "@/db/repository/trial";

/** GET /api/tenders (tenders:view, feature construction): paginated list, newest first, without rows. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = tenderListQuerySchema.safeParse(tenderListQueryInput(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listTenders({ companyId: auth.companyObjectId, query: parsed.data });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/tenders", error);
  }
}

function invalidField(field: string, key: string) {
  const message = createI18nKey(key);
  return NextResponse.json(
    { success: false, message, errors: [{ field, message, code: "custom" }], fieldErrors: { [field]: [message] }, missingFields: [] },
    { status: 400 }
  );
}

/**
 * POST /api/tenders (tenders:create, feature construction): registers an uploaded original. The server reads the
 * stored object for its real size, sha256 and page count, detects the source type (PDF text layer or scan),
 * creates the tender ("queued"), starts the extraction and answers 202 at once. The same file already imported
 * by the company is accepted with warning "duplicate_upload".
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = createTenderSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const input = parsed.data;

    if (!isCompanyStorageKey({ companyId: auth.companyId, key: input.storageKey, area: "tenders" })) {
      return invalidField("storageKey", "tenders.invalidStorageKey");
    }
    if (await TenderDocument.exists({ companyId: auth.companyObjectId, "original.storageKey": input.storageKey })) {
      return NextResponse.json({ success: false, message: createI18nKey("tenders.storageKeyInUse"), field: "storageKey" }, { status: 409 });
    }

    let read: Awaited<ReturnType<typeof readAndHash>>;
    try {
      read = await readAndHash(await getStorageDriver().getObjectStream(input.storageKey));
    } catch {
      return invalidField("storageKey", "tenders.objectMissing");
    }
    if (!read.ok) return invalidField("sizeBytes", "validation.fileTooLarge");
    const check = validateUpload({ area: "tenders", contentType: input.mimeType, sizeBytes: read.size });
    if (!check.ok) return invalidField(check.reason === "content_type" ? "mimeType" : "sizeBytes", check.message.replace(/^__i18n__:/, ""));

    let detected: Awaited<ReturnType<typeof detectTenderSource>>;
    try {
      detected = await detectTenderSource(input.mimeType, read.bytes);
    } catch {
      return invalidField("storageKey", "tenders.fileUnreadable");
    }
    if (!detected) return invalidField("mimeType", "tenders.validation.fileTypeNotAllowed");

    // Client spec 21 Dec 2026 §2.2: the attachments typed with the tender (uploaded under the company's tenders area).
    const checkedAttachments = await checkTenderAttachments(auth.companyId, input.attachments ?? []);
    if (!checkedAttachments.ok) return invalidField(`attachments.${checkedAttachments.index}`, checkedAttachments.messageKey);

    // Free trial: the AI tender imports quota.
    const trialLimited = await trialQuotaPrecheck(auth.companyId, "aiTenderImports");
    if (trialLimited) return trialLimited;
    const created = await createTender({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      createdBy: auth.user.id,
      title: input.title,
      clientId: input.clientId,
      projectId: input.projectId,
      original: {
        storageKey: input.storageKey,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: read.size,
        sha256: read.sha256,
        pageCount: detected.pageCount,
      },
      sourceType: detected.sourceType,
      ipAddress: getClientIp(request),
      response: responseInfoForCreate(
        input.response,
        checkedAttachments.attachments.map((attachment) => attachmentRecord(attachment, auth.user.id))
      ),
    });
    if (!created.success) return failureResponse(created);

    const id = String(created.data.tender._id);
    // Client report 29 Dec 2026: older tenders of the same file whose original is missing get it back.
    if (created.data.duplicateOf) await healTenderOriginals(auth.companyObjectId, read.sha256, input.storageKey);
    await recordTrialUsage(auth.companyId, "aiTenderImports", id);
    void recordConsumption(auth.companyId, "aiTenderImports");
    const queued = await scheduleTenderExtraction({ companyId: auth.companyId, tenderId: id, attempt: 0 });
    return NextResponse.json(
      {
        success: true,
        tender: { id, status: queued ? "queued" : "failed", sourceType: detected.sourceType },
        ...(created.data.duplicateOf ? { warning: "duplicate_upload", duplicateOf: created.data.duplicateOf } : {}),
      },
      { status: 202 }
    );
  } catch (error) {
    return internalError("POST /api/tenders", error);
  }
}
