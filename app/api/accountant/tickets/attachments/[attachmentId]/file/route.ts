import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";

import { authorizeAccountantTicketAccess } from "@/app/api/accountant/_shared/tickets";
import ConnectDb from "@/db/connectDb";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import Ticket from "@/db/models/Ticket";
import TicketAttachment from "@/db/models/TicketAttachment";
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

function withTicketAccess(query: Record<string, unknown>, userId: string, ownOrAssignedOnly: boolean) {
  if (!ownOrAssignedOnly || !isValidObjectId(userId)) {
    return query;
  }

  const requesterId = new mongoose.Types.ObjectId(userId);
  return {
    $and: [query, { $or: [{ createdBy: requesterId }, { assignedTo: requesterId }] }],
  };
}

function buildUnauthorizedResponse(request: NextRequest) {
  const loginUrl = new URL("/accountant-portal/login", request.url);
  loginUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(loginUrl);
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeAccountantTicketAccess();
    if (!auth.success) {
      return buildUnauthorizedResponse(request);
    }

    const { attachmentId } = await params;
    if (!isValidObjectId(attachmentId)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invalidAttachmentId") }, { status: 400 });
    }

    await ConnectDb();

    const attachment = await TicketAttachment.findOne({
      _id: attachmentId,
      companyId: auth.context.user.companyId,
    })
      .select("companyId ticketId displayName originalName mimeType storageKey")
      .lean<{
        companyId?: mongoose.Types.ObjectId;
        ticketId?: mongoose.Types.ObjectId;
        displayName?: string;
        originalName?: string;
        mimeType?: string;
        storageKey?: string;
      } | null>();

    if (!attachment?.ticketId || !attachment.storageKey) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.attachmentNotFound") }, { status: 404 });
    }

    const ticket = await Ticket.findOne(
      withTicketAccess(
        {
          _id: attachment.ticketId,
          companyId: auth.context.user.companyId,
        },
        auth.context.user.id,
        auth.context.accessScope.ownOrAssignedOnly
      )
    )
      .select("_id")
      .lean();

    if (!ticket) {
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
      { success: false, message: unexpectedErrorMessage(error, "Error fetching accountant ticket attachment") },
      { status: 500 }
    );
  }
}