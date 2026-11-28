import { describe, expect, it } from "vitest";

import { AUTH_BASELINE_EXCEPTIONS, ROUTE_CLASSIFICATION } from "@/tests/security/route-classification";
import { fileToUrl, readExportedMethods, ROUTES } from "@/tests/security/route-manifest";

describe("route manifest", () => {
  it("discovers the API routes with their methods", () => {
    expect(ROUTES.length).toBeGreaterThan(100);
    const login = ROUTES.find((route) => route.url === "/api/login");
    expect(login?.methods).toEqual(["POST"]);
  });

  it.each([
    ["app/api/(auth)/login/route.ts", "/api/login"],
    ["app/api/quotes/[id]/pdf/route.ts", "/api/quotes/[id]/pdf"],
    ["app/api/%5F%5Ftest__/outbox/route.ts", "/api/__test__/outbox"],
  ])("derives %s → %s", (file, url) => {
    expect(fileToUrl(file)).toBe(url);
  });

  it("reads direct exports and re-exports", () => {
    expect(readExportedMethods("export async function GET() {}\nexport const PATCH = h;")).toEqual(["GET", "PATCH"]);
    expect(readExportedMethods("export { POST } from '@/x';\nexport { handler as DELETE };")).toEqual(["POST", "DELETE"]);
  });

  it("every route exports at least one HTTP method", () => {
    const empty = ROUTES.filter((route) => route.methods.length === 0).map((route) => route.file);
    expect(empty, `Routes without HTTP methods:\n${empty.join("\n")}`).toEqual([]);
  });
});

describe("route classification", () => {
  it("classifies every discovered route", () => {
    const unclassified = ROUTES.filter((route) => !(route.url in ROUTE_CLASSIFICATION)).map((route) => `${route.url}  (${route.file})`);
    expect(
      unclassified,
      `Unclassified API routes. Add each one to tests/security/route-classification.ts:\n${unclassified.join("\n")}`
    ).toEqual([]);
  });

  it("has no classification for a route that no longer exists", () => {
    const urls = new Set(ROUTES.map((route) => route.url));
    const stale = Object.keys(ROUTE_CLASSIFICATION).filter((url) => !urls.has(url));
    expect(stale, `Classified routes that no longer exist:\n${stale.join("\n")}`).toEqual([]);
  });

  it("only test-only routes live under /api/__test__", () => {
    const wrong = Object.entries(ROUTE_CLASSIFICATION).filter(
      ([url, routeClass]) => url.startsWith("/api/__test__/") !== (routeClass === "test-only")
    );
    expect(wrong).toEqual([]);
  });

  it("admin and accountant routes stay under their prefixes", () => {
    const wrong = Object.entries(ROUTE_CLASSIFICATION).filter(
      ([url, routeClass]) =>
        (routeClass === "admin" && !url.startsWith("/api/admin/")) ||
        (routeClass === "accountant" && !url.startsWith("/api/accountant/"))
    );
    expect(wrong).toEqual([]);
  });

  it("every baseline exception targets a classified route and has a reason", () => {
    for (const [key, exception] of Object.entries(AUTH_BASELINE_EXCEPTIONS)) {
      const url = key.split(" ")[1];
      expect(ROUTE_CLASSIFICATION[url], key).toBeDefined();
      expect(exception.reason.length, key).toBeGreaterThan(10);
    }
  });
});
