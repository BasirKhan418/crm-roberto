import { NextRequest, NextResponse } from "next/server";

import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";

import { authorizeTicketRoute } from "@/app/api/tickets/_shared";
import { buildValidationError } from "@/utils/api/validation";
import { expenseUploadPresignSchema } from "@/validators/expense.schema";
import {
  formatFileSizeMb,
  getExpenseFileExtension,
} from "@/lib/expenses/upload";
import {
  isTicketMimeTypeAllowed,
  TICKET_MAX_FILE_SIZE_BYTES,
} from "@/lib/tickets/constants";
import { buildPrivateStoragePlaceholderUrl } from "@/lib/storage/private-file-urls";
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

const URL_EXPIRES_IN_SECONDS = 60 * 5;

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeTicketRoute("manage");
    if (!auth.success) {
      return auth.response;
    }

    const body = await request.json();
    const parsed = expenseUploadPresignSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    if (!isTicketMimeTypeAllowed(parsed.data.fileType)) {
      return NextResponse.json(
        { success: false, message: createI18nKey("serverMessages.unsupportedFileTypeForTicketAttachments") },
        { status: 400 }
      );
    }

    if (parsed.data.fileSize > TICKET_MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          message: createI18nKey("serverMessages.fileTooLarge", { maxMb: formatFileSizeMb(TICKET_MAX_FILE_SIZE_BYTES) }),
        },
        { status: 400 }
      );
    }

    const extension = getExpenseFileExtension(parsed.data.fileName, parsed.data.fileType);
    // M01/B6: per-company key; the original extension is kept on the sanitized name.
    const key = buildCompanyStorageKey({
      companyId: auth.context.user.companyId,
      area: "tickets",
      fileName: `${parsed.data.fileName.replace(/\.[^./\\]+$/, "")}.${extension}`,
    });

    const uploadUrl = await getStorageDriver().presignPut({
      key,
      contentType: parsed.data.fileType,
      expiresIn: URL_EXPIRES_IN_SECONDS,
      cacheControl: "max-age=31536000",
    });
    const fileUrl = buildPrivateStoragePlaceholderUrl(key);

    return NextResponse.json(
      {
        success: true,
        uploadUrl,
        fileUrl,
        key,
        expiresIn: URL_EXPIRES_IN_SECONDS,
      },
      { status: 200 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error generating ticket upload url") },
      { status: 500 }
    );
  }
}
