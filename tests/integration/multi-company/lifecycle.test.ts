/**
 * The life of an account across companies as a person lives it (client report of 2026-12-07, "Olavo" case): invitation,
 * first password, forgotten password, sign-in, joining, suspension and reactivation of a company.
 * Through the real routes and session checks; only the cookies, headers and emails are simulated.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const cookieJar = new Map<string, string>();
const resetCodes = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined),
    set: (name: string, value: string) => cookieJar.set(name, value),
    delete: (name: string) => cookieJar.delete(name),
  }),
  headers: async () => new Headers([["host", "localhost:3000"]]),
}));
vi.mock("@/emails/platform/platformEmails", async (importOriginal) => ({ ...(await importOriginal<object>()), sendPlatformEmail: vi.fn(async () => undefined) }));
vi.mock("@/emails/auth/sendInvitationEmail", () => ({ sendInvitationEmail: vi.fn(async () => ({ success: true, message: "sent" })) }));
vi.mock("@/emails/auth/forgotEmail", () => ({
  SendForgotPasswordEmail: vi.fn(async (mail: { email: string; otp: string }) => {
    resetCodes.set(mail.email, mail.otp);
    return { success: true, message: "sent" };
  }),
}));

import { POST as forgotRoute } from "@/app/api/(auth)/forgot/route";
import { POST as loginRoute } from "@/app/api/(auth)/login/route";
import { POST as resetRoute } from "@/app/api/(auth)/reset/route";
import { POST as accountantLoginRoute } from "@/app/api/accountant/auth/login/route";
import { POST as acceptRoute } from "@/app/api/invitations/accept/route";
import { GET as lookupRoute } from "@/app/api/invitations/lookup/route";
import { GET as meRoute } from "@/app/api/me/route";
import { PATCH as patchUserRoute, POST as inviteRoute } from "@/app/api/settings/users/route";
import { POST as joinRoute } from "@/app/api/workspaces/join/route";
import { GET as workspacesRoute } from "@/app/api/workspaces/route";
import Account from "@/db/models/Account";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import OneTimeCode from "@/db/models/OneTimeCode";
import User from "@/db/models/User";
import { loginUser } from "@/db/repository/auth";
import { updateCompanyStatus } from "@/db/repository/super-admin";
import { createI18nKey } from "@/lib/i18n/messages";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { startSession } from "@/lib/session";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompany, makeUser, setCompanyOwner, TEST_PASSWORD } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { generateOtp } from "@/utils/otp/generateOtp";
import { verifyOtp } from "@/utils/otp/verifyotp";

const OLAVO = "support@applux.test";
const NEW_PASSWORD = "New-passw0rd!";
const SUPER_ADMIN_ID = "65f000000000000000000001";

type World = { companyId: string; name: string; admin: { _id: unknown; email: string } };
let roberto: World;
let applux: World;

async function world(name: string): Promise<World> {
  const company = await makeCompany({ name });
  const admin = await makeUser({ companyId: company._id, role: "administrator", email: `admin@${name.toLowerCase().replace(/\s+/g, "-")}.test` });
  await setCompanyOwner(company._id, admin._id);
  return { companyId: String(company._id), name, admin: { _id: admin._id, email: admin.email as string } };
}

const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

async function signIn(email: string, password = TEST_PASSWORD) {
  cookieJar.clear();
  const result = await loginUser(email, password);
  if (!result.success) throw new Error(result.message);
  await startSession(result.user);
  return result.user;
}

/** Runs `action` as the administrator of `from`, then puts the previous cookies back. */
async function asAdmin<T>(from: World, action: () => Promise<T>): Promise<T> {
  const before = new Map(cookieJar);
  await signIn(from.admin.email);
  try {
    return await action();
  } finally {
    cookieJar.clear();
    before.forEach((value, name) => cookieJar.set(name, value));
  }
}

async function invite(from: World, email: string, role: string): Promise<string> {
  const response = await asAdmin(from, () => inviteRoute(request("/api/settings/users", "POST", { email, role })));
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBeLessThan(300);
  return new URL(body.data.invitationUrl).searchParams.get("invitationToken") as string;
}

const patchUser = (from: World, userId: unknown, patch: Record<string, unknown>) =>
  asAdmin(from, () => patchUserRoute(request("/api/settings/users", "PATCH", { userId: String(userId), ...patch })));
