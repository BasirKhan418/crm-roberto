import { SESSION_COOKIE_SAME_SITE, shouldUseSecureCookies } from "@/lib/auth-cookie";
import { NextResponse, NextRequest } from "next/server";
import { cookies } from "next/headers";
import jwt from "jsonwebtoken";
import argon2 from "argon2";
import ConnectDb from "@/db/connectDb";
import Admin from "@/db/models/Admin";
import { createI18nKey } from "@/lib/i18n/messages";
import { isLoginThrottled, recordLoginFailure } from "@/lib/security/login-throttle";
import { getClientIp } from "@/utils/api/request";

export async function POST(request: NextRequest) {
  try {
    const cookieStore = await cookies();
    const { email, password } = await request.json();

    if (
      !email ||
      typeof email !== "string" ||
      !password ||
      typeof password !== "string"
    ) {
      return NextResponse.json(
        { message: createI18nKey("serverMessages.emailAndPasswordAreRequired"), success: false },
        { status: 400 }
      );
    }

    // M10 security review (A07): Super Admin sign-in had no lockout; failed attempts per IP + email are throttled.
    const ip = getClientIp(request);
    const throttle = await isLoginThrottled("admin", ip, email);
    if (throttle.blocked) {
      return NextResponse.json(
        { message: createI18nKey("releaseSecurity.errors.tooManyLoginAttempts"), success: false },
        { status: 429, headers: { "Retry-After": String(throttle.retryAfterSeconds || 60) } }
      );
    }

    await ConnectDb();
    const admin = await Admin.findOne({
      email: email.toLowerCase().trim(),
    }).select("+password");

    if (!admin) {
      await recordLoginFailure("admin", ip, email);
      return NextResponse.json(
        { message: createI18nKey("serverMessages.invalidCredentials"), success: false },
        { status: 401 }
      );
    }

    const pepper = process.env.PASSWORD_PEPPER || "";
    let isValid = await argon2.verify(admin.password, password + pepper);

    // Backward compatibility for admins seeded before PASSWORD_PEPPER was configured.
    if (!isValid && pepper) {
      const legacyValid = await argon2.verify(admin.password, password);
      if (legacyValid) {
        isValid = true;
        admin.password = await argon2.hash(password + pepper);
        await admin.save();
      }
    }

    if (!isValid) {
      await recordLoginFailure("admin", ip, email);
      return NextResponse.json(
        { message: createI18nKey("serverMessages.invalidCredentials"), success: false },
        { status: 401 }
      );
    }

    const token = jwt.sign(
      { sub: admin._id, name: admin.name, email: admin.email, kind: "admin" },
      process.env.JWT_SECRET || "",
      { expiresIn: "12h" }
    );

    cookieStore.set("admin-token", token, {
      httpOnly: true,
      secure: await shouldUseSecureCookies(),
      sameSite: SESSION_COOKIE_SAME_SITE,
      maxAge: 12 * 60 * 60,
      path: "/",
    });

    return NextResponse.json({
      message: createI18nKey("serverMessages.loginSuccessful"),
      success: true,
    });
  } catch (error) {
    return NextResponse.json(
      { message: "Error logging in: " + error, success: false },
      { status: 500 }
    );
  }
}
