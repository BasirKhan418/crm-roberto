import { NextResponse } from "next/server";
import { createI18nKey } from "@/lib/i18n/messages";

export async function POST() {
  return NextResponse.json({ success: false, message: createI18nKey("serverMessages.notImplemented") }, { status: 501 });
}
