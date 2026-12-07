/**
 * Client review (APPLUX, 2026-12-07), technical corrections:
 * - F5 logged the user out: a server or database problem while checking the session must never end it (/api/me 503,
 *   cookie kept), and the session cookie is SameSite=Lax (Strict dropped it when the app was opened from a link);
 * - "Company profile not found": the profile of an onboarded owner is created when missing, and the logo can be saved;
 * - incomplete registrations: an account nobody can sign in to (dead invitation, email never
 *   verified, never used) can be archived, and its empty workspace is closed with it.
 */
import { readFileSync } from "fs";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const cookieJar = new Map<string, string>();
const deleted: string[] = [];
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined),
    set: (name: string, value: string) => cookieJar.set(name, value),
    delete: (name: string) => {
      deleted.push(name);
      cookieJar.delete(name);
    },
  }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));

import jwt from "jsonwebtoken";

import { GET as meRoute } from "@/app/api/me/route";
import Company from "@/db/models/Company";
import CompanyProfile from "@/db/models/CompanyProfile";
import User from "@/db/models/User";
import { lookupAccounts, releaseAccount } from "@/db/repository/account-recovery";
import { ensureCompanyProfile, getCompanyProfileByUserId, updateCompanyLogoByUserId } from "@/db/repository/cprofile";
import { SESSION_COOKIE_SAME_SITE } from "@/lib/auth-cookie";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { NextRequest } from "next/server";

beforeAll(async () => {
  await startMongo();
  await User.init();
});
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  cookieJar.clear();
  deleted.length = 0;
});

async function owner(email: string, extra: Record<string, unknown> = {}) {
  const user = await User.create({ name: "Roberto Borges", email, password: "argon2-placeholder-hash", isEmailVerified: true, role: "administrator", isOnboardingComplete: true, ...extra });
  const company = await Company.create({ name: "APPLUX", slug: `applux-${new mongoose.Types.ObjectId()}`, status: "active", ownerUserId: user._id });
  await User.updateOne({ _id: user._id }, { $set: { companyId: company._id } });
  return { user, company };
}

describe("F5 never ends the session because of a server problem", () => {
  it("answers 503 and keeps the cookie when the database fails", async () => {
    const { user } = await owner("f5@applux.lu");
    cookieJar.set("token", jwt.sign({ sub: String(user._id), name: "R", email: "f5@applux.lu" }, process.env.JWT_SECRET as string));
    const spy = vi.spyOn(User, "findById").mockImplementationOnce(() => {
      throw new Error("MongoNetworkError: connection reset");
    });
    const response = await meRoute(new NextRequest("http://localhost/api/me?fch=1"));
    spy.mockRestore();
    expect(response.status).toBe(503);
    expect(deleted).not.toContain("token");
    expect(cookieJar.has("token")).toBe(true);
  });

  it("still ends a session whose token is invalid", async () => {
    cookieJar.set("token", "not-a-jwt");
    const response = await meRoute(new NextRequest("http://localhost/api/me?fch=1"));
    expect(response.status).toBe(401);
    expect(deleted).toContain("token");
  });

  it("every route that signs a user in sets the cookie SameSite=Lax", () => {
    expect(SESSION_COOKIE_SAME_SITE).toBe("lax");
    const routes = [
      "lib/session.ts",
      "app/api/(auth)/login/route.ts",
      "app/api/(auth)/verify-otp/route.ts",
      "app/api/(auth)/workspace-setup/route.ts",
      "app/api/accountant/auth/login/route.ts",
      "app/api/admin/login/route.ts",
      "app/api/cprofile/route.ts",
      "app/api/register/verify/route.ts",
      "app/api/invitations/accept/route.ts",
    ];
    for (const route of routes) {
      const source = readFileSync(path.join(process.cwd(), route), "utf8");
      expect(source, route).not.toMatch(/sameSite:\s*["']strict["']/i);
      // Member sessions are opened by one helper (lib/session.ts), which sets the cookie.
      expect(source, route).toMatch(/SESSION_COOKIE_SAME_SITE|startSession\(/);
    }
  });
});

describe("company profile and logo", () => {
  it("creates the missing profile of an onboarded owner, then saves the logo", async () => {
    const { user, company } = await owner("logo@applux.lu");
    const scope = { companyId: company._id as mongoose.Types.ObjectId, companyUserIds: [user._id as mongoose.Types.ObjectId] };
    expect(await CompanyProfile.exists({ companyId: company._id })).toBeNull();

    const profile = await getCompanyProfileByUserId(scope, String(user._id));
    expect(profile.success).toBe(true);
    expect(await CompanyProfile.exists({ companyId: company._id })).toBeTruthy();

    const key = `companies/${String(company._id)}/logos/2026/12/x-logo.png`;
    const saved = await updateCompanyLogoByUserId(scope, String(user._id), `https://cdn.test/${key}`, key);
    expect(saved.success).toBe(true);
    expect(await CompanyProfile.findOne({ companyId: company._id }).lean<{ logoKey?: string }>()).toMatchObject({ logoKey: key });
  });

  it("never creates a profile for an owner who has not finished onboarding (unless invited by the Super Admin)", async () => {
    const { user, company } = await owner("onboarding@applux.lu", { isOnboardingComplete: false });
    expect(await ensureCompanyProfile({ companyId: company._id, ownerUserId: user._id })).toBe(false);
    expect(await ensureCompanyProfile({ companyId: company._id, ownerUserId: user._id, beforeInvitationAccepted: true })).toBe(true);
  });
});

describe("incomplete registrations", () => {
  const find = async (email: string) => (await lookupAccounts(email)).accounts[0];

  it("archives an owner who never signed in and whose invitation expired, and closes the empty workspace", async () => {
    const { user, company } = await owner("abandoned@applux.lu", {
      isEmailVerified: false,
      isOnboardingComplete: false,
      invitationStatus: "pending",
      invitationExpiresAt: new Date(Date.now() - 86_400_000),
    });
    expect((await find("abandoned@applux.lu")).workspace.state).toBe("abandoned");
    expect((await releaseAccount({ userId: String(user._id), actor: { adminId: "65f000000000000000000001", reason: "super_admin" } })).success).toBe(true);
    expect(await User.exists({ email: "abandoned@applux.lu" })).toBeNull();
    expect(await Company.findById(company._id).lean<{ deletedAt: Date | null }>()).toMatchObject({ deletedAt: expect.any(Date) });
  });

  it("does not call abandoned an invitation that is still valid, nor an account that was used", async () => {
    await owner("pending@applux.lu", { isEmailVerified: false, invitationStatus: "pending", invitationExpiresAt: new Date(Date.now() + 86_400_000) });
    await owner("used@applux.lu", { isEmailVerified: false, lastLoginAt: new Date() });
    expect((await find("pending@applux.lu")).workspace.state).not.toBe("abandoned");
    expect((await find("used@applux.lu")).workspace.state).not.toBe("abandoned");
  });
});
