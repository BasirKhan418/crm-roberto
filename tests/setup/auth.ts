import jwt from "jsonwebtoken";

import { signAuthToken } from "@/lib/auth-session";

/**
 * Cookie helpers that mint the same tokens as the real login routes:
 *  - CRM:        app/api/(auth)/login        → cookie "token"            (signAuthToken)
 *  - Accountant: app/api/accountant/auth/login → cookie "accountant-token" (signAuthToken, kind "accountant_portal")
 *  - Admin:      app/api/admin/login         → cookie "admin-token"      (jwt, kind "admin", 12h)
 * JWT_SECRET must match the server under test.
 */
type TestUser = {
  _id?: string | { toString(): string };
  id?: string | { toString(): string };
  name: string;
  email: string;
  role?: string;
  companyId?: string | { toString(): string } | null;
  locale?: "en" | "fr";
};

function companyIdString(value: TestUser["companyId"]): string | null {
  return value ? String(value) : null;
}

export function tokenFor(user: TestUser): string {
  return signAuthToken({
    _id: user._id ?? user.id,
    name: user.name,
    email: user.email,
    locale: user.locale,
    isOnboardingComplete: true,
    isEmailVerified: true,
    role: user.role,
    companyId: companyIdString(user.companyId),
  });
}

export function cookieFor(user: TestUser): string {
  return `token=${tokenFor(user)}`;
}

export function accountantCookieFor(user: TestUser): string {
  const token = signAuthToken({
    _id: user._id ?? user.id,
    name: user.name,
    email: user.email,
    locale: user.locale,
    isOnboardingComplete: true,
    isEmailVerified: true,
    role: user.role,
    companyId: companyIdString(user.companyId),
    kind: "accountant_portal",
  });
  return `accountant-token=${token}`;
}

export function adminCookieFor(admin: { _id?: string | { toString(): string }; id?: string; name: string; email: string }): string {
  const token = jwt.sign(
    { sub: String(admin._id ?? admin.id), name: admin.name, email: admin.email, kind: "admin" },
    process.env.JWT_SECRET || "",
    { expiresIn: "12h" }
  );
  return `admin-token=${token}`;
}
