import { NextResponse } from "next/server";

import { getMyTicketSummary } from "@/db/repository/ticket";
import { checkTicketPermission } from "@/lib/tickets/access";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET() {
  try {
    // M01: company must be active (403 when suspended); the ticket permission below is unchanged.
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const me = { user: auth.user };

    const permission = checkTicketPermission(me.user.role, "view");
    if (!permission.success) {
      return NextResponse.json({ success: false, message: permission.message }, { status: permission.status });
    }

    if (!me.user.companyId) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.companyContextIsRequired") }, { status: 400 });
    }

    const summary = await getMyTicketSummary({
      companyId: me.user.companyId,
      userId: me.user.id,
    });

    if (!summary.success) {
      return NextResponse.json({ success: false, message: summary.message, data: summary.data }, { status: 400 });
    }

    return NextResponse.json({ success: true, data: summary.data });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error loading ticket summary") },
      { status: 500 }
    );
  }
}
