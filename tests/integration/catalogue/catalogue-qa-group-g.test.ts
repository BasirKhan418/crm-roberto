/**
 * Client QA group G (catalogue):
 * - G-01: a service without cost price or attachment saves on the first try, exactly as the form sends it;
 * - G-02: a blank cost price is "unknown" (no margin), an explicit 0 is a real cost (100 % margin);
 * - G-04: the summary cards' figures cover every matching item, not only the page on screen.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CatalogueItem from "@/db/models/Catelogue";
import { makeCatalogueItem } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;

beforeAll(startMongo);
afterAll(stopMongo);

beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Catalogue QA");
  session.user = A.admin;
});

/** The body CatalogueItemModal sends for "New item" with only name, type and price filled in. */
const formBody = (overrides: Record<string, unknown> = {}) => ({
  name: "Pose carrelage",
  type: "service",
  priceExcludingTax: 12050,
  costPriceExcludingTax: null,
  vatRate: 17,
  currency: "EUR",
  attachmentUrl: null,
  attachmentKey: null,
  attachmentMimeType: null,
  attachmentName: null,
  customFields: {},
  ...overrides,
});

async function create(body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/catalogue/route");
  const response = await POST(request("/api/catalogue", "POST", body));
  return { status: response.status, json: (await response.json()) as { success: boolean; message?: string; data?: Record<string, unknown> } };
}

async function list(query = "") {
  const { GET } = await import("@/app/api/catalogue/route");
  const response = await GET(request(`/api/catalogue${query}`));
  return (await response.json()) as {
    data: Array<Record<string, unknown>>;
    pagination: { total: number };
    summary: { total: number; products: number; services: number; averagePriceExcludingTax: number | null };
  };
}

describe("G-01 optional fields on a new catalogue item", () => {
  it("saves a service without cost price or attachment on the first request, once", async () => {
    const { status, json } = await create(formBody());
    expect(status).toBe(201);
    expect(json.success).toBe(true);
    expect(await CatalogueItem.countDocuments({ companyId: A.companyId, name: "Pose carrelage" })).toBe(1);

    const stored = await CatalogueItem.findOne({ companyId: A.companyId }).lean<Record<string, unknown>>();
    expect(stored?.costPriceExcludingTax ?? null).toBeNull();
    expect(stored?.attachmentUrl ?? null).toBeNull();
  });

  it("returns a translation key, never Zod's English text, when a field is wrong", async () => {
    const { status, json } = await create(formBody({ name: "", attachmentUrl: 12 }));
    expect(status).toBe(400);
    expect(json.message).toMatch(/^__i18n__:validation\./);
  });
});

describe("G-02 margin needs a known cost price", () => {
  it("gives no margin when the cost is blank, and 100 % when the cost is an explicit 0", async () => {
    await create(formBody({ name: "Sans coût" }));
    await create(formBody({ name: "Coût zéro", costPriceExcludingTax: 0 }));
    await create(formBody({ name: "Coût connu", costPriceExcludingTax: 9000 }));

    const rows = new Map((await list()).data.map((row) => [row.name, row]));
    expect(rows.get("Sans coût")?.marginPct).toBeNull();
    expect(rows.get("Sans coût")?.costPriceExcludingTax).toBeNull();
    expect(rows.get("Coût zéro")?.marginPct).toBe(100);
    expect(rows.get("Coût connu")?.marginPct).toBeCloseTo(25.31, 2);
  });
});

describe("G-04 catalogue summary", () => {
  it("counts products and services and averages prices over every matching item, not only the page", async () => {
    for (let i = 0; i < 3; i += 1) {
      await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: `Produit ${i}`, type: "product", priceExcludingTax: 1000 });
    }
    for (let i = 0; i < 9; i += 1) {
      await makeCatalogueItem({ userId: A.admin.id, companyId: A.companyId, name: `Service ${i}`, type: "service", priceExcludingTax: 3000 });
    }

    const page = await list("?limit=5&page=1");
    expect(page.data).toHaveLength(5);
    expect(page.summary).toEqual({ total: 12, products: 3, services: 9, averagePriceExcludingTax: 2500 });

    const services = await list("?type=service&limit=5");
    expect(services.summary).toEqual({ total: 9, products: 0, services: 9, averagePriceExcludingTax: 3000 });

    const none = await list("?search=nothing-matches");
    expect(none.summary).toEqual({ total: 0, products: 0, services: 0, averagePriceExcludingTax: null });
  });
});
