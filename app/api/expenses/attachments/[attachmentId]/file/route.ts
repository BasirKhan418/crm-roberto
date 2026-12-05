import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";

import { authorizeExpenseRoute } from "@/app/api/expenses/_shared";
import ConnectDb from "@/db/connectDb";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import Expense from "@/db/models/Expense";
import ExpenseAttachment from "@/db/models/ExpenseAttachment";
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export const runtime = "nodejs";

interface RouteParams {
  params: Promise<{ attachmentId: string }>;
}

function isValidObjectId(value: string) {
  return mongoose.Types.ObjectId.isValid(value);
}

function sanitizeFilename(value: string | null | undefined) {
  const trimmed = String(value || "attachment").trim();
  const withoutUnsafe = trimmed.replace(/[\r\n"\\]/g, "-");
  return withoutUnsafe || "attachment";
}

function buildUnauthorizedResponse(request: NextRequest) {
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(loginUrl);
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeExpenseRoute("view");
    if (!auth.success) {
      return auth.response.status === 401 ? buildUnauthorizedResponse(request) : auth.response;
    }

    const { attachmentId } = await params;
    if (!isValidObjectId(attachmentId)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invalidAttachmentId") }, { status: 400 });
    }

    await ConnectDb();

    const attachment = await ExpenseAttachment.findOne({
      _id: attachmentId,
      companyId: auth.context.user.companyId,
    })
      .select("companyId expenseId displayName originalName mimeType storageKey")
      .lean<{
        companyId?: mongoose.Types.ObjectId;
        expenseId?: mongoose.Types.ObjectId;
        displayName?: string;
        originalName?: string;
        mimeType?: string;
        storageKey?: string;
      } | null>();

    if (!attachment?.expenseId || !attachment.storageKey) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.attachmentNotFound") }, { status: 404 });
    }

    const expenseQuery: Record<string, unknown> = {
      _id: attachment.expenseId,
      companyId: auth.context.user.companyId,
      deletedAt: null,
    };

    if (auth.context.accessScope.ownOnly) {
      expenseQuery.createdBy = auth.context.user.id;
    }

    const expense = await Expense.findOne(expenseQuery).select("_id").lean();
    if (!expense) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.attachmentNotFound") }, { status: 404 });
    }

    const download = await authorizeFileDownload({
      companyId: auth.context.user.companyId,
      fileRecord: attachment,
      key: attachment.storageKey,
      fileName: sanitizeFilename(attachment.displayName || attachment.originalName),
      contentType: attachment.mimeType,
      disposition: "inline",
    });
    return download.response;
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching expense attachment") },
      { status: 500 }
    );
  }
}