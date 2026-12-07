/**
 * One email = one account = several companies (client request of 2026-12-07, "Olavo" case).
 * Through the real routes and session checks; only the cookies, headers and emails are simulated.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const cookieJar = new Map<string, string>();
const requestHeaders = new Map<string, string>();
const sentCodes: string[] = [];
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined),
    set: (name: string, value: string) => cookieJar.set(name, value),
    delete: (name: string) => cookieJar.delete(name),
  }),
  headers: async () => new Headers([["host", "localhost:3000"], ...requestHeaders]),
}));
vi.mock("@/emails/platform/platformEmails", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendPlatformEmail: vi.fn(async (mail: { code?: string }) => {
    if (mail.code) sentCodes.push(mail.code);
  }),
}));
vi.mock("@/emails/auth/sendInvitationEmail", () => ({ sendInvitationEmail: vi.fn(async () => ({ success: true, message: "sent" })) }));

import { GET as portalMeRoute } from "@/app/api/accountant/auth/me/route";
import { DELETE as deleteExpenseRoute } from "@/app/api/expenses/[id]/route";
import { POST as acceptRoute } from "@/app/api/invitations/accept/route";
import { GET as lookupRoute } from "@/app/api/invitations/lookup/route";
import { GET as meRoute } from "@/app/api/me/route";
import { GET as usersRoute, PATCH as patchUserRoute, POST as inviteRoute } from "@/app/api/settings/users/route";
import { GET as workspacesRoute } from "@/app/api/workspaces/route";
import { POST as switchRoute } from "@/app/api/workspaces/switch/route";
import Account from "@/db/models/Account";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import PushSubscription from "@/db/models/PushSubscription";
import User from "@/db/models/User";
import { loginAccountantUser, loginUser } from "@/db/repository/auth";
import { provisionCompany } from "@/db/repository/company-provisioning";
import { startRegistration, verifyRegistration } from "@/db/repository/registration";
import { updateCompanyStatus } from "@/db/repository/super-admin";
import updateUserPassword from "@/db/repository/updateUserPassword";
import { createI18nKey } from "@/lib/i18n/messages";
import { startSession } from "@/lib/session";
import { migrateAccounts } from "@/scripts/migrations/20261208-accounts";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeClient, makeCompany, makeExpense, makeUser, setCompanyOwner, TEST_PASSWORD } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const OLAVO = "olavo@secretary.test";
const ADMIN_ID = "65f000000000000000000001";

type World = { companyId: string; admin: { _id: unknown; email: string } };
let alpha: World;
let applux: World;

async function world(name: string): Promise<World> {
  const company = await makeCompany({ name });
  const admin = await makeUser({ companyId: company._id, role: "administrator", email: `admin@${name.toLowerCase()}.test` });
  await setCompanyOwner(company._id, admin._id);
  return { companyId: String(company._id), admin: { _id: admin._id, email: admin.email as string } };
}

const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

async function signIn(email: string, password = TEST_PASSWORD) {
  cookieJar.clear();
  const result = await loginUser(email, password);
  if (!result.success) throw new Error(result.message);
  await startSession(result.user);
  return result.user;
}

/** The admin of a company invites an email; returns the token of the link. */
async function invite(from: World, email: string, role: string): Promise<string> {
  const before = new Map(cookieJar);
  await signIn(from.admin.email);
  const response = await inviteRoute(request("/api/settings/users", "POST", { email, role }));
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBeLessThan(300);
  cookieJar.clear();
  before.forEach((value, name) => cookieJar.set(name, value));
  return new URL(body.data.invitationUrl).searchParams.get("invitationToken") as string;
}

async function patchUser(from: World, userId: unknown, patch: Record<string, unknown>) {
  const before = new Map(cookieJar);
  await signIn(from.admin.email);
  const response = await patchUserRoute(request("/api/settings/users", "PATCH", { userId: String(userId), ...patch }));
  cookieJar.clear();
  before.forEach((value, name) => cookieJar.set(name, value));
  return response;
}