const login = (email: string, password: string, joinInvitationId?: string) => loginRoute(request("/api/login", "POST", { email, password, joinInvitationId }));
const me = async () => {
  const response = await meRoute(request("/api/me"));
  return { status: response.status, user: (await response.json()).user as { companyId: string; role: string; email: string } | undefined };
};
const memberOf = (company: World, email = OLAVO) =>
  User.findOne({ email, companyId: company.companyId }).lean<{ _id: unknown; role: string; account_status: string; invitationStatus: string; suspendedWithCompany?: boolean } | null>();
const message = async (response: Response) => (await response.json()).message as string;

/** Forgot password → the emailed code → new password, as the reset page does it. */
async function resetPassword(rawEmail: string, password = NEW_PASSWORD) {
  const email = rawEmail.trim().toLowerCase();
  resetCodes.delete(email);
  expect((await forgotRoute(request("/api/forgot", "POST", { email: rawEmail, status: "forgot" }))).status).toBe(200);
  const code = resetCodes.get(email);
  expect(code, "a reset code is emailed").toMatch(/^\d{6}$/);
  const verified = await forgotRoute(request("/api/forgot", "POST", { email: rawEmail, status: "verify", otp: code }));
  expect(verified.status).toBe(200);
  const { token } = await verified.json();
  const reset = await resetRoute(request("/api/reset", "POST", { email: rawEmail, password, token }));
  expect(reset.status, JSON.stringify(await reset.clone().json())).toBe(200);
}

beforeAll(async () => {
  await startMongo();
  await Promise.all([User.init(), Account.init(), OneTimeCode.init()]);
});
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  await invalidateEntitlements();
  cookieJar.clear();
  resetCodes.clear();
  roberto = await world("Roberto Borges");
  applux = await world("Applux");
});

describe("Olavo's report: invited to APPLUX while his only other company is suspended", () => {
  let invitationToken: string;
  beforeEach(async () => {
    await makeUser({ companyId: roberto.companyId, role: "manager", email: OLAVO, name: "Olavo" });
    await updateCompanyStatus({ companyId: roberto.companyId, status: "suspended", performedBy: SUPER_ADMIN_ID });
    invitationToken = await invite(applux, OLAVO, "secretary");
  });

  it("resets his password, signs in and is offered APPLUX instead of 'account suspended', then joins", async () => {
    await resetPassword(OLAVO);

    const offered = await login(OLAVO, NEW_PASSWORD);
    expect(offered.status).toBe(409);
    const body = await offered.json();
    expect(body.message).toBe(createI18nKey("workspaces.invitations.pending"));
    expect(body.invitations).toEqual([expect.objectContaining({ companyId: applux.companyId, companyName: "Applux", role: "secretary", portal: "crm" })]);
    expect(cookieJar.size).toBe(0);

    const joined = await login(OLAVO, NEW_PASSWORD, body.invitations[0].id);
    expect(joined.status, JSON.stringify(await joined.clone().json())).toBe(200);
    expect(await message(joined)).toBe(createI18nKey("workspaces.invitations.joined", { company: "Applux" }));
    expect((await me()).user).toMatchObject({ companyId: applux.companyId, role: "secretary", email: OLAVO });
    expect(await memberOf(applux)).toMatchObject({ account_status: "active", invitationStatus: "accepted" });
    // The suspended company is left as it is, and the next sign-in opens APPLUX directly.
    expect(await memberOf(roberto)).toMatchObject({ account_status: "suspended", suspendedWithCompany: true });
    expect((await login(OLAVO, NEW_PASSWORD)).status).toBe(200);
  });

  it("can also go back to the invitation link with the new password", async () => {
    await resetPassword(OLAVO);
    const lookup = await (await lookupRoute(request(`/api/invitations/lookup?token=${invitationToken}`))).json();
    expect(lookup.invitation).toMatchObject({ email: OLAVO, hasAccount: true, signedIn: false });
    expect((await acceptRoute(request("/api/invitations/accept", "POST", { token: invitationToken, password: NEW_PASSWORD }))).status).toBe(200);
    expect((await me()).user).toMatchObject({ companyId: applux.companyId, role: "secretary" });
  });

  it("names the suspended company when nothing else can be opened, and lets him in again once it is reactivated", async () => {
    const invited = await memberOf(applux);
    expect((await patchUser(applux, invited?._id, { revokeAccess: true })).status).toBe(200);

    const refused = await login(OLAVO, TEST_PASSWORD);
    expect(refused.status).toBe(401);
    expect(await message(refused)).toBe(createI18nKey("auth.companySuspendedIn", { company: "Roberto Borges" }));

    await updateCompanyStatus({ companyId: roberto.companyId, status: "active", performedBy: SUPER_ADMIN_ID });
    expect(await memberOf(roberto)).toMatchObject({ account_status: "active", suspendedWithCompany: false });
    expect((await login(OLAVO, TEST_PASSWORD)).status).toBe(200);
    expect((await me()).user?.companyId).toBe(roberto.companyId);
  });
});

