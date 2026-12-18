/**
 * M05/deploy: GET /api/health is public (no cookie), answers 200 {status: "ok", db: "up"} with no-store, and exposes
 * nothing else (no configuration or error details). Client report 18 Dec 2026: plus `build` {id, date}, so anyone
 * can check which version is deployed.
 */
import { expect, test } from "@playwright/test";

test("GET /api/health → 200 ok with the database up, no session needed, nothing else exposed", async ({ request }) => {
  const response = await request.get("/api/health", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.json()).toEqual({ status: "ok", db: "up", build: { id: expect.any(String), date: expect.anything() } });
});
