import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { moveToAnotherCompany } from "@/lib/session";
import getAccountantSession from "@/utils/middlewares/accountantSession";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export async function GET() {
  try {
    let session = await getAccountantSession();
    if (!session.success) {
      // This company closed its door: open another company of the accountant rather than signing them out.
      const moved = await moveToAnotherCompany("accountant");
      if (moved) session = await getAccountantSession(moved.token);
    }
    if (!session.success || !session.user) {
      const cookieStore = await cookies();
      cookieStore.delete("accountant-token");
      return NextResponse.json(
        { success: false, message: session.message || "Unauthorized" },
        { status: 401 }
      );
    }

    return NextResponse.json({
      success: true,
      message: session.message,
      user: session.user,
    });
  } catch (error) {
    console.error("GET /api/accountant/auth/me failed", error);
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching accountant session") },
      { status: 500 }
    );
  }
}