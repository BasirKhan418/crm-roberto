/**
 * Garage sector, phase 3 slice 3 (§9, §15): the default VAT treatment of claims. Saved by settings:manage only,
 * applied to new claims that do not choose one, still changeable on each claim. Other trades get 404.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Vehicle from "@/db/models/Vehicle";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as getSettings, PUT as putSettings } from "@/app/api/claims/settings/route";
import { POST as createRoute } from "@/app/api/claims/route";

let A: Tenant;
let martin: string;
let clio: string;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  clio = String(
    (await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", createdBy: new mongoose.Types.ObjectId(A.admin.id) }))._id
  );
});

const newClaim = async (extra: Record<string, unknown> = {}) => (await (await createRoute(request("/api/claims", "POST", { type: "glass", clientId: martin, vehicleId: clio, ...extra }))).json()).item;

describe("claim settings", () => {
  it("defaults to the insurer paying VAT, saves the company default and applies it to new claims", async () => {
    expect((await (await getSettings()).json()).settings).toEqual({ vatTreatment: "insurer_pays_vat" });
    expect((await putSettings(request("/api/claims/settings", "PUT", { vatTreatment: "nope" }))).status).toBe(400);
    const saved = await putSettings(request("/api/claims/settings", "PUT", { vatTreatment: "customer_pays_vat" }));
    expect(saved.status).toBe(200);
    expect((await (await getSettings()).json()).settings).toEqual({ vatTreatment: "customer_pays_vat" });
    expect((await newClaim()).vatTreatment).toBe("customer_pays_vat");
    expect((await newClaim({ vatTreatment: "insurer_pays_vat" })).vatTreatment).toBe("insurer_pays_vat");
  });

  it("is saved by settings:manage only and hidden from other trades", async () => {
    session.user = A.technician;
    expect((await putSettings(request("/api/claims/settings", "PUT", { vatTreatment: "customer_pays_vat" }))).status).toBe(403);
    session.user = A.admin;
    await Company.updateOne({ _id: A.companyId }, { $set: { industryKey: "construction" } });
    expect((await getSettings()).status).toBe(404);
  });
});