describe("suspending and reactivating a company", () => {
  it("gives the access back only to the members the company suspension switched off", async () => {
    const kept = await makeUser({ companyId: roberto.companyId, role: "manager", email: "kept@roberto.test" });
    const punished = await makeUser({ companyId: roberto.companyId, role: "technician", email: "punished@roberto.test" });
    expect((await patchUser(roberto, punished._id, { account_status: "suspended" })).status).toBe(200);

    await updateCompanyStatus({ companyId: roberto.companyId, status: "suspended", performedBy: SUPER_ADMIN_ID });
    expect(await User.countDocuments({ companyId: roberto.companyId, account_status: "suspended" })).toBe(3);
    expect(await message(await login("kept@roberto.test", TEST_PASSWORD))).toBe(createI18nKey("auth.companySuspendedIn", { company: "Roberto Borges" }));
    // Suspended before the company: still told about the company first, the cause that applies to everyone.
    expect(await message(await login("punished@roberto.test", TEST_PASSWORD))).toBe(createI18nKey("auth.companySuspendedIn", { company: "Roberto Borges" }));

    await updateCompanyStatus({ companyId: roberto.companyId, status: "active", performedBy: SUPER_ADMIN_ID });
    expect(await User.findById(kept._id).lean()).toMatchObject({ account_status: "active", suspendedWithCompany: false });
    expect(await User.findById(punished._id).lean()).toMatchObject({ account_status: "suspended" });
    expect((await login("kept@roberto.test", TEST_PASSWORD)).status).toBe(200);
    expect((await login(roberto.admin.email, TEST_PASSWORD)).status).toBe(200);
    const refused = await login("punished@roberto.test", TEST_PASSWORD);
    expect(refused.status).toBe(401);
    expect(await message(refused)).toBe(createI18nKey("auth.accountSuspendedIn", { company: "Roberto Borges" }));
  });

  it("tells a removed member which company removed them", async () => {
    const removed = await makeUser({ companyId: roberto.companyId, role: "manager", email: "removed@roberto.test" });
    expect((await patchUser(roberto, removed._id, { revokeAccess: true })).status).toBe(200);
    expect(await message(await login("removed@roberto.test", TEST_PASSWORD))).toBe(createI18nKey("auth.accountRevokedIn", { company: "Roberto Borges" }));
  });
});

describe("forgotten password of an invited person", () => {
  it("sets the first password of a person who never opened the invitation link; sign-in then offers it", async () => {
    const email = "new.person@applux.test";
    const token = await invite(applux, email, "technician");
    expect((await loginUser(email, NEW_PASSWORD)).success).toBe(false);

    await resetPassword(email);
    expect(await Account.findOne({ email }).lean()).toMatchObject({ isEmailVerified: true });
    const offered = await login(email, NEW_PASSWORD);
    expect(offered.status).toBe(409);
    const [invitation] = (await offered.json()).invitations;
    expect((await login(email, NEW_PASSWORD, invitation.id)).status).toBe(200);
    expect((await me()).user).toMatchObject({ companyId: applux.companyId, role: "technician" });
    // The link is used up.
    expect((await acceptRoute(request("/api/invitations/accept", "POST", { token, password: NEW_PASSWORD }))).status).toBe(400);
  });

  it("sends nothing to an email with neither a login nor a live invitation, with the same answer", async () => {
    const expired = "expired@applux.test";
    await invite(applux, expired, "technician");
    await User.updateOne({ email: expired }, { $set: { invitationExpiresAt: new Date(Date.now() - 1000) } });
    const revoked = "revoked@applux.test";
    await invite(applux, revoked, "technician");
    await patchUser(applux, (await User.findOne({ email: revoked }).lean<{ _id: unknown }>())?._id, { revokeAccess: true });

    for (const email of ["nobody@nowhere.test", expired, revoked]) {
      const response = await forgotRoute(request("/api/forgot", "POST", { email, status: "forgot" }));
      expect(response.status).toBe(200);
      expect(await message(response)).toBe(createI18nKey("serverMessages.ifThatEmailIsRegisteredAReset"));
    }
    expect(resetCodes.size).toBe(0);
  });

  it("accepts the email typed with capitals and spaces", async () => {
    await makeUser({ companyId: applux.companyId, role: "manager", email: OLAVO });
    await resetPassword("  Support@Applux.TEST ");
    expect((await loginUser(OLAVO, NEW_PASSWORD)).success).toBe(true);
  });
});

