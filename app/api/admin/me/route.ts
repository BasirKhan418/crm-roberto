import { NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { createI18nKey } from "@/lib/i18n/messages";

export async function GET() {
  try {
    const session = await getAdminSession();
    if (!session.success) {
      return session.response;
    }

    return NextResponse.json({
      success: true,
      admin: {
        id: session.admin.sub,
        name: session.admin.name,
        email: session.admin.email,
      },
    });
  } catch {
    return NextResponse.json(
      { message: createI18nKey("serverMessages.invalidAdminToken"), success: false },
      { status: 401 }
    );
  }
}
