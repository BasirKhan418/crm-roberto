import { NextRequest, NextResponse } from "next/server";

import { authorizeAccountantTicketAccess } from "@/app/api/accountant/_shared/tickets";
import { changeTicketStatus } from "@/db/repository/ticket";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { ticketStatusChangeSchema } from "@/validators/ticket.schema";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

import { createI18nKey } from "@/lib/i18n/messages";
interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeAccountantTicketAccess();
    if (!auth.success) {
      return auth.response;
    }

    const { id } = await params;
    const body = await request.json();
    const parsed = ticketStatusChangeSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const result = await changeTicketStatus({
      companyId: auth.context.user.companyId || "",
      ticketId: id,
      updatedBy: auth.context.user.id,
      payload: parsed.data,
      access: auth.context.accessScope,
      ipAddress: getClientIp(request),
    });

    if (!result.success) {
      // M01/B7: another company's (or a missing) ticket is a 404.
      return NextResponse.json(result, { status: result.message === createI18nKey("serverMessages.ticketNotFound") ? 404 : 400 });
    }

    return NextResponse.json({ success: true, ticket: result.ticket }, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error changing accountant ticket status") },
      { status: 500 }
    );
  }
}