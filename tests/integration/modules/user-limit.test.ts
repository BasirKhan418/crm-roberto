/**
 * M09/B2: plan user limit → 409 entitlements.errors.userLimitReached on the real route handlers:
 * invitation create (POST /api/settings/users), invitation accept (POST /api/invitations/accept), user reactivation
 * / restored invitation (PATCH /api/settings/users) and the Super Admin activation (PATCH /api/admin/users).
 * Seats = active non-revoked users + pending unexpired invitations; a legacy company (no subscription) is unlimited.
 */
import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CompanySubscription from "@/db/models/CompanySubscription";
import User from "@/db/models/User";
import { countSeatsInUse } from "@/db/repository/user-limit";
import { createI18nKey } from "@/lib/i18n/messages";
import { hashInvitationToken } from "@/lib/invitation-token";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompany, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
  headers: async () => new Headers({ host: "localhost", "x-forwarded-proto": "http" }),
}));
vi.mock("@/app/api/admin/_shared", () => ({
  getAdminSession: async () => ({ success: true, admin: { sub: "64b0000000000000000000aa", name: "Root", email: "root@example.test" } }),
}));
vi.mock("@/emails/auth/sendInvitationEmail", () => ({ sendInvitationEmail: async () => ({ success: true, message: "sent" }) }));

const LIMIT_MESSAGE = createI18nKey("entitlements.errors.userLimitReached");
let companyId: mongoose.Types.ObjectId;
let admin: SessionUser;

function request(url: string, method: string, body: unknown) {
  return new NextRequest(`http://localhost${url}`, { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
}

async function invite(email: string) {
  const { POST } = await import("@/app/api/settings/users/route");
  return POST(request("/api/settings/users", "POST", { email, role: "standard_user" }));
}

async function pending(email: string, token: string, expiresInMs = 86_400_000) {
  const user = await makeUser({ companyId, role: "standard_user", email });
  await User.updateOne(
    { _id: user._id },
    { $set: { isEmailVerified: false, invitationStatus: "pending", invitationTokenHash: hashInvitationToken(token), invitationExpiresAt: new Date(Date.now() + expiresInMs) } }
  );
  return user;
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  await invalidateEntitlements();
  companyId = (await makeCompany({ name: "Seats Co" }))._id;
  const owner = await makeUser({ companyId, role: "administrator" });
  await setCompanyOwner(companyId, owner._id);
  admin = { id: String(owner._id), name: owner.name, email: owner.email, role: "administrator", companyId: String(companyId) };
  session.user = admin;
  // starter = 3 users; extraUsers 0.
  await CompanySubscription.create({ companyId, planKey: "starter", status: "active" });
});

describe("seat counting", () => {
  it("counts active users + pending unexpired invitations; never suspended, revoked or expired ones", async () => {
    await makeUser({ companyId, role: "manager" });
    const suspended = await makeUser({ companyId, role: "technician", accountStatus: "suspended" });
    await pending("pending@seats.test", "p".repeat(40));
    await pending("expired@seats.test", "e".repeat(40), -1000);
    const revoked = await makeUser({ companyId, role: "read_only" });
    await User.updateOne({ _id: revoked._id }, { $set: { invitationStatus: "revoked", accessRevokedAt: new Date() } });
    await makeUser({ companyId: new mongoose.Types.ObjectId(), role: "administrator" });
    expect(await countSeatsInUse({ companyId })).toBe(3); // owner + manager + pending
    expect(await countSeatsInUse({ companyId, excludeUserId: String(suspended._id) })).toBe(3);
  });
});

describe("POST /api/settings/users (invitation create)", () => {
  it("409 once the plan limit is reached; extra users raise it; re-inviting a counted member is allowed", async () => {
    expect((await invite("one@seats.test")).status).toBe(200);
    expect((await invite("two@seats.test")).status).toBe(200);
    const blocked = await invite("three@seats.test");
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ success: false, message: LIMIT_MESSAGE, limit: 3, used: 3 });
    expect(await User.exists({ email: "three@seats.test" })).toBeNull();
    // Re-sending an existing pending invitation does not take a new seat.
    expect((await invite("two@seats.test")).status).toBe(200);

    await CompanySubscription.updateOne({ companyId }, { $set: { extraUsers: 1 } });
    await invalidateEntitlements(companyId);
    expect((await invite("three@seats.test")).status).toBe(200);
  });

  it("a legacy company (no subscription) has no user limit", async () => {
    await CompanySubscription.deleteOne({ companyId });
    await invalidateEntitlements(companyId);
    for (const email of ["a@seats.test", "b@seats.test", "c@seats.test", "d@seats.test"]) expect((await invite(email)).status).toBe(200);
  });
});

