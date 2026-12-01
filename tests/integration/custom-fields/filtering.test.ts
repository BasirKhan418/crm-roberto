/**
 * M02/B3: cf.<key> list filters and list exports through the real routes.
 */
import * as XLSX from "xlsx";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Client from "@/db/models/Client";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import { scopedFilter } from "@/lib/tenant";
import { makeClient } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedClientFields, seedTenant, type SessionUser, type Tenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;

async function clientWith(tenant: Tenant, name: string, customFields: Record<string, unknown>) {
  const client = await makeClient({ userId: tenant.admin.id, companyId: tenant.companyId, fullName: name });
  await Client.collection.updateOne({ _id: client._id }, { $set: { customFields } });
  return client;
}

async function listNames(query: string) {
  const { GET } = await import("@/app/api/clients/route");
  const response = await GET(request(`/api/clients?limit=100&${query}`));
  const body = await response.json();
  return { status: response.status, body, names: (body.data ?? []).map((item: { fullName: string }) => item.fullName).sort() };
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await CustomFieldDefinition.init();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  await seedClientFields(A);
  await seedClientFields(B);
  await clientWith(A, "A-pro-big", { segment: "pro", surface: { value: 500, unit: "m²" }, employees: 50, since: "2020-03-01", site_code: "LUX-001" });
  await clientWith(A, "A-pro-small", { segment: "pro", surface: { value: 40, unit: "m²" }, employees: 3, since: "2025-06-15", site_code: "ESCH.*01" });
  await clientWith(A, "A-private", { segment: "private", surface: { value: 90, unit: "m²" }, employees: 1, since: "2026-01-10" });
  await clientWith(B, "B-pro", { segment: "pro", surface: { value: 500, unit: "m²" }, employees: 50, site_code: "LUX-001" });
  session.user = A.admin;
});

afterEach(() => {
  delete process.env.LIST_EXPORT_MAX_ROWS;
});

describe("cf.<key> list filters", () => {
  it("list value", async () => {
    expect((await listNames("cf.segment=pro")).names).toEqual(["A-pro-big", "A-pro-small"]);
    expect((await listNames("cf.segment=pro,private")).names).toEqual(["A-private", "A-pro-big", "A-pro-small"]);
  });

  it("number range", async () => {
    expect((await listNames("cf.employees.min=2&cf.employees.max=10")).names).toEqual(["A-pro-small"]);
  });

  it("amount_unit range on the value", async () => {
    expect((await listNames("cf.surface.min=80")).names).toEqual(["A-private", "A-pro-big"]);
  });

  it("date range", async () => {
    expect((await listNames("cf.since.min=2025-01-01&cf.since.max=2025-12-31")).names).toEqual(["A-pro-small"]);
  });

  it("text: case-insensitive and literal (regex characters escaped)", async () => {
    expect((await listNames("cf.site_code=lux")).names).toEqual(["A-pro-big"]);
    expect((await listNames(`cf.site_code=${encodeURIComponent(".*")}`)).names).toEqual(["A-pro-small"]);
  });

  it("combines with the existing filters", async () => {
    expect((await listNames("cf.segment=pro&search=small")).names).toEqual(["A-pro-small"]);
  });

  it("non-filterable key → 400", async () => {
    const result = await listNames("cf.vip=true");
    expect(result.status).toBe(400);
    expect(result.body.errors[0].field).toBe("cf.vip");
  });

  it("unknown key, bad value and operator injection → 400", async () => {
    expect((await listNames("cf.nope=1")).status).toBe(400);
    expect((await listNames("cf.employees=abc")).status).toBe(400);
    expect((await listNames(`cf.segment=${encodeURIComponent('{"$gt":""}')}`)).status).toBe(400);
    expect((await listNames("cf.$where=1")).status).toBe(400);
  });

  it("never returns another company's records", async () => {
    const result = await listNames("cf.site_code=LUX-001");
    expect(result.names).toEqual(["A-pro-big"]);
    session.user = B.admin;
    expect((await listNames("cf.site_code=LUX-001")).names).toEqual(["B-pro"]);
  });
});

describe("list exports", () => {
  async function exportClients(query: string) {
    const { GET } = await import("@/app/api/clients/export/route");
    return GET(request(`/api/clients/export?${query}`));
  }

  it("CSV with French headers and formatted custom columns", async () => {
    const response = await exportClients("format=csv&locale=fr&cf.segment=pro");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    const text = (await response.text()).replace(/^﻿/, "");
    const [header, ...lines] = text.split("\n");
    expect(header).toContain("Nom");
    expect(header).toContain("Code chantier");
    expect(header).toContain("Salariés");
    expect(lines).toHaveLength(2);
    expect(text).toContain("Professionnel");
    expect(text).toContain("500 m²");
    expect(text).not.toContain("B-pro");
  });

  it("XLSX with English headers", async () => {
    const response = await exportClients("format=xlsx&locale=en");
    expect(response.status).toBe(200);
    const workbook = XLSX.read(Buffer.from(await response.arrayBuffer()), { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json<Record<string, string>>(workbook.Sheets[workbook.SheetNames[0]]);
    expect(rows).toHaveLength(3);
    expect(Object.keys(rows[0])).toEqual(expect.arrayContaining(["Name", "Site code", "Segment", "Surface", "Employees", "Customer since"]));
  });

  it("omits definitions with includeInExport=false", async () => {
    await CustomFieldDefinition.updateOne({ companyId: A.companyId, key: "site_code" }, { $set: { includeInExport: false } });
    const text = await (await exportClients("format=csv&locale=en")).text();
    expect(text.split("\n")[0]).not.toContain("Site code");
  });

  it("413 above the configured row limit", async () => {
    process.env.LIST_EXPORT_MAX_ROWS = "2";
    const response = await exportClients("format=csv");
    expect(response.status).toBe(413);
    expect((await exportClients("format=csv&cf.segment=private")).status).toBe(200);
  });

  it("technician (no clients:export) → 403; bad format → 400", async () => {
    session.user = A.technician;
    expect((await exportClients("format=csv")).status).toBe(403);
    session.user = A.admin;
    expect((await exportClients("format=pdf")).status).toBe(400);
  });
});

describe("index usage (M02/T2)", () => {
  it("a custom-field-filtered client list uses a company index, not a COLLSCAN", async () => {
    const { indexes } = await expectIndexUsed(
      Client,
      scopedFilter(A.scope, "user", { $and: [{ "customFields.segment": { $in: ["pro"] } }, { "customFields.surface.value": { $gte: 80 } }] }),
      { createdAt: -1 }
    );
    expect(indexes.length).toBeGreaterThan(0);
  });
});
