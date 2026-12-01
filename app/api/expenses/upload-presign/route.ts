import { NextRequest, NextResponse } from "next/server";

import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";

import { authorizeExpenseRoute } from "@/app/api/expenses/_shared";
import { expenseUploadPresignSchema } from "@/validators/expense.schema";
import { buildValidationError } from "@/utils/api/validation";
import {
  EXPENSE_MAX_FILE_SIZE_BYTES,
  formatFileSizeMb,
  getExpenseFileExtension,
  isExpenseMimeTypeAllowed,
} from "@/lib/expenses/upload";
import { buildPrivateStoragePlaceholderUrl } from "@/lib/storage/private-file-urls";

const URL_EXPIRES_IN_SECONDS = 60 * 5;

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeExpenseRoute("manage");
    if (!auth.success) {
      return auth.response;
    }

    const body = await request.json();
    const parsed = expenseUploadPresignSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    if (!isExpenseMimeTypeAllowed(parsed.data.fileType)) {
      return NextResponse.json(
        { success: false, message: "Unsupported file type for expenses" },
        { status: 400 }
      );
    }

    if (parsed.data.fileSize > EXPENSE_MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          message: `File too large. Max ${formatFileSizeMb(EXPENSE_MAX_FILE_SIZE_BYTES)} MB allowed`,
        },
        { status: 400 }
      );
    }

    const extension = getExpenseFileExtension(parsed.data.fileName, parsed.data.fileType);
    // M01/B6: per-company key; the original extension is kept on the sanitized name.
    const key = buildCompanyStorageKey({
      companyId: auth.context.user.companyId,
      area: "expenses",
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
      { success: false, message: `Error generating expense upload url: ${String(error)}` },
      { status: 500 }
    );
  }
}
