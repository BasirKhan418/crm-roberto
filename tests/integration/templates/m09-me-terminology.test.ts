/**
 * M09/F1 (T2): GET /api/me `user.terminology` (additive key) through the real route handler (session mocked).
 * - no terminology → {} (default labels in the UI), every existing key still present;
 * - CompanySettings.terminology over the applied template's terminology, per key and locale (lib/terminology.ts);
 * - tenant: another company's terminology never leaks;
 * - a failing terminology load never fails /api/me (empty map).
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getMe } from "@/app/api/me/route";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import * as industryTemplates from "@/db/repository/industry-templates";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";
import { makeCompany } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const session = vi.hoisted(() => ({ companyId: null as string | null }));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));

vi.mock("@/utils/middlewares/checkMe", () => ({
  default: async () => ({
    success: true,
    message: "ok",
    user: {
      id: "507f1f77bcf86cd799439011",
      name: "Admin",
      email: "admin@terms.test",
      locale: "en",
      role: "administrator",
      companyId: session.companyId,
      featureFlags: {},
      hiddenModules: [],
      licence: null,
    },
  }),
}));

async function me() {
  const response = await getMe(new NextRequest("http://localhost/api/me"));
  expect(response.status).toBe(200);
  return (await response.json()).user as Record<string, unknown> & { terminology: Record<string, { en?: string; fr?: string }> };
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await seedIndustryTemplates();
  vi.restoreAllMocks();
});

describe("GET /api/me terminology", () => {
  it("a company without terminology gets an empty map; the existing keys are unchanged", async () => {
    const company = await makeCompany();
    session.companyId = String(company._id);
    const user = await me();
    expect(user.terminology).toEqual({});
    for (const key of ["id", "name", "email", "role", "companyId", "featureFlags", "hiddenModules", "modulePermissions"]) expect(user).toHaveProperty(key);
  });

  it("company terminology wins over the applied construction template, per key and locale", async () => {
    const company = await makeCompany();
    await Company.updateOne({ _id: company._id }, { $set: { industryKey: "construction", appliedTemplates: [{ key: "construction", version: 1, appliedAt: new Date() }] } });
    await CompanySettings.updateOne(
      { companyId: company._id },
      { $set: { companyId: company._id, terminology: { project: { en: "Building site", fr: "" } } } },
      { upsert: true }
    );
    session.companyId = String(company._id);
    const { terminology } = await me();
    expect(terminology.project).toEqual({ en: "Building site", fr: "Chantier" });
    expect(terminology.projects).toEqual({ en: "Job sites", fr: "Chantiers" });
    expect(terminology.tasks).toEqual({ en: "Work orders", fr: "Ordres de travail" });
  });

  it("never returns another company's terminology", async () => {
    const other = await makeCompany();
    await CompanySettings.updateOne({ companyId: other._id }, { $set: { companyId: other._id, terminology: { project: { en: "Secret", fr: "Secret" } } } }, { upsert: true });
    const mine = await makeCompany();
    session.companyId = String(mine._id);
    expect((await me()).terminology).toEqual({});
  });

  it("no company → empty map; a failing load never fails /api/me", async () => {
    session.companyId = null;
    expect((await me()).terminology).toEqual({});

    const company = await makeCompany();
    session.companyId = String(company._id);
    vi.spyOn(industryTemplates, "loadTerminologySources").mockRejectedValueOnce(new Error("boom"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await me()).terminology).toEqual({});
    expect(warn).toHaveBeenCalled();
    expect(mongoose.connection.readyState).toBe(1);
  });
});