describe("POST /api/invitations/accept", () => {
  it("accepts while the invitation fits, 409 when other seats filled up meanwhile", async () => {
    const { POST } = await import("@/app/api/invitations/accept/route");
    const tokenA = "a".repeat(48);
    const tokenB = "b".repeat(48);
    await pending("a@seats.test", tokenA);
    await pending("b@seats.test", tokenB);
    // owner + A + B = 3 = limit → A can accept (its own seat is already counted).
    const accepted = await POST(request("/api/invitations/accept", "POST", { token: tokenA, password: "Secret123!", confirmPassword: "Secret123!" }));
    expect(accepted.status).toBe(200);
    // A seat taken directly (e.g. a reactivated member) → B no longer fits.
    await makeUser({ companyId, role: "manager" });
    const blocked = await POST(request("/api/invitations/accept", "POST", { token: tokenB, password: "Secret123!", confirmPassword: "Secret123!" }));
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).message).toBe(LIMIT_MESSAGE);
    expect((await User.findOne({ email: "b@seats.test" }).lean<{ invitationStatus: string }>())?.invitationStatus).toBe("pending");
  });
});

describe("user (re)activation", () => {
  it("PATCH /api/settings/users: reactivating a suspended user or restoring a revoked invitation → 409 when full", async () => {
    const { PATCH } = await import("@/app/api/settings/users/route");
    await makeUser({ companyId, role: "manager" });
    await makeUser({ companyId, role: "technician" });
    const suspended = await makeUser({ companyId, role: "read_only", accountStatus: "suspended" });
    const revoked = await pending("revoked@seats.test", "r".repeat(40));
    await User.updateOne({ _id: revoked._id }, { $set: { invitationStatus: "revoked", accessRevokedAt: new Date() } });

    const reactivate = await PATCH(request("/api/settings/users", "PATCH", { userId: String(suspended._id), account_status: "active" }));
    expect(reactivate.status).toBe(409);
    expect((await reactivate.json()).message).toBe(LIMIT_MESSAGE);
    const restore = await PATCH(request("/api/settings/users", "PATCH", { userId: String(revoked._id), revokeAccess: false }));
    expect(restore.status).toBe(409);
    // Suspending never needs a seat.
    expect((await PATCH(request("/api/settings/users", "PATCH", { userId: String(suspended._id), account_status: "suspended" }))).status).toBe(200);

    await CompanySubscription.updateOne({ companyId }, { $set: { extraUsers: 1 } });
    await invalidateEntitlements(companyId);
    expect((await PATCH(request("/api/settings/users", "PATCH", { userId: String(suspended._id), account_status: "active" }))).status).toBe(200);
  });

  it("PATCH /api/admin/users: Super Admin activation of a suspended user → 409 when the company is full", async () => {
    const { PATCH } = await import("@/app/api/admin/users/route");
    await makeUser({ companyId, role: "manager" });
    await makeUser({ companyId, role: "technician" });
    const suspended = await makeUser({ companyId, role: "read_only", accountStatus: "suspended" });
    const blocked = await PATCH(new Request("http://localhost/api/admin/users", { method: "PATCH", body: JSON.stringify({ userId: String(suspended._id), account_status: "active" }) }));
    expect(blocked.status).toBe(409);
    expect((await User.findOne({ _id: suspended._id }).lean<{ account_status: string }>())?.account_status).toBe("suspended");
    const active = await makeUser({ companyId, role: "standard_user" });
    expect((await PATCH(new Request("http://localhost/api/admin/users", { method: "PATCH", body: JSON.stringify({ userId: String(active._id), account_status: "suspended" }) }))).status).toBe(200);
    expect((await PATCH(new Request("http://localhost/api/admin/users", { method: "PATCH", body: JSON.stringify({ userId: String(suspended._id), account_status: "active" }) }))).status).toBe(409);
  });
});
