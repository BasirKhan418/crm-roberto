import argon2 from "argon2";
import jwt, { TokenExpiredError } from "jsonwebtoken";
import { NextRequest, NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Admin from "@/db/models/Admin";
import { buildValidationError } from "@/utils/api/validation";
import { resetPasswordSchema } from "@/validators/forgot.schema";
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

async function getAdmin(email: string) {
  await ConnectDb();
  return Admin.findOne({ email: email.toLowerCase().trim() });
}

export async function POST(request: NextRequest) {
  try {
    const { email, password, token } = await request.json();
    const parseResult = resetPasswordSchema.safeParse({ email, password, token });
    if (!parseResult.success) {
      return NextResponse.json(buildValidationError(parseResult.error), { status: 400 });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      console.error("[admin-reset] JWT_SECRET missing");
      return NextResponse.json({ message: createI18nKey("serverMessages.serverConfigurationError"), success: false }, { status: 500 });
    }

    try {
      const decoded = jwt.verify(token, jwtSecret) as { email: string; purpose?: string };
      if (decoded.email !== normalizedEmail || decoded.purpose !== "admin_password_reset") {
        return NextResponse.json({ message: createI18nKey("serverMessages.sessionExpiredPleaseRequestANewOne"), success: false }, { status: 400 });
      }

      const admin = await getAdmin(normalizedEmail);
      if (!admin) {
        return NextResponse.json({ message: createI18nKey("serverMessages.invalidResetSessionPleaseRequestANew"), success: false }, { status: 400 });
      }

      const pepper = process.env.PASSWORD_PEPPER || "";
      admin.password = await argon2.hash(password + pepper);
      await admin.save();

      return NextResponse.json({ message: createI18nKey("serverMessages.passwordUpdatedSuccessfully"), success: true }, { status: 200 });
    } catch (error) {
      if (error instanceof TokenExpiredError) {
        return NextResponse.json({ message: createI18nKey("serverMessages.yourResetSessionHasExpiredPleaseRequest"), success: false }, { status: 400 });
      }

      return NextResponse.json({ message: createI18nKey("serverMessages.invalidResetSessionPleaseRequestANew"), success: false }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json({ message: unexpectedErrorMessage(error, "Error occurred while processing reset password request"), success: false }, { status: 500 });
  }
}