const accept = (token: string, body: Record<string, unknown> = {}) => acceptRoute(request("/api/invitations/accept", "POST", { token, ...body }));
const me = async () => {
  const response = await meRoute(request("/api/me"));
  return { status: response.status, user: (await response.json()).user as { companyId: string; role: string; email: string } | undefined };
};
const switchTo = (companyId: string, portal = "crm") => switchRoute(request("/api/workspaces/switch", "POST", { companyId, portal }));
const memberOf = (company: World, email = OLAVO) => User.findOne({ email, companyId: company.companyId }).lean<{ _id: unknown; role: string; isEmailVerified: boolean; account_status: string; invitationStatus: string } | null>();

beforeAll(async () => {
  await startMongo();
  await Promise.all([User.init(), Account.init()]);
});
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  cookieJar.clear();
  requestHeaders.clear();
  sentCodes.length = 0;
  alpha = await world("Alpha");
  applux = await world("Applux");
});

describe("joining another company with the same email", () => {
  it("invites a person who already works elsewhere and adds the company to their account, with its own role", async () => {
    await makeUser({ companyId: alpha.companyId, role: "manager", email: OLAVO, name: "Olavo" });
    const token = await invite(applux, OLAVO, "secretary");

    const lookup = await (await lookupRoute(request(`/api/invitations/lookup?token=${token}`))).json();
    expect(lookup.invitation).toMatchObject({ email: OLAVO, hasAccount: true, signedIn: false });

    const response = await accept(token, { password: TEST_PASSWORD });
    expect(response.status).toBe(200);
    expect((await me()).user).toMatchObject({ companyId: applux.companyId, role: "secretary" });
    expect(await memberOf(alpha)).toMatchObject({ role: "manager", account_status: "active" });
    expect(await Account.countDocuments({ email: OLAVO })).toBe(1);
    // The same password opens both; the last company used is the one that opens.
    expect((await signIn(OLAVO)).companyId).toBe(applux.companyId);
  });

  it("is one click when already signed in with the invited email", async () => {
    await makeUser({ companyId: alpha.companyId, role: "manager", email: OLAVO });
    const token = await invite(applux, OLAVO, "technician");
    await signIn(OLAVO);
    const lookup = await (await lookupRoute(request(`/api/invitations/lookup?token=${token}`))).json();
    expect(lookup.invitation.signedIn).toBe(true);
    expect((await accept(token)).status).toBe(200);
    expect((await me()).user?.companyId).toBe(applux.companyId);
  });

  it("never lets the invitation link alone open or take over an existing account", async () => {
    await makeUser({ companyId: alpha.companyId, role: "administrator", email: OLAVO });
    const token = await invite(applux, OLAVO, "secretary");

    for (const body of [{}, { password: "Attacker1!", confirmPassword: "Attacker1!", name: "X" }, { password: "wrong-password" }]) {
      const response = await accept(token, body);
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ passwordRequired: true });
    }
    expect(cookieJar.size).toBe(0);
    // Signed in as somebody else (the inviting administrator): not a proof either.
    await signIn(applux.admin.email);
    expect((await accept(token)).status).toBe(401);
    expect((await loginUser(OLAVO, TEST_PASSWORD)).success).toBe(true);
    expect((await memberOf(applux))?.isEmailVerified).toBe(false);
  });

  it("creates the account at the first invitation, then reuses it for the second", async () => {
    const first = await invite(alpha, OLAVO, "technician");
    const second = await invite(applux, OLAVO, "secretary");
    expect((await accept(first, { name: "Olavo", password: "First-pass1", confirmPassword: "First-pass1" })).status).toBe(200);
    cookieJar.clear();
    expect((await accept(second, { password: "First-pass1" })).status).toBe(200);
    expect((await User.find({ email: OLAVO }).lean()).length).toBe(2);
    expect(await Account.countDocuments({ email: OLAVO })).toBe(1);
  });

  it("confirms a permanent deletion with the account's password (the membership row has none)", async () => {
    const token = await invite(applux, OLAVO, "manager");
    expect((await accept(token, { name: "Olavo", password: "First-pass1", confirmPassword: "First-pass1" })).status).toBe(200);
    await User.updateOne({ email: OLAVO, companyId: applux.companyId }, { $set: { role: "super_admin" } });
    const olavo = await signIn(OLAVO, "First-pass1");
    const expense = await makeExpense({ companyId: applux.companyId, userId: olavo.id });
    const remove = (password: string) =>
      deleteExpenseRoute(request(`/api/expenses/${expense._id}`, "DELETE", { password, deleteReason: "Entered twice by mistake" }), { params: Promise.resolve({ id: String(expense._id) }) });

    expect((await remove("not-the-password")).status).toBe(403);
    expect((await remove("First-pass1")).status).toBe(200);
  });

  it.each([
    ["a pending invitation elsewhere", { isEmailVerified: false, invitationStatus: "pending", invitationExpiresAt: new Date(Date.now() + 86_400_000) }, false],
    ["an expired invitation elsewhere", { isEmailVerified: false, invitationStatus: "expired" }, false],
    ["a registration never confirmed", { isEmailVerified: false, companyId: null }, false],
    ["a suspended membership elsewhere", { account_status: "suspended" }, true],
    ["a removed membership elsewhere", { accessRevokedAt: new Date(), invitationStatus: "revoked" }, true],
    ["an old account without a company", { account_status: "suspended", companyId: null }, true],
  ])("is not blocked by %s", async (_case, state, hasLogin) => {
    const other = await makeUser({ companyId: alpha.companyId, role: "manager", email: OLAVO });
    await User.updateOne({ _id: other._id }, { $set: state });

    const token = await invite(applux, OLAVO, "secretary");
    const response = await accept(token, hasLogin ? { password: TEST_PASSWORD } : { name: "Olavo", password: "First-pass1", confirmPassword: "First-pass1" });
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect((await me()).user).toMatchObject({ companyId: applux.companyId, role: "secretary" });
    expect(await User.findById(other._id).lean()).toMatchObject(state);
  });

  it("opens a second company by public sign-up and by the Super Admin", async () => {
    const started = await startRegistration(
      { companyName: "Olavo SARL", ownerName: "Olavo", email: alpha.admin.email, password: "New-passw0rd", locale: "fr", acceptTerms: true } as never,
      { locale: "fr" }
    );
    if (!started.success) throw new Error(started.message);
    const verified = await verifyRegistration({ token: started.data.token, code: sentCodes[0] });
    expect(verified.success, JSON.stringify(verified)).toBe(true);

    const provisioned = await provisionCompany(
      { companyName: "Third SARL", ownerName: "Admin", ownerEmail: alpha.admin.email, locale: "fr", industryKey: null, start: { kind: "trial" }, sendInvitation: false },
      { adminId: ADMIN_ID }
    );
    expect(provisioned.success, JSON.stringify(provisioned)).toBe(true);

    expect(await User.countDocuments({ email: alpha.admin.email })).toBe(3);
    expect(await User.countDocuments({ email: alpha.admin.email, companyId: alpha.companyId, role: "administrator", account_status: "active" })).toBe(1);
    // The emailed code proved the mailbox: the password typed at sign-up is now the password of the account.
    expect((await loginUser(alpha.admin.email, "New-passw0rd")).success).toBe(true);
    expect((await loginUser(alpha.admin.email, TEST_PASSWORD)).success).toBe(false);
  });

  it("lets two companies have the same person as a customer, even one who has an account", async () => {
    await makeUser({ companyId: alpha.companyId, role: "manager", email: OLAVO });
    await makeClient({ userId: alpha.admin._id as string, companyId: alpha.companyId, email: OLAVO });
    await makeClient({ userId: applux.admin._id as string, companyId: applux.companyId, email: OLAVO });
    expect(await Client.countDocuments({ email: OLAVO })).toBe(2);
  });
});

