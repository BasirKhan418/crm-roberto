/**
 * M02/B3 + T3: list exports and cf.<key> filters over HTTP (Alpha only).
 * The 413 row-limit case runs in tests/integration/custom-fields/filtering.test.ts with a small
 * LIST_EXPORT_MAX_ROWS (the shared test server keeps the default 10 000).
 */
import { expect, test } from "@playwright/test";
import * as XLSX from "xlsx";

import { alpha, as, expectStatus, send } from "./helpers";

const ENTITIES = ["clients", "suppliers", "catalogue", "quotes", "invoices"] as const;

test.describe("GET /api/<entity>/export", () => {
  for (const entity of ENTITIES) {
    test(`${entity}: 401 without session, 403 for a role without export, CSV 200 for admin`, async ({ request }) => {
      await expectStatus(await send(request, "GET", `/api/${entity}/export?format=csv`), 401);
      await expectStatus(await send(request, "GET", `/api/${entity}/export?format=csv`, as(alpha, "technician")), 403);
      const response = await send(request, "GET", `/api/${entity}/export?format=csv&locale=en`, as(alpha));
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toContain("text/csv");
      expect(response.headers()["content-disposition"]).toContain("attachment");
    });
  }

  test("clients CSV in French has the custom columns with French headers", async ({ request }) => {
    const response = await send(request, "GET", "/api/clients/export?format=csv&locale=fr", as(alpha));
    expect(response.status()).toBe(200);
    const header = (await response.text()).replace(/^﻿/, "").split("\n")[0];
    expect(header).toContain("Nom");
    expect(header).toContain("Code chantier");
    expect(header).toContain("Segment");
    expect(header).toContain("Surface");
  });

  test("clients XLSX is a workbook with the custom columns", async ({ request }) => {
    const response = await send(request, "GET", "/api/clients/export?format=xlsx&locale=fr", as(alpha));
    expect(response.status()).toBe(200);
    const workbook = XLSX.read(await response.body(), { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json<Record<string, string>>(workbook.Sheets[workbook.SheetNames[0]], { header: 1 }) as unknown as string[][];
    expect(rows[0]).toEqual(expect.arrayContaining(["Nom", "Code chantier", "Segment", "Surface"]));
  });

  test("400 on an unknown format and on a non-filterable custom filter", async ({ request }) => {
    await expectStatus(await send(request, "GET", "/api/clients/export?format=pdf", as(alpha)), 400);
    await expectStatus(await send(request, "GET", "/api/clients/export?format=csv&cf.unknown_key=1", as(alpha)), 400);
  });
});

test.describe("cf.<key> filters on the list routes", () => {
  test("filterable key → 200; unknown key → 400; injection → 400", async ({ request }) => {
    const ok = await send(request, "GET", "/api/clients?cf.segment=pro", as(alpha));
    expect(ok.status()).toBe(200);
    await expectStatus(await send(request, "GET", "/api/clients?cf.nope=1", as(alpha)), 400);
    await expectStatus(await send(request, "GET", `/api/clients?cf.segment=${encodeURIComponent('{"$gt":""}')}`, as(alpha)), 400);
    for (const entity of ["suppliers", "catalogue", "quotes", "invoices"]) {
      await expectStatus(await send(request, "GET", `/api/${entity}?cf.nope=1`, as(alpha)), 400);
    }
  });
});
