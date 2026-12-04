/**
 * Playwright webServer entry point (see playwright.config.ts).
 *  1. starts a dedicated in-memory MongoDB replica set (kept alive while this process lives),
 *  2. writes MONGO_URI + the full test env to .env.test.local,
 *  3. runs the deterministic seed (plus tests/perf/seed-perf.ts when PERF_SEED=1),
 *  4. runs `next dev -p $TEST_PORT` (PW_DEV=1) or `next build && next start -p $TEST_PORT` (default 3100),
 *     with the test env overriding anything from .env.local.
 * Stops Mongo when Next exits or when Playwright terminates the process.
 */
import { spawn, type ChildProcess } from "child_process";
import { promises as fs } from "fs";
import path from "path";

import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";

import { buildTestServerEnv, serializeEnvFile, TEST_PORT } from "./test-env";

const ROOT = process.cwd();
const ENV_FILE = path.join(ROOT, ".env.test.local");

let child: ChildProcess | null = null;
let replSet: MongoMemoryReplSet | null = null;
let stopping = false;

async function shutdown(code: number) {
  if (stopping) return;
  stopping = true;
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
  }
  await mongoose.disconnect().catch(() => undefined);
  await replSet?.stop().catch(() => undefined);
  process.exit(code);
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve) => {
    child = spawn(command, args, { cwd: ROOT, env, stdio: "inherit" });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function main() {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const mongoUri = replSet.getUri("roby-test");
  const testEnv = buildTestServerEnv(mongoUri);
  // M03-D1/T7: the ICS feed allows 60 requests per hour per token; the latency run sends thousands with the perf
  // admin's token, so the perf server lifts the limit (the API/security suites keep 60 and test the 429).
  if (process.env.PERF_SEED === "1") testEnv.ICS_RATE_LIMIT_PER_HOUR = "1000000";

  await fs.writeFile(ENV_FILE, serializeEnvFile(testEnv));

  // Seed in-process with the test env (scripts/seed-test.ts refuses non-local URIs).
  Object.assign(process.env, testEnv);
  const { runSeed, SEED_IDS_PATH } = await import("../../scripts/seed-test");
  await runSeed();
  // M08-D11: the golden dashboard company (Delta Chantiers), ids under `m08` in tests/.seed-ids.json.
  const { runM08GoldenSeed } = await import("../../scripts/seed-m08-golden");
  await runM08GoldenSeed(SEED_IDS_PATH);
  // M09-D2: catalogue, plans, templates and the seeded companies' subscriptions (ids under `m09`).
  const { runM09Seed } = await import("../../scripts/seed-m09");
  await runM09Seed(SEED_IDS_PATH);
  if (process.env.PERF_SEED === "1") {
    const { runPerfSeed } = await import("../perf/seed-perf");
    await runPerfSeed();
  }
  await mongoose.disconnect();
  console.log(`[test-server] in-memory MongoDB ready and seeded (${new URL(mongoUri.replace("mongodb://", "http://")).host})`);

  const nextBin = path.join(ROOT, "node_modules", ".bin", "next");
  const serverEnv: NodeJS.ProcessEnv = { ...process.env, ...testEnv };
  delete (serverEnv as Record<string, string | undefined>).NODE_ENV;

  if (process.env.PW_DEV) {
    const code = await run(nextBin, ["dev", "-p", String(TEST_PORT)], serverEnv);
    return shutdown(code);
  }

  // M06: the build grew past Node's default heap on the CI runner while the in-memory MongoDB runs in this process
  // (run on 21dafd5: "JavaScript heap out of memory" in next build). Give the build child 4 GB, keep any NODE_OPTIONS.
  const buildEnv: NodeJS.ProcessEnv = { ...serverEnv, NODE_OPTIONS: `${serverEnv.NODE_OPTIONS || ""} --max-old-space-size=4096`.trim() };
  const buildCode = await run(nextBin, ["build"], buildEnv);
  if (buildCode !== 0) {
    console.error("[test-server] next build failed");
    return shutdown(buildCode);
  }
  // M05-D37: keep idle sockets open longer than any client reuses them. Node's default keepAliveTimeout (5 s) closes
  // a socket that Playwright's APIRequestContext then reuses after > 5 s of UI steps → ECONNRESET (CI run 46889685869:
  // a tender-review cleanup DELETE failed, its leaked quote pushed DEV-2026-001 to page 2 of the quotes list).
  const code = await run(nextBin, ["start", "-p", String(TEST_PORT), "--keepAliveTimeout", "65000"], serverEnv);
  return shutdown(code);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => void shutdown(0));
}

main().catch(async (error) => {
  console.error("[test-server] failed:", error);
  await shutdown(1);
});
