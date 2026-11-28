import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { areTestRoutesEnabled } from "@/lib/testing/test-routes";
import * as outboxRoute from "@/app/api/%5F%5Ftest__/outbox/route";
import * as storageRoute from "@/app/api/%5F%5Ftest__/storage/[...key]/route";

const env = process.env as Record<string, string | undefined>;
const originalNodeEnv = env.NODE_ENV;
const originalFlag = env.ENABLE_TEST_ROUTES;

afterEach(() => {
  env.NODE_ENV = originalNodeEnv;
  if (originalFlag === undefined) delete env.ENABLE_TEST_ROUTES;
  else env.ENABLE_TEST_ROUTES = originalFlag;
});

describe("test route guard", () => {
  it.each([
    [{ NODE_ENV: "test" }, true],
    [{ NODE_ENV: "development" }, false],
    [{ NODE_ENV: "production" }, false],
    [{ NODE_ENV: "production", ENABLE_TEST_ROUTES: "1" }, true],
    [{ NODE_ENV: "production", ENABLE_TEST_ROUTES: "true" }, false],
    [{}, false],
  ])("areTestRoutesEnabled(%j) → %s", (input, expected) => {
    expect(areTestRoutesEnabled(input)).toBe(expected);
  });

  it("outbox routes return 404 when NODE_ENV=production", async () => {
    env.NODE_ENV = "production";
    delete env.ENABLE_TEST_ROUTES;
    expect((await outboxRoute.GET()).status).toBe(404);
    expect((await outboxRoute.DELETE()).status).toBe(404);
  });

  it("outbox GET returns the outbox when NODE_ENV=test", async () => {
    env.NODE_ENV = "test";
    const response = await outboxRoute.GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, items: expect.any(Array) });
  });

  it("storage routes return 404 when NODE_ENV=production", async () => {
    env.NODE_ENV = "production";
    delete env.ENABLE_TEST_ROUTES;
    const context = { params: Promise.resolve({ key: ["companies", "a", "file.txt"] }) };
    const getResponse = await storageRoute.GET(new NextRequest("http://localhost/api/__test__/storage/companies/a/file.txt"), context);
    const putResponse = await storageRoute.PUT(
      new NextRequest("http://localhost/api/__test__/storage/companies/a/file.txt", { method: "PUT", body: "x" }),
      context
    );
    expect(getResponse.status).toBe(404);
    expect(putResponse.status).toBe(404);
  });
});
