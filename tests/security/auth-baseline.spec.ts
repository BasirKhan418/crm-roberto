/**
 * Auth baseline (M00/B4):
 *  - every "company" / "company-self" route + method without a cookie → 401
 *    (unless an explicit, reasoned exception is recorded in route-classification.ts),
 *  - every "admin" route with a normal CRM user cookie → 401/403,
 *  - every "accountant" route with a CRM user cookie → 401/403.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext } from "@playwright/test";

import type { SeedIds } from "../../scripts/seed-test";
import { cookieFor } from "../setup/auth";
import { exceptionFor, ROUTE_CLASSIFICATION, type RouteClass } from "./route-classification";
import { ROUTES, type HttpMethod } from "./route-manifest";

const DUMMY_OBJECT_ID = "64b000000000000000000001";

function fillParams(url: string): string {
  return url
    .replace(/\[\.\.\.[^\]]+\]/g, "x")
    .replace(/\[(id|[a-zA-Z]+Id)\]/g, DUMMY_OBJECT_ID)
    .replace(/\[[^\]]+\]/g, "x");
}

async function call(api: APIRequestContext, method: HttpMethod, url: string, cookie?: string) {
  const headers: Record<string, string> = cookie ? { cookie } : {};
  return api.fetch(fillParams(url), {
    method,
    headers,
    data: method === "GET" || method === "DELETE" ? undefined : {},
    maxRedirects: 0,
    failOnStatusCode: false,
  });
}

function routesOf(...classes: RouteClass[]) {
  return ROUTES.filter((route) => classes.includes(ROUTE_CLASSIFICATION[route.url])).flatMap((route) =>
    route.methods.map((method) => ({ ...route, method }))
  );
}

async function expectStatus(response: Awaited<ReturnType<typeof call>>, method: HttpMethod, url: string, defaults: number[]) {
  const exception = exceptionFor(method, url);
  const expected = exception ? exception.expectedStatuses : defaults;
  expect(expected, `${method} ${url} returned ${response.status()}`).toContain(response.status());
  if (exception?.redirectTo) {
    const location = new URL(response.headers()["location"] ?? "", "http://localhost");
    expect(location.pathname, `${method} ${url} redirected to ${location.pathname}`).toBe(exception.redirectTo);
  }
  if (!exception || exception.expectedStatuses.some((status) => status >= 400)) return;
  // A non-error exception must never leak data: the body may only be a bare success/message payload.
  const text = await response.text();
  if (text) {
    const keys = Object.keys(JSON.parse(text) as Record<string, unknown>).filter((key) => !["success", "message"].includes(key));
    expect(keys, `${method} ${url} returned data keys`).toEqual([]);
  }
}

function crmCookie(): string {
  const seed = JSON.parse(readFileSync(path.join(process.cwd(), "tests", ".seed-ids.json"), "utf8")) as SeedIds;
  const user = seed.companies.alpha.users.standard_user!;
  return cookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: seed.companies.alpha.id });
}

test.describe("company routes reject unauthenticated requests", () => {
  for (const route of routesOf("company", "company-self")) {
    test(`${route.method} ${route.url} → 401 without cookie`, async ({ request }) => {
      const response = await call(request, route.method, route.url);
      await expectStatus(response, route.method, route.url, [401]);
    });
  }
});

test.describe("admin routes reject CRM user cookies", () => {
  for (const route of routesOf("admin")) {
    test(`${route.method} ${route.url} → 401/403 with CRM cookie`, async ({ request }) => {
      const response = await call(request, route.method, route.url, crmCookie());
      await expectStatus(response, route.method, route.url, [401, 403]);
    });
  }
});

test.describe("accountant routes reject CRM user cookies", () => {
  for (const route of routesOf("accountant")) {
    test(`${route.method} ${route.url} → 401/403 with CRM cookie`, async ({ request }) => {
      const response = await call(request, route.method, route.url, crmCookie());
      await expectStatus(response, route.method, route.url, [401, 403]);
    });
  }
});

test("test-only routes answer on the test server", async ({ request }) => {
  const response = await request.get("/api/__test__/outbox");
  expect(response.status()).toBe(200);
});