describe("switching company", () => {
  beforeEach(async () => {
    await makeUser({ companyId: alpha.companyId, role: "administrator", email: OLAVO });
    await accept(await invite(applux, OLAVO, "read_only"), { password: TEST_PASSWORD });
    await signIn(OLAVO);
  });

  it("lists only the person's companies and switches without signing in again", async () => {
    const third = await world("Gamma");
    const list = await (await workspacesRoute(request("/api/workspaces"))).json();
    expect(list.items.map((item: { name: string; role: string; current: boolean }) => [item.name, item.role, item.current])).toEqual([
      ["Alpha", "administrator", false],
      ["Applux", "read_only", true],
    ]);
    expect((await switchTo(alpha.companyId)).status).toBe(200);
    expect((await me()).user).toMatchObject({ companyId: alpha.companyId, role: "administrator" });
    expect((await switchTo(third.companyId)).status).toBe(404);
    expect((await me()).user?.companyId).toBe(alpha.companyId);
    cookieJar.clear();
    expect((await switchTo(alpha.companyId)).status).toBe(401);
  });

  it("keeps permissions and data of each company apart", async () => {
    await switchTo(alpha.companyId);
    const response = await usersRoute();
    expect(response.status).toBe(200);
    const emails = (await response.json()).users.map((user: { email: string }) => user.email);
    expect(emails).toContain(alpha.admin.email);
    expect(emails).not.toContain(applux.admin.email);
    // Administrator in Alpha, read-only in Applux.
    await switchTo(applux.companyId);
    expect((await inviteRoute(request("/api/settings/users", "POST", { email: "x@y.test", role: "manager" }))).status).toBe(403);
    // The membership of one company cannot be managed from another.
    expect((await patchUser(applux, (await memberOf(alpha))?._id, { account_status: "suspended" })).status).toBe(404);
  });

  it("refuses a write sent by a page opened in another company", async () => {
    await switchTo(alpha.companyId);
    requestHeaders.set("x-workspace-id", applux.companyId);
    const refused = await inviteRoute(request("/api/settings/users", "POST", { email: "x@y.test", role: "manager" }));
    expect(refused.status).toBe(401);
    expect((await refused.json()).message).toBe(createI18nKey("workspaces.errors.changed"));
    expect(await User.exists({ email: "x@y.test" })).toBeNull();
    requestHeaders.set("x-workspace-id", alpha.companyId);
    expect((await inviteRoute(request("/api/settings/users", "POST", { email: "x@y.test", role: "manager" }))).status).toBeLessThan(300);
  });

  it.each([
    ["suspended", { account_status: "suspended" }],
    ["removed", { revokeAccess: true }],
  ])("opens the other company when the person is %s in the open one, and lets them back in later", async (_case, patch) => {
    const member = await memberOf(applux);
    expect((await patchUser(applux, member?._id, patch)).status).toBe(200);

    expect((await me()).user).toMatchObject({ companyId: alpha.companyId, role: "administrator" });
    expect((await switchTo(applux.companyId)).status).toBe(404);
    expect((await signIn(OLAVO)).companyId).toBe(alpha.companyId);

    expect((await patchUser(applux, member?._id, "revokeAccess" in patch ? { revokeAccess: false } : { account_status: "active" })).status).toBe(200);
    expect((await switchTo(applux.companyId)).status).toBe(200);
  });

  it("asks a removed member to accept a new invitation", async () => {
    const member = await memberOf(applux);
    await patchUser(applux, member?._id, { revokeAccess: true });
    const token = await invite(applux, OLAVO, "secretary");
    expect((await switchTo(applux.companyId)).status).toBe(404);
    await signIn(OLAVO);
    expect((await accept(token)).status).toBe(200);
    expect(await memberOf(applux)).toMatchObject({ _id: member?._id, role: "secretary", invitationStatus: "accepted" });
  });

  it("is not affected by the suspension of another company", async () => {
    await updateCompanyStatus({ companyId: applux.companyId, status: "suspended", performedBy: ADMIN_ID });
    expect((await me()).user?.companyId).toBe(alpha.companyId);
    expect((await signIn(OLAVO)).companyId).toBe(alpha.companyId);
  });

  it("ends every session of the account after a password reset", async () => {
    // Whole seconds in the token: a session of an earlier second.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await updateUserPassword(OLAVO, "hash-of-a-new-password");
    expect((await switchTo(alpha.companyId)).status).toBe(401);
    expect((await me()).status).toBe(401);
  });

  it("never removes the owner of a company", async () => {
    await signIn(OLAVO);
    await switchTo(alpha.companyId);
    const response = await patchUserRoute(request("/api/settings/users", "PATCH", { userId: String(alpha.admin._id), revokeAccess: true }));
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe(createI18nKey("users.ownerCannotBeRemoved"));
  });
});

