/**
 * Account recovery (Super Admin → Accounts): find a person's records and archive the ones left without a live
 * workspace. Only a clean-up: an email is never locked (tests/integration/multi-company).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import User from "@/db/models/User";
import { lookupAccounts, releaseAccount } from "@/db/repository/account-recovery";
import { ensureUserCompanyContext } from "@/db/repository/company";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(async () => {
  await startMongo();
  await User.init();
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
});

async function makeUser(email: string, extra: Record<string, unknown> = {}) {
  return User.create({ name: "Roberto Borges", email, password: "argon2-placeholder-hash", isEmailVerified: true, role: "administrator", ...extra });
}

async function makeCompany(owner: mongoose.Types.ObjectId, extra: Record<string, unknown> = {}) {
  const company = await Company.create({ name: "Company", slug: `c-${new mongoose.Types.ObjectId()}`, status: "active", ownerUserId: owner, ...extra });
  await User.updateOne({ _id: owner }, { $set: { companyId: company._id } });
  return company;
}

const stateOf = async (email: string) => (await lookupAccounts(email)).accounts.find((account) => account.email === email)?.workspace.state;
const release = (userId: unknown) => releaseAccount({ userId: String(userId), actor: { adminId: String(new mongoose.Types.ObjectId()), reason: "super_admin" } });

describe("account recovery", () => {
  it("archives a suspended account without a company under a placeholder address", async () => {
    const user = await makeUser("info@applux.lu", { account_status: "suspended" });

    expect(await stateOf("info@applux.lu")).toBe("none");

    expect((await release(user._id)).success).toBe(true);
    expect(await User.exists({ email: "info@applux.lu" })).toBeNull();

    const kept = await User.findById(user._id).lean<{ email: string; releasedEmail: string; releasedAt: Date; account_status: string }>();
    expect(kept?.releasedEmail).toBe("info@applux.lu");
    expect(kept?.releasedAt).toBeInstanceOf(Date);
    expect(kept?.account_status).toBe("suspended");
    expect(kept?.email).toMatch(/@released\.robyhub\.invalid$/);
    expect(await AuditLog.countDocuments({ entityId: String(user._id), action: "archived" })).toBe(1);
  });

  it("treats an account whose company was deleted, or no longer exists, as orphaned", async () => {
    const deleted = await makeUser("deleted@example.com");
    await makeCompany(deleted._id, { deletedAt: new Date(), status: "suspended" });
    const missing = await makeUser("missing@example.com", { companyId: new mongoose.Types.ObjectId() });

    expect(await stateOf("deleted@example.com")).toBe("deleted");
    expect(await stateOf("missing@example.com")).toBe("missing");
    expect(missing).toBeTruthy();
  });

  it("keeps the email of an account with a live workspace", async () => {
    const user = await makeUser("live@example.com");
    const company = await makeCompany(user._id, { signupSource: "admin" });
    // A raw insert is enough to mark the workspace as used.
    await mongoose.connection.db!.collection(Client.collection.collectionName).insertOne({ companyId: company._id, name: "A client" });

    expect(await stateOf("live@example.com")).toBe("live");
    const refused = await release(user._id);
    expect(refused.success).toBe(false);
    expect(await User.exists({ email: "live@example.com" })).toBeTruthy();
  });

  it("releases an account whose only workspace is an empty placeholder, and closes it", async () => {
    const user = await makeUser("placeholder@example.com", { account_status: "suspended" });
    const company = await makeCompany(user._id);

    expect(await stateOf("placeholder@example.com")).toBe("placeholder");

    const released = await release(user._id);
    expect(released.success).toBe(true);
    expect(await User.exists({ email: "placeholder@example.com" })).toBeNull();
    const closed = await Company.findById(company._id).lean<{ deletedAt: Date | null; status: string }>();
    expect(closed?.deletedAt).toBeInstanceOf(Date);
    expect(closed?.status).toBe("suspended");
  });

  it("finds accounts by current email, released email and name", async () => {
    const user = await makeUser("info@applux.lu", { account_status: "suspended" });
    await release(user._id);
    await makeUser("support@applux.lu");

    const byEmail = await lookupAccounts("applux");
    expect(byEmail.accounts.map((account) => account.releasedEmail ?? account.email).sort()).toEqual(["info@applux.lu", "support@applux.lu"]);
    const released = byEmail.accounts.find((account) => account.releasedEmail === "info@applux.lu");
    expect(released?.releasable).toBe(false);
    expect(released?.releasedAt).not.toBeNull();
    expect((await lookupAccounts("roberto")).accounts).toHaveLength(2);
    expect((await lookupAccounts("ap")).accounts).toHaveLength(0);
  });

  it("never creates a workspace for a read-only lookup or for a suspended account", async () => {
    const reader = await makeUser("reader@example.com");
    const lookup = await ensureUserCompanyContext({ userId: String(reader._id), createIfMissing: false });
    expect(lookup.success).toBe(true);
    expect(await Company.countDocuments({})).toBe(0);

    const suspended = await makeUser("suspended@example.com", { account_status: "suspended" });
    const refused = await ensureUserCompanyContext({ userId: String(suspended._id) });
    expect(refused.success).toBe(false);
    expect(await Company.countDocuments({})).toBe(0);

    // An active legacy account without a company still gets one (unchanged self-heal).
    const legacy = await makeUser("legacy@example.com");
    expect((await ensureUserCompanyContext({ userId: String(legacy._id) })).success).toBe(true);
    expect(await Company.countDocuments({})).toBe(1);
  });
});
