/**
 * Garage sector, phase 5 slice 1 (§4, §19): POST /api/vehicles/identify through the REAL route handler, OCR stubbed.
 * - certificate codes read without the AI option; the AI step runs only with "Garage AI assistant" and keeps only
 *   values printed in the OCR text (the fixture invents a year: dropped);
 * - file checks (missing, type, size), signed-in users only, non-garage companies get 404; nothing is stored.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});
const ocr = { text: "" };
vi.mock("@/lib/garage/ocr", () => ({ recognizeScanText: vi.fn(async () => ocr.text) }));

import { POST as identifyRoute } from "@/app/api/vehicles/identify/route";

let A: Tenant;
const previousMock = process.env.AI_MOCK;

function upload(file: File | null) {
  const form = new FormData();
  if (file) form.append("file", file);
  return identifyRoute(new NextRequest(new URL("/api/vehicles/identify", "http://localhost"), { method: "POST", body: form }));
}
const photo = (type = "image/jpeg", size = 2000) => new File([new Uint8Array(size)], "carte-grise.jpg", { type });

beforeAll(async () => {
  await startMongo();
  process.env.AI_MOCK = "1";
});
afterAll(async () => {
  await stopMongo();
  if (previousMock === undefined) delete process.env.AI_MOCK;
  else process.env.AI_MOCK = previousMock;
});
beforeEach(async () => {
  await clearDb();
  resetMemoryRateLimits();
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  ocr.text = ["A AB 1234", "D.1 VOLKSWAGEN", "E WVWZZZAUZKW123456", "P.3 GAZOLE", "Golf", "Bleu nuit"].join("\n");
});

describe("vehicle identification", () => {
  it("reads the certificate without the AI option", async () => {
    const response = await upload(photo());
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const item = (await response.json()).item;
    expect(item.aiUsed).toBe(false);
    expect(item.fields).toEqual({
      plate: { value: "AB 1234", source: "certificate", confidence: "high" },
      make: { value: "VOLKSWAGEN", source: "certificate", confidence: "high" },
      vin: { value: "WVWZZZAUZKW123456", source: "certificate", confidence: "high" },
      fuel: { value: "diesel", source: "certificate", confidence: "high" },
    });
  });

  it("with the AI option keeps only values printed in the text", async () => {
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.aiGarageAssist": true } });
    const item = (await (await upload(photo())).json()).item;
    expect(item.aiUsed).toBe(true);
    expect(item.fields.model).toEqual({ value: "GOLF", source: "ai", confidence: "medium" });
    expect(item.fields.colour).toEqual({ value: "Bleu nuit", source: "ai", confidence: "medium" });
    expect(item.fields.make.source).toBe("certificate");
    expect(item.fields.manufactureYear).toBeUndefined();
  });

  it("checks the file, the rights and the trade", async () => {
    expect((await upload(null)).status).toBe(400);
    expect((await upload(photo("application/zip"))).status).toBe(400);
    expect((await upload(photo("image/png", 11 * 1024 * 1024))).status).toBe(400);
    ocr.text = "";
    expect((await (await upload(photo())).json()).item).toEqual({ fields: {}, textFound: false, aiUsed: false });

    session.user = null;
    expect((await upload(photo())).status).toBe(401);

    const builder = await seedTenant("Bâtiment SA");
    session.user = builder.admin;
    expect((await upload(photo())).status).toBe(404);
  });
});