describe("external accountants", () => {
  const ACCOUNTANT = "fiduciaire@accountant.test";

  it("follow several companies, and may also have a CRM role elsewhere", async () => {
    await makeUser({ companyId: alpha.companyId, role: "external_accountant", email: ACCOUNTANT });
    await accept(await invite(applux, ACCOUNTANT, "external_accountant"), { password: TEST_PASSWORD });
    const own = await world("Fidu");
    cookieJar.clear();
    await accept(await invite(own, ACCOUNTANT, "manager"), { password: TEST_PASSWORD });
    expect((await me()).user).toMatchObject({ companyId: own.companyId, role: "manager" });

    // CRM → portal of Alpha → portal of Applux, one session at a time.
    const opened = await switchTo(alpha.companyId);
    expect((await opened.json()).data.redirectTo).toBe("/accountant-portal");
    expect([...cookieJar.keys()]).toEqual(["accountant-token"]);
    expect((await switchTo(applux.companyId, "accountant")).status).toBe(200);
    expect((await (await portalMeRoute()).json()).user.companyId).toBe(applux.companyId);

    await patchUser(applux, (await memberOf(applux, ACCOUNTANT))?._id, { account_status: "suspended" });
    expect((await (await portalMeRoute()).json()).user.companyId).toBe(alpha.companyId);

    const portal = await loginAccountantUser(ACCOUNTANT, TEST_PASSWORD);
    expect(portal.success && portal.user.companyId).toBe(alpha.companyId);
    expect((await signIn(ACCOUNTANT)).companyId).toBe(own.companyId);
  });
});