describe("joining from inside the app", () => {
  beforeEach(async () => {
    await makeUser({ companyId: roberto.companyId, role: "administrator", email: OLAVO });
  });

  it("shows the invitations of the signed-in account and joins one with its session", async () => {
    await invite(applux, OLAVO, "read_only");
    await signIn(OLAVO);
    const before = await (await workspacesRoute(request("/api/workspaces"))).json();
    expect(before.items.map((item: { name: string }) => item.name)).toEqual(["Roberto Borges"]);
    expect(before.invitations).toEqual([expect.objectContaining({ name: "Applux", role: "read_only", portal: "crm", invitedBy: expect.any(String) })]);

    const joined = await joinRoute(request("/api/workspaces/join", "POST", { invitationId: before.invitations[0].id }));
    expect(joined.status, JSON.stringify(await joined.clone().json())).toBe(200);
    expect((await joined.json()).data.redirectTo).toBe("/dashboard");
    expect((await me()).user).toMatchObject({ companyId: applux.companyId, role: "read_only" });

    const after = await (await workspacesRoute(request("/api/workspaces"))).json();
    expect(after.items.map((item: { name: string; current: boolean }) => [item.name, item.current])).toEqual([
      ["Applux", true],
      ["Roberto Borges", false],
    ]);
    expect(after.invitations).toEqual([]);
  });

  it("never joins the invitation of another email, nor without a session", async () => {
    await invite(applux, "someone.else@applux.test", "manager");
    const other = await User.findOne({ email: "someone.else@applux.test" }).lean<{ _id: unknown }>();
    await signIn(OLAVO);
    const refused = await joinRoute(request("/api/workspaces/join", "POST", { invitationId: String(other?._id) }));
    expect(refused.status).toBe(400);
    expect(await User.findById(other?._id).lean()).toMatchObject({ invitationStatus: "pending", isEmailVerified: false });
    expect((await me()).user?.companyId).toBe(roberto.companyId);
    // Nor with the password of one account and the invitation of another.
    expect((await login(OLAVO, TEST_PASSWORD, String(other?._id))).status).toBe(400);

    await invite(applux, OLAVO, "manager");
    const mine = await memberOf(applux);
    cookieJar.clear();
    expect((await joinRoute(request("/api/workspaces/join", "POST", { invitationId: String(mine?._id) }))).status).toBe(401);
    expect((await login(OLAVO, "wrong-password", String(mine?._id))).status).toBe(401);
    expect(await memberOf(applux)).toMatchObject({ invitationStatus: "pending" });
  });

  it("respects the user limit of the plan", async () => {
    // starter = 3 users: owner + Olavo's invitation + one more.
    await CompanySubscription.create({ companyId: applux.companyId, planKey: "starter", status: "active" });
    await invalidateEntitlements(applux.companyId);
    await invite(applux, OLAVO, "manager");
    await makeUser({ companyId: applux.companyId, role: "technician" });
    await makeUser({ companyId: applux.companyId, role: "technician" });
    await signIn(OLAVO);
    const blocked = await joinRoute(request("/api/workspaces/join", "POST", { invitationId: String((await memberOf(applux))?._id) }));
    expect(blocked.status).toBe(409);
    expect(await message(blocked)).toBe(createI18nKey("entitlements.errors.userLimitReached"));
    expect(await memberOf(applux)).toMatchObject({ invitationStatus: "pending" });
  });

  it("does not offer invitations that expired, were withdrawn, or come from a suspended or deleted company", async () => {
    const gamma = await world("Gamma");
    const delta = await world("Delta");
    await invite(applux, OLAVO, "manager");
    await invite(gamma, OLAVO, "manager");
    await invite(delta, OLAVO, "manager");
    const third = await world("Epsilon");
    await invite(third, OLAVO, "manager");
    await User.updateOne({ email: OLAVO, companyId: applux.companyId }, { $set: { invitationExpiresAt: new Date(Date.now() - 1000) } });
    await patchUser(gamma, (await memberOf(gamma))?._id, { revokeAccess: true });
    await updateCompanyStatus({ companyId: delta.companyId, status: "suspended", performedBy: SUPER_ADMIN_ID });
    await Company.updateOne({ _id: third.companyId }, { $set: { deletedAt: new Date() } });

    await signIn(OLAVO);
    expect((await (await workspacesRoute(request("/api/workspaces"))).json()).invitations).toEqual([]);
  });

  it("refuses to invite someone who is already a member, but sends a pending invitation again", async () => {
    const already = await asAdmin(roberto, () => inviteRoute(request("/api/settings/users", "POST", { email: OLAVO, role: "manager" })));
    expect(already.status).toBe(400);
    expect(await message(already)).toBe(createI18nKey("users.alreadyMember"));
    expect(await memberOf(roberto)).toMatchObject({ role: "administrator", account_status: "active" });

    const first = await invite(applux, OLAVO, "manager");
    const second = await invite(applux, OLAVO, "secretary");
    expect(second).not.toBe(first);
    expect(await memberOf(applux)).toMatchObject({ role: "secretary", invitationStatus: "pending" });
  });
});

