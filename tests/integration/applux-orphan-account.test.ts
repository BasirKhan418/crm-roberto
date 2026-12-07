/**
 * Regression (APPLUX, 2026-12-06): a suspended user whose company had disappeared kept its email locked.
 * - Super Admin "Create company" with that email answered "email already in use";
 * - the public sign-up refused the email the same way;
 * - "forgot password" silently created an empty company named after the person.
 * Each case must now succeed (create / sign up) or do nothing (forgot password).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/emails/platform/platformEmails", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendPlatformEmail: vi.fn(async () => undefined),
}));
vi.mock("@/emails/auth/sendInvitationEmail", () => ({ sendInvitationEmail: vi.fn(async () => ({ success: true })) }));

import Company from "@/db/models/Company";
import User from "@/db/models/User";
import { provisionCompany } from "@/db/repository/company-provisioning";
import { openCrmMembership } from "@/db/repository/auth";
import { startRegistration } from "@/db/repository/registration";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const EMAIL = "info@applux.lu";
const ADMIN_ID = "65f000000000000000000001";

beforeAll(async () => {
  await startMongo();
  await User.init();
});

afterAll(async () => {
  await stopMongo();
});

/** The APPLUX state: a verified, suspended administrator left without any company. */
async function seedOrphan() {
  await clearDb();
  await User.create({ name: "Roberto Borges", email: EMAIL, password: "argon2-placeholder-hash", isEmailVerified: true, role: "administrator", account_status: "suspended", invitationStatus: "accepted" });
}

describe("APPLUX: an account left without a company does not lock its email", () => {
  beforeEach(seedOrphan);

  it("Super Admin can create the company with that email", async () => {
    const result = await provisionCompany(
      { companyName: "APPLUX", ownerName: "Roberto Borges", ownerEmail: EMAIL, locale: "fr", industryKey: null, start: { kind: "trial" }, sendInvitation: false },
      { adminId: ADMIN_ID }
    );
    expect(result.success, JSON.stringify(result)).toBe(true);
    const company = await Company.findOne({ name: "APPLUX" }).lean<{ _id: unknown; ownerUserId: unknown }>();
    const owner = await User.findOne({ email: EMAIL, companyId: company?._id }).lean<{ _id: unknown; account_status: string }>();
    expect(String(company?.ownerUserId)).toBe(String(owner?._id));
    expect(owner?.account_status).toBe("active");
  });

  it("the customer can start a public registration with that email", async () => {
    const result = await startRegistration(
      { companyName: "APPLUX", ownerName: "Roberto Borges", email: EMAIL, password: "Str0ng!Passw0rd", locale: "fr", acceptTerms: true } as never,
      { locale: "fr" }
    );
    expect(result.success, JSON.stringify(result)).toBe(true);
  });

  it("forgot password does not create a placeholder company", async () => {
    await openCrmMembership(EMAIL, { createIfMissing: false });
    expect(await Company.countDocuments({})).toBe(0);
  });
});
