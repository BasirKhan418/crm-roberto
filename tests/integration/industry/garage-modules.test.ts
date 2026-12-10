/**
 * Client QA G-09 (garage navigation): agenda, documents, projects and tasks come with the Business Center module,
 * tickets and expenses are their own modules. What a garage sees follows its licence, not its trade:
 * - a garage on the free trial gets all of them (the trial plan once had an empty module list: fixed in 3f597fca);
 * - a garage on Starter has expenses and tickets; Business Center and the construction licence (its workshop part:
 *   planning, mechanics, stock, supplier orders, photos) are the modules recommended for its trade.
 * Garage sector (section 4): the garage is a field-service trade, so it keeps the construction licence's workshop
 * modules and only the building-site tender import is hidden.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/emails/auth/sendInvitationEmail", () => ({ sendInvitationEmail: vi.fn(async () => ({ success: true })) }));

import User from "@/db/models/User";
import { listDiscoverableModules } from "@/db/repository/company-modules";
import { provisionCompany } from "@/db/repository/company-provisioning";
import { getCompanyEntitlementContext } from "@/lib/modules/entitlements";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import mongoose from "mongoose";

const ADMIN_ID = "65f000000000000000000001";
let sequence = 0;

beforeAll(async () => {
  await startMongo();
  await User.init();
});
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  await seedIndustryTemplates();
});

async function garage(start: { kind: "trial" } | { kind: "plan"; planKey: string; billingCycle: "monthly" }) {
  sequence += 1;
  const result = await provisionCompany(
    { companyName: `Garage ${sequence}`, ownerName: "Owner", ownerEmail: `garage-${sequence}@garage.test`, locale: "fr", industryKey: "garage", start, sendInvitation: false },
    { adminId: ADMIN_ID }
  );
  if (!result.success) throw new Error(JSON.stringify(result));
  return new mongoose.Types.ObjectId(result.data.companyId);
}

async function shown(companyId: mongoose.Types.ObjectId, key: string) {
  const context = await getCompanyEntitlementContext(companyId, { fresh: true });
  return context!.entitlements.modules[key]?.entitled === true && !context!.entitlements.hiddenModuleKeys.includes(key);
}

describe("G-09 garage modules", () => {
  it("a garage on the free trial has Business Center (agenda, documents, projects, tasks), tickets and expenses", async () => {
    const id = await garage({ kind: "trial" });
    for (const key of ["businessCenter", "tickets", "expenses", "construction"]) expect(await shown(id, key), key).toBe(true);
    expect(await shown(id, "aiTenderImport")).toBe(false);
  });

  it("a garage on Starter has tickets and expenses, and is offered Business Center and the workshop licence", async () => {
    const id = await garage({ kind: "plan", planKey: "starter", billingCycle: "monthly" });
    expect(await shown(id, "tickets")).toBe(true);
    expect(await shown(id, "expenses")).toBe(true);
    expect(await shown(id, "businessCenter")).toBe(false);

    const offered = (await listDiscoverableModules(id))!;
    expect(offered[0]).toMatchObject({ key: "businessCenter", recommended: true });
    expect(offered.filter((item) => item.recommended).map((item) => item.key).sort()).toEqual(["businessCenter", "construction"]);
    // The building-site tender import is hidden for the trade: still requestable, offered last.
    expect(offered.at(-1)?.key).toBe("aiTenderImport");
  });
});