describe("accountant portal", () => {
  const ACCOUNTANT = "fiduciaire@accountant.test";

  it("offers a waiting accountant invitation at the portal's sign-in and joins it", async () => {
    await makeUser({ companyId: roberto.companyId, role: "manager", email: ACCOUNTANT });
    await invite(applux, ACCOUNTANT, "external_accountant");

    const offered = await accountantLoginRoute(request("/api/accountant/auth/login", "POST", { email: ACCOUNTANT, password: TEST_PASSWORD }));
    expect(offered.status).toBe(409);
    const [invitation] = (await offered.json()).invitations;
    expect(invitation).toMatchObject({ companyName: "Applux", portal: "accountant" });
    // The CRM sign-in opens the CRM company and leaves the accountant invitation alone.
    expect((await login(ACCOUNTANT, TEST_PASSWORD)).status).toBe(200);

    const joined = await accountantLoginRoute(request("/api/accountant/auth/login", "POST", { email: ACCOUNTANT, password: TEST_PASSWORD, joinInvitationId: invitation.id }));
    expect(joined.status).toBe(200);
    expect((await joined.json()).data.redirectTo).toBe("/accountant-portal");
    expect([...cookieJar.keys()]).toEqual(["accountant-token"]);
    expect(await memberOf(applux, ACCOUNTANT)).toMatchObject({ role: "external_accountant", invitationStatus: "accepted" });
  });
});

describe("one-time codes", () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 11, 7, 10, 0, seconds));

  it("one request per 30 seconds and 5 per 5 minutes; the newest code replaces the previous one; a code works once", async () => {
    expect((await generateOtp("forgot:a@b.test", "111111", 300, at(0))).success).toBe(true);
    expect(await generateOtp("forgot:a@b.test", "222222", 300, at(10))).toMatchObject({ success: false, reason: "cooldown", retryAfterSeconds: 20 });
    expect((await generateOtp("forgot:a@b.test", "333333", 300, at(31))).success).toBe(true);
    expect(await verifyOtp("forgot:a@b.test", "111111", at(32))).toMatchObject({ success: false, reason: "invalid_otp" });
    expect((await verifyOtp("forgot:a@b.test", "333333", at(33))).success).toBe(true);
    expect(await verifyOtp("forgot:a@b.test", "333333", at(34))).toMatchObject({ success: false, reason: "otp_expired" });

    for (const second of [62, 93, 124]) expect((await generateOtp("forgot:a@b.test", "444444", 300, at(second))).success).toBe(true);
    expect(await generateOtp("forgot:a@b.test", "555555", 300, at(155))).toMatchObject({ success: false, reason: "rate_limit" });
    expect((await generateOtp("forgot:a@b.test", "666666", 300, at(301))).success).toBe(true);
    // Another email has its own limits.
    expect((await generateOtp("forgot:c@d.test", "777777", 300, at(301))).success).toBe(true);
  });

  it("5 wrong codes invalidate it; an expired code is refused; only a hash is stored", async () => {
    await generateOtp("forgot:a@b.test", "123456", 300, at(0));
    for (let attempt = 1; attempt < 5; attempt += 1) expect(await verifyOtp("forgot:a@b.test", "000000", at(attempt))).toMatchObject({ reason: "invalid_otp" });
    expect(await verifyOtp("forgot:a@b.test", "000000", at(5))).toMatchObject({ reason: "too_many_attempts" });
    expect(await verifyOtp("forgot:a@b.test", "123456", at(6))).toMatchObject({ success: false, reason: "otp_expired" });

    await generateOtp("forgot:a@b.test", "654321", 300, at(40));
    expect(JSON.stringify(await OneTimeCode.findOne({ key: "forgot:a@b.test" }).lean())).not.toContain("654321");
    expect(await verifyOtp("forgot:a@b.test", "654321", at(341))).toMatchObject({ success: false, reason: "otp_expired" });
    expect((await OneTimeCode.collection.indexes()).find((index) => index.name === "one_time_code_purge")).toMatchObject({ expireAfterSeconds: 0 });
  });
});
