/**
 * Playwright globalSetup. The web server (tests/setup/test-server.ts) has already started the
 * in-memory MongoDB and run the seed. Here we:
 *  1. refuse to continue unless the server on TEST_PORT (default 3100) is the test server (test routes enabled),
 *  2. log each seeded role in through the REAL login routes and save storageState files:
 *     tests/.auth/<company>-<role>.json, tests/.auth/accountant-<company>.json, tests/.auth/admin.json
 */
import { promises as fs } from "fs";
import path from "path";

import { request, type FullConfig } from "@playwright/test";

import type { SeedIds } from "../../scripts/seed-test";
import { TEST_BASE_URL, TEST_JWT_SECRET, TEST_PASSWORD_PEPPER, TEST_PORT } from "./test-env";

const ROOT = process.cwd();
export const AUTH_DIR = path.join(ROOT, "tests", ".auth");
const SEED_IDS_FILE = path.join(ROOT, "tests", ".seed-ids.json");

async function loginAndSave(params: { endpoint: string; email: string; password: string; file: string; baseURL: string }) {
  const context = await request.newContext({ baseURL: params.baseURL });
  try {
    const response = await context.post(params.endpoint, { data: { email: params.email, password: params.password } });
    if (!response.ok()) {
      throw new Error(`Login failed for ${params.email} at ${params.endpoint}: ${response.status()} ${await response.text()}`);
    }
    await context.storageState({ path: path.join(AUTH_DIR, params.file) });
  } finally {
    await context.dispose();
  }
}

export default async function globalSetup(config: FullConfig) {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  process.env.PASSWORD_PEPPER = TEST_PASSWORD_PEPPER;
  const baseURL = (config.projects[0]?.use?.baseURL as string | undefined) || TEST_BASE_URL;

  const probe = await request.newContext({ baseURL });
  const probeResponse = await probe.get("/api/__test__/outbox");
  await probe.dispose();
  if (probeResponse.status() !== 200) {
    throw new Error(
      `The server on ${baseURL} is not the test server (/api/__test__/outbox → ${probeResponse.status()}). ` +
        `Stop any other process on port ${TEST_PORT} and let Playwright start tests/setup/test-server.ts.`
    );
  }

  const seed = JSON.parse(await fs.readFile(SEED_IDS_FILE, "utf8")) as SeedIds;
  await fs.mkdir(AUTH_DIR, { recursive: true });

  const jobs: Array<Promise<void>> = [];
  for (const company of [seed.companies.alpha, seed.companies.beta]) {
    for (const user of Object.values(company.users)) {
      if (!user) continue;
      if (user.role === "external_accountant") {
        jobs.push(
          loginAndSave({
            endpoint: "/api/accountant/auth/login",
            email: user.email,
            password: seed.password,
            file: `accountant-${company.key}.json`,
            baseURL,
          })
        );
      } else {
        jobs.push(
          loginAndSave({ endpoint: "/api/login", email: user.email, password: seed.password, file: `${company.key}-${user.role}.json`, baseURL })
        );
      }
    }
  }
  jobs.push(loginAndSave({ endpoint: "/api/admin/login", email: seed.admin.email, password: seed.admin.password, file: "admin.json", baseURL }));

  await Promise.all(jobs);
}
