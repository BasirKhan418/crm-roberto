/**
 * M09/B5: company module settings, module discovery, module requests and the Super Admin request list.
 *  - GET /api/settings/modules + /catalogue shapes (no prices on the settings list, integer cents on the catalogue).
 *  - PATCH: standard_user / manager → 403; core module → 400; not entitled / unknown / duplicates / extra field → 400.
 *  - Hide ≠ disable: hiding "tickets" on Alpha (no other spec hides it) keeps GET /api/tickets at 200 and lists it
 *    in /api/me hiddenModules; the previous hidden list is restored in `finally`.
 *  - POST /request: a discoverable module → 201, listed in GET /api/admin/module-requests and counted in the admin
 *    badge (M09-D13); already entitled → 409; unknown → 404; invalid body → 400.
 *  - GET /api/admin/module-requests: CRM cookie → 403, invalid query → 400.
 *  - Gamma (suspended) → 403 on every company route.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, gamma, send, superAdmin } from "../helpers";

const I18N = "__i18n__:";
const localized = z.object({ en: z.string(), fr: z.string() }).strict();
const moduleRow = z
  .object({
    key: z.string(),
    name: localized,
    description: localized,
    category: z.enum(["core", "standard", "paid", "addon", "vertical"]).or(z.string()),
    entitled: z.boolean(),
    hidden: z.boolean(),
    reason: z.string(),
    readOnly: z.boolean(),
    includedInPlan: z.boolean(),
    isAddon: z.boolean(),
  })
  .strict();
const viewSchema = z.object({
  modules: z.array(moduleRow).min(1),
  hiddenModuleKeys: z.array(z.string()),
  licence: z.object({
    planKey: z.string().nullable(),
    planName: localized.nullable(),
    status: z.string(),
    source: z.enum(["subscription", "legacy"]),
    limits: z.object({ maxUsers: z.number().nullable(), storageGb: z.number().nullable() }).passthrough(),
    usage: z.object({ users: z.number().int().min(0), storageGb: z.number().min(0) }).strict(),
  }).passthrough(),
});
const catalogueItem = z
  .object({
    key: z.string(),
    name: localized,
    description: localized,
    category: z.string(),
    dependsOn: z.array(z.string()),
    prices: z.object({ monthlyCents: z.number().int().nullable(), yearlyCents: z.number().int().nullable(), currency: z.string() }).strict(),
    trialDays: z.number().int().min(0),
    // G-09: the company's trade asks for this module.
    recommended: z.boolean(),
  })
  .strict();
const requestItem = z
  .object({
    id: z.string(),
    companyId: z.string(),
    companyName: z.string(),
    companySlug: z.string().nullable(),
    moduleKey: z.string(),
    message: z.string().nullable(),
    requestedBy: z.object({ id: z.string(), name: z.string().nullable(), email: z.string().nullable() }).strict().nullable(),
    requestedAt: z.string(),
  })
  .strict();

async function hiddenOf(api: APIRequestContext, company = alpha): Promise<string[]> {
  const response = await send(api, "GET", "/api/settings/modules", as(company));
  expect(response.status()).toBe(200);
  return viewSchema.parse((await response.json()).item).hiddenModuleKeys;
}

test.describe("M09/B5 GET /api/settings/modules + catalogue", () => {
  test("401 without a session; 403 for suspended Gamma", async ({ request }) => {
    for (const url of ["/api/settings/modules", "/api/settings/modules/catalogue"]) {
      expect((await send(request, "GET", url, {})).status()).toBe(401);
      expect((await send(request, "GET", url, as(gamma))).status()).toBe(403);
    }
    expect((await send(request, "PATCH", "/api/settings/modules", as(gamma), { hiddenModuleKeys: [] })).status()).toBe(403);
    expect((await send(request, "POST", "/api/settings/modules/request", as(gamma), { moduleKey: "construction" })).status()).toBe(403);
  });

  test("view shape: Alpha on the business plan, core modules entitled and included, licence with usage", async ({ request }) => {
    const response = await send(request, "GET", "/api/settings/modules", as(alpha));
    expect(response.status()).toBe(200);
    const view = viewSchema.parse((await response.json()).item);
    expect(view.licence).toMatchObject({ planKey: "business", source: "subscription" });
    expect(view.licence.usage.users).toBeGreaterThan(0);
    const tickets = view.modules.find((row) => row.key === "tickets");
    expect(tickets).toMatchObject({ entitled: true, includedInPlan: true });
    for (const row of view.modules.filter((entry) => entry.category === "core")) expect(row).toMatchObject({ entitled: true, includedInPlan: true });
    expect(JSON.stringify(view.modules)).not.toContain("Cents");
  });

  test("catalogue: only non-core, not yet entitled modules, integer cents", async ({ request }) => {
    for (const company of [alpha, beta]) {
      const [catalogue, view] = await Promise.all([
        send(request, "GET", "/api/settings/modules/catalogue", as(company)),
        send(request, "GET", "/api/settings/modules", as(company)),
      ]);
      expect(catalogue.status()).toBe(200);
      const items = z.array(catalogueItem).parse((await catalogue.json()).items);
      const modules = viewSchema.parse((await view.json()).item).modules;
      for (const item of items) {
        expect(item.category).not.toBe("core");
        expect(modules.find((row) => row.key === item.key)?.entitled ?? false).toBe(false);
      }
    }
  });
});

test.describe("M09/B5 PATCH /api/settings/modules", () => {
  test("403 for standard_user and manager (administrator only)", async ({ request }) => {
    for (const role of ["standard_user", "manager"] as const) {
      const response = await send(request, "PATCH", "/api/settings/modules", as(alpha, role), { hiddenModuleKeys: ["tickets"] });
      expect(response.status(), role).toBe(403);
    }
    expect(await hiddenOf(request)).not.toContain("tickets");
  });

  test("400: core module, not entitled module, unknown key, duplicates, extra field, wrong type", async ({ request }) => {
    const before = await hiddenOf(request);
    await expectStatus(await send(request, "PATCH", "/api/settings/modules", as(alpha), { hiddenModuleKeys: ["quotes"] }), 400, I18N + "settingsModules.errors.cannotHideCore");
    await expectStatus(await send(request, "PATCH", "/api/settings/modules", as(alpha), { hiddenModuleKeys: ["zzUnknownModule"] }), 400, I18N + "settingsModules.errors.unknownModule");
    // Beta (starter) is not entitled to construction.
    await expectStatus(await send(request, "PATCH", "/api/settings/modules", as(beta), { hiddenModuleKeys: ["construction"] }), 400, I18N + "settingsModules.errors.cannotHideNotEntitled");
    await expectValidationError(await send(request, "PATCH", "/api/settings/modules", as(alpha), { hiddenModuleKeys: ["tickets", "tickets"] }), "hiddenModuleKeys");
    await expectValidationError(await send(request, "PATCH", "/api/settings/modules", as(alpha), { hiddenModuleKeys: "tickets" }), "hiddenModuleKeys");
    expect((await send(request, "PATCH", "/api/settings/modules", as(alpha), { hiddenModuleKeys: [], extra: true })).status()).toBe(400);
    expect((await send(request, "PATCH", "/api/settings/modules", as(alpha), {})).status()).toBe(400);
    expect(await hiddenOf(request)).toEqual(before);
  });

  test("hiding tickets on Alpha: menus only — GET /api/tickets stays 200, /api/me lists it; restored afterwards", async ({ request }) => {
    const before = await hiddenOf(request);
    try {
      const response = await send(request, "PATCH", "/api/settings/modules", as(alpha), { hiddenModuleKeys: [...before.filter((key) => key !== "tickets"), "tickets"] });
      expect(response.status(), await response.text()).toBe(200);
      const view = viewSchema.parse((await response.json()).item);
      expect(view.hiddenModuleKeys).toContain("tickets");
      expect(view.modules.find((row) => row.key === "tickets")).toMatchObject({ entitled: true, hidden: true });

      expect((await send(request, "GET", "/api/tickets", as(alpha))).status()).toBe(200);
      const me = await send(request, "GET", "/api/me", as(alpha));
      expect(me.status()).toBe(200);
      const user = (await me.json()).user as { featureFlags: Record<string, boolean>; hiddenModules: string[] };
      expect(user.hiddenModules).toContain("tickets");
      expect(user.featureFlags.tickets).toBe(true);
      // Other companies are untouched.
      expect(await hiddenOf(request, beta)).not.toContain("tickets");
    } finally {
      const restore = await send(request, "PATCH", "/api/settings/modules", as(alpha), { hiddenModuleKeys: before });
      expect(restore.status()).toBe(200);
    }
    expect(await hiddenOf(request)).toEqual(before);
    const me = await send(request, "GET", "/api/me", as(alpha));
    expect((await me.json()).user.hiddenModules).not.toContain("tickets");
  });
});

test.describe("M09/B5 module requests (M09-D13)", () => {
  test("POST /request: discoverable → 201, listed for the Super Admin and counted in the badge", async ({ request }) => {
    const catalogue = await send(request, "GET", "/api/settings/modules/catalogue", as(beta));
    const items = z.array(catalogueItem).parse((await catalogue.json()).items);
    expect(items.length).toBeGreaterThan(0);
    const moduleKey = items[0].key;

    const badgeBefore = await send(request, "GET", "/api/admin/sidebar/badges", superAdmin());
    expect(badgeBefore.status()).toBe(200);
    const countBefore = (await badgeBefore.json()).data.modules.requestCount as number;

    const message = `api spec ${Date.now()}`;
    const created = await send(request, "POST", "/api/settings/modules/request", as(beta), { moduleKey, message });
    expect(created.status(), await created.text()).toBe(201);
    expect((await created.json()).item).toMatchObject({ moduleKey });

    const list = await send(request, "GET", `/api/admin/module-requests?companyId=${beta.id}&moduleKey=${moduleKey}&limit=5`, superAdmin());
    expect(list.status()).toBe(200);
    const body = await list.json();
    const rows = z.array(requestItem).parse(body.items);
    const mine = rows.find((row) => row.message === message);
    expect(mine).toMatchObject({ companyId: beta.id, moduleKey });
    expect(mine?.requestedBy?.id).toBe(beta.users.administrator!.id);
    expect(body.pagination).toBeTruthy();

    const badgeAfter = await send(request, "GET", "/api/admin/sidebar/badges", superAdmin());
    expect((await badgeAfter.json()).data.modules.requestCount).toBeGreaterThanOrEqual(countBefore + 1);
  });

  test("409 already entitled, 404 unknown or core, 400 invalid body, 403 without settings:manage", async ({ request }) => {
    await expectStatus(await send(request, "POST", "/api/settings/modules/request", as(alpha), { moduleKey: "tickets" }), 409, I18N + "settingsModules.errors.alreadyEntitled");
    await expectStatus(await send(request, "POST", "/api/settings/modules/request", as(alpha), { moduleKey: "zzUnknownModule" }), 404, I18N + "settingsModules.errors.notAvailable");
    await expectValidationError(await send(request, "POST", "/api/settings/modules/request", as(alpha), { moduleKey: "Bad Key!" }), "moduleKey");
    await expectValidationError(await send(request, "POST", "/api/settings/modules/request", as(alpha), { moduleKey: "tickets", message: "x".repeat(1001) }), "message");
    expect((await send(request, "POST", "/api/settings/modules/request", as(alpha), { moduleKey: "tickets", extra: 1 })).status()).toBe(400);
    expect((await send(request, "POST", "/api/settings/modules/request", as(alpha, "standard_user"), { moduleKey: "tickets" })).status()).toBe(403);
  });

  test("GET /api/admin/module-requests: CRM cookie → 403, no session → 401/403, invalid query → 400", async ({ request }) => {
    expect((await send(request, "GET", "/api/admin/module-requests", as(alpha))).status()).toBe(403);
    expect([401, 403]).toContain((await send(request, "GET", "/api/admin/module-requests", {})).status());
    for (const query of ["companyId=nope", "page=0", "limit=1000", "unknown=1"]) {
      expect((await send(request, "GET", `/api/admin/module-requests?${query}`, superAdmin())).status(), query).toBe(400);
    }
  });
});