describe("migration 20261208-accounts", () => {
  it("creates one account per email with its login, and replaces the former indexes; safe to run again", async () => {
    await User.collection.createIndex({ email: 1 }, { unique: true, name: "email_1" });
    await PushSubscription.init();
    await PushSubscription.collection.createIndex({ endpoint: 1 }, { unique: true, name: "push_subscription_endpoint" });

    expect(await migrateAccounts({ apply: false })).toMatchObject({ emails: 2, accountsCreated: 2 });
    expect(await Account.countDocuments({})).toBe(0);

    // Deployed but not migrated yet: sign-in works, a second company for the same email is refused with a clear message.
    await signIn(applux.admin.email);
    const early = await inviteRoute(request("/api/settings/users", "POST", { email: alpha.admin.email, role: "manager" }));
    expect(early.status).toBe(400);
    expect((await early.json()).message).toBe(createI18nKey("users.emailBelongsAnotherCompany"));
    await Account.deleteMany({});

    const report = await migrateAccounts({ apply: true });
    expect(report.accountsCreated).toBe(2);
    expect(report.indexesDropped).toHaveLength(2);
    expect((await User.collection.indexes()).map((index) => index.name)).toEqual(expect.arrayContaining(["user_email_company"]));
    expect((await User.collection.indexes()).some((index) => index.name === "email_1")).toBe(false);
    expect((await loginUser(alpha.admin.email, TEST_PASSWORD)).success).toBe(true);
    expect(await migrateAccounts({ apply: true })).toMatchObject({ accountsCreated: 0, indexesDropped: [] });
    expect(await Company.countDocuments({})).toBe(2);
    expect(await CompanySubscription.countDocuments({})).toBe(0);
  });
});
