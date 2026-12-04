/**
 * Latency harness (M00/B6). Boots nothing: expects the app on TEST_PORT (default 3100) with the perf dataset:
 *
 *   terminal 1:  PERF_SEED=1 npx tsx tests/setup/test-server.ts      (next build + start, in-memory DB, seed + perf seed)
 *   terminal 2:  npm run test:perf                    → exits 1 on any budget breach
 *                npm run test:perf -- --report-only   → never exits 1 (baseline)
 *                npm run test:perf -- --out tests/perf/baseline-m00.json
 *
 * For each route in budgets.json: autocannon (connections/duration from budgets.json) with the
 * perf admin cookie; p50/p95/p99 computed from every response time; non-2xx responses = FAIL.
 *
 * M02/T6 (D54): a budget may carry a JSON `cycle` for write routes that change record state
 * (POST /api/workflows/transition). `cycle.records` names a record set of tests/perf/perf-ids.ts and
 * `cycle.bodies` are request bodies with a "{{recordId}}" placeholder that, applied in order, bring a
 * record back to where it started. The runner then
 *  1. primes every record with bodies[0] (2xx, or 409 when the record is already there),
 *  2. warms up on the last record (bodies[1…], then bodies[0]),
 *  3. starts `connections` autocannon instances with ONE connection each, every instance owning its own
 *     records and walking bodies[1…], bodies[0] over them, so each request is a valid change and no two
 *     requests ever race on the same record (any 409 still counts as non-2xx = FAIL),
 *  4. merges every response time into one p50/p95/p99.
 * M03/T7 (D69): the cycle path may also carry "{{recordId}}" (POST /api/tasks/{{recordId}}/status), and every
 * path may carry the placeholders of resolvePerfPath() (tests/perf/perf-ids.ts), resolved once at start.
 * M04/T7 (D40):
 *  - `uploads` (POST /api/tenders): a storage object can be registered once only, so every request needs its own
 *    upload. Before measuring, the runner uploads `uploads.count` distinct small CSV files through the real
 *    client flow (POST /api/tenders/upload-presign, then PUT to the presigned URL); `connections` instances with
 *    one connection each then register their own share, each object exactly once (autocannon `amount`). Every
 *    request reaches the enqueue (202); anything else is non-2xx = FAIL. Re-runnable: each run uploads new objects.
 *  - `maxGzipBytes`: the response body of one request, gzipped (zlib default level), must not exceed it.
 * M05/T7: `headers` adds request headers ("{{cronSecret}}" → CRON_SECRET, e.g. the cron route or `x-no-cache: 1`
 * for a cold read on the test server, M05-D39); `oneShot` {maxMs, expectAtLeast} measures ONE request that is never
 * warmed up (the dispatcher run consumes the perf seed's 500 due reminders: one run per seed).
 *  - `pages` (budgets.json): browser checks of tests/perf/web-vitals.ts (LCP, CLS, long tasks while scrolling),
 *    run after the warm-up and before the latency measurements (single user, idle server).
 * M07/T7 (additive; budgets without these keys behave exactly as before):
 *  - `body`: a JSON request body for a plain (non-cycle) route, e.g. the read-only POST /billing/preview.
 *  - `connections`: overrides the global connection count for one budget (a CPU-bound PDF render is budgeted per
 *    document, not for 20 at once; the "end of day" progress batch for a few technicians saving together).
 *  - `cycle.bodyBuilder`: the cycle's `bodies` are parameters of PERF_CYCLE_BODY_BUILDERS[bodyBuilder]
 *    (tests/perf/perf-ids.ts), which builds each request body from the record id (300-entry progress batches).
 * M09/T7 (additive; budgets without it behave exactly as before):
 *  - `auth: "admin"`: the route is a Super Admin route (app/api/admin/*, `admin-token` cookie). The runner logs in once
 *    as the perf Super Admin (tests/perf/seed-perf.ts seedPerfM09) through /api/admin/login and sends that cookie
 *    instead of the CRM one. Plain routes only (not with `cycle` / `uploads`).
 */
import { promises as fs } from "fs";
import path from "path";
import { gzipSync } from "zlib";

import autocannon from "autocannon";

import {
  PERF_CYCLE_BODY_BUILDERS,
  PERF_RECORD_SETS,
  PERF_SUPER_ADMIN_EMAIL,
  PERF_SUPER_ADMIN_PASSWORD,
  perfUploadCsv,
  resolvePerfPath,
  splitAmongConnections,
} from "./perf-ids";
import { measurePageVitals, printPageTable, type PageBudget, type PageResult } from "./web-vitals";
import { TEST_BASE_URL, TEST_CRON_SECRET } from "../setup/test-env";

const BASE_URL = process.env.PERF_BASE_URL || TEST_BASE_URL;
const PERF_EMAIL = "perf-admin@perf.test";
const PERF_PASSWORD = "Test1234!";

type Cycle = { records: string; bodies: Record<string, unknown>[]; bodyBuilder?: string };
type Uploads = { count: number; fileName: string; mimeType: string };
/** M05/T7: one measured request (e.g. a dispatcher run): total time ≤ maxMs and numeric response fields ≥ expectAtLeast. */
type OneShot = { maxMs: number; expectAtLeast?: Record<string, number> };
type Budget = {
  name: string;
  method: string;
  path: string;
  class: string;
  p95: number;
  p99: number;
  cycle?: Cycle;
  uploads?: Uploads;
  maxGzipBytes?: number;
  /** M05/T7: extra request headers (e.g. x-no-cache for a cold planning read); "{{cronSecret}}" → CRON_SECRET. */
  headers?: Record<string, string>;
  oneShot?: OneShot;
  /** M07/T7: JSON body of a plain route (sent with content-type application/json). */
  body?: unknown;
  /** M07/T7: connections for this budget only (default: Budgets.connections). */
  connections?: number;
  /** M09/T7: "admin" = a Super Admin route, sent with the perf Super Admin's `admin-token` cookie. */
  auth?: "admin";
};
type Budgets = { connections: number; durationSeconds: number; routes: Budget[]; pages?: PageBudget[] };
type RouteResult = Budget & {
  requests: number;
  non2xx: number;
  errors: number;
  p50: number;
  p95ms: number;
  p99ms: number;
  rawBytes?: number;
  gzipBytes?: number;
  oneShotBody?: Record<string, unknown>;
  pass: boolean;
};

/** M05/T7: budget headers with "{{cronSecret}}" resolved (the perf server is a test server: TEST_CRON_SECRET). */
function budgetHeaders(budget: Budget, cookie: string): Record<string, string> {
  const secret = process.env.CRON_SECRET || TEST_CRON_SECRET;
  const extra = Object.fromEntries(Object.entries(budget.headers ?? {}).map(([key, value]) => [key, value.replaceAll("{{cronSecret}}", secret)]));
  // M07/T7: a budget `body` is JSON.
  return budget.body === undefined ? { cookie, ...extra } : { cookie, "content-type": "application/json", ...extra };
}

/** M07/T7: the budget's JSON body, if any. */
function budgetBody(budget: Budget): string | undefined {
  return budget.body === undefined ? undefined : JSON.stringify(budget.body);
}

/** M07/T7: connections of one budget (its own `connections`, else the global count). */
function connectionsOf(budget: Budget, budgets: Budgets): number {
  return budget.connections ?? budgets.connections;
}

/** M05/T7: `oneShot` budgets: one request (never warmed up, it may consume data), timed end to end. */
async function measureOneShot(budget: Budget & { oneShot: OneShot }, cookie: string): Promise<RouteResult> {
  const started = performance.now();
  const response = await fetch(`${BASE_URL}${budget.path}`, { method: budget.method, headers: budgetHeaders(budget, cookie) });
  const text = await response.text();
  const elapsed = Math.round((performance.now() - started) * 10) / 10;
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  // Keys may be dotted paths into the JSON body ("totals.sent").
  const valueAt = (key: string) => key.split(".").reduce<unknown>((value, part) => (value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined), body);
  const expectations = Object.entries(budget.oneShot.expectAtLeast ?? {}).every(([key, min]) => {
    const value = valueAt(key);
    return typeof value === "number" && value >= min;
  });
  return {
    ...budget,
    p95: budget.oneShot.maxMs,
    p99: budget.oneShot.maxMs,
    requests: 1,
    non2xx: response.ok ? 0 : 1,
    errors: 0,
    p50: elapsed,
    p95ms: elapsed,
    p99ms: elapsed,
    oneShotBody: body,
    pass: response.ok && elapsed <= budget.oneShot.maxMs && expectations,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, index)] * 10) / 10;
}

async function login(): Promise<string> {
  const response = await fetch(`${BASE_URL}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: PERF_EMAIL, password: PERF_PASSWORD }),
  });
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith("token="));
  if (!response.ok || !cookie) {
    throw new Error(`Perf login failed (${response.status}). Is the app on ${BASE_URL} running with the perf seed?`);
  }
  return cookie.split(";")[0];
}

/** M09/T7: the perf Super Admin's `admin-token` cookie (for `auth: "admin"` budgets). */
async function adminLogin(): Promise<string> {
  const response = await fetch(`${BASE_URL}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: PERF_SUPER_ADMIN_EMAIL, password: PERF_SUPER_ADMIN_PASSWORD }),
  });
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith("admin-token="));
  if (!response.ok || !cookie) {
    throw new Error(`Perf Super Admin login failed (${response.status}). Is the app on ${BASE_URL} running with the M09 perf seed?`);
  }
  return cookie.split(";")[0];
}

type Sample = { samples: number[]; non2xx: number; requests: number; errors: number };

function runInstance(options: Parameters<typeof autocannon>[0]): Promise<Sample> {
  return new Promise((resolve, reject) => {
    const samples: number[] = [];
    let non2xx = 0;
    const instance = autocannon(options);
    instance.on("response", (_client, statusCode, _bytes, responseTime) => {
      samples.push(responseTime);
      if (statusCode < 200 || statusCode >= 300) non2xx += 1;
    });
    instance.on("done", (result) => resolve({ samples, non2xx, requests: result.requests.total, errors: result.errors + result.timeouts }));
    instance.on("error", reject);
  });
}

function toResult(budget: Budget, parts: Sample[]): RouteResult {
  const sorted = parts.flatMap((part) => part.samples).sort((a, b) => a - b);
  const non2xx = parts.reduce((sum, part) => sum + part.non2xx, 0);
  const errors = parts.reduce((sum, part) => sum + part.errors, 0);
  const p95ms = percentile(sorted, 95);
  const p99ms = percentile(sorted, 99);
  return {
    ...budget,
    requests: parts.reduce((sum, part) => sum + part.requests, 0),
    non2xx,
    errors,
    p50: percentile(sorted, 50),
    p95ms,
    p99ms,
    pass: sorted.length > 0 && non2xx === 0 && errors === 0 && p95ms <= budget.p95 && p99ms <= budget.p99,
  };
}

function cycleBody(cycle: Cycle, index: number, recordId: string): string {
  if (cycle.bodyBuilder) {
    // M07/T7: bodies are the builder's parameters.
    const build = PERF_CYCLE_BODY_BUILDERS[cycle.bodyBuilder];
    if (!build) throw new Error(`Unknown perf cycle body builder "${cycle.bodyBuilder}"`);
    return JSON.stringify(build(recordId, cycle.bodies[index]));
  }
  return JSON.stringify(cycle.bodies[index]).replaceAll("{{recordId}}", recordId);
}

function cyclePath(budget: Budget, recordId: string): string {
  return budget.path.replaceAll("{{recordId}}", recordId);
}

function cycleRecords(cycle: Cycle, connections: number): string[] {
  const records = PERF_RECORD_SETS[cycle.records]?.();
  if (!records) throw new Error(`Unknown perf record set "${cycle.records}"`);
  if (cycle.bodies.length < 2) throw new Error("A cycle needs at least 2 bodies");
  if (records.length < connections + 1) throw new Error(`Record set "${cycle.records}" needs at least ${connections + 1} records`);
  return records;
}

async function sendCycle(budget: Budget, cookie: string, recordId: string, body: string): Promise<number> {
  const response = await fetch(`${BASE_URL}${cyclePath(budget, recordId)}`, {
    method: budget.method,
    headers: { cookie, "content-type": "application/json" },
    body,
  });
  await response.arrayBuffer();
  return response.status;
}

/** Steps 1–2 of the cycle protocol (see header): every record ends in the state reached by bodies[0]. */
async function primeCycle(budget: Budget & { cycle: Cycle }, budgets: Budgets, cookie: string) {
  const { cycle } = budget;
  const records = cycleRecords(cycle, connectionsOf(budget, budgets));
  let next = 0;
  const worker = async () => {
    while (next < records.length) {
      const recordId = records[next++];
      const status = await sendCycle(budget, cookie, recordId, cycleBody(cycle, 0, recordId));
      if (status !== 409 && (status < 200 || status >= 300)) throw new Error(`[perf] priming ${budget.name} failed (${status}) on ${recordId}`);
    }
  };
  await Promise.all(Array.from({ length: connectionsOf(budget, budgets) }, worker));

  const warmup = records[records.length - 1];
  for (const index of [...cycle.bodies.keys()].slice(1).concat(0)) {
    const status = await sendCycle(budget, cookie, warmup, cycleBody(cycle, index, warmup));
    if (status < 200 || status >= 300) throw new Error(`[perf] warm-up ${budget.name} failed (${status})`);
  }
}

async function measureCycle(budget: Budget & { cycle: Cycle }, budgets: Budgets, cookie: string): Promise<RouteResult> {
  const { cycle } = budget;
  const connections = connectionsOf(budget, budgets);
  const records = cycleRecords(cycle, connections).slice(0, -1); // the last one is the warm-up record
  const order = [...cycle.bodies.keys()].slice(1).concat(0);
  const headers = { cookie, "content-type": "application/json" };
  const parts = await Promise.all(
    Array.from({ length: connections }, (_, connection) => {
      const owned = records.filter((_, index) => index % connections === connection);
      const requests = order.flatMap((bodyIndex) =>
        owned.map((recordId) => ({ method: budget.method, path: cyclePath(budget, recordId), headers, body: cycleBody(cycle, bodyIndex, recordId) }))
      );
      return runInstance({ url: `${BASE_URL}${cyclePath(budget, owned[0])}`, connections: 1, duration: budgets.durationSeconds, requests });
    })
  );
  return toResult(budget, parts);
}

/** `uploads` budgets (see header): one registration body per uploaded object, uploaded through presign + PUT. */
async function prepareUploads(budget: Budget & { uploads: Uploads }, budgets: Budgets, cookie: string): Promise<string[]> {
  const { count, fileName, mimeType } = budget.uploads;
  const runId = Date.now().toString(36);
  const bodies: string[] = new Array(count);
  let next = 0;
  const worker = async () => {
    while (next < count) {
      const index = next++;
      const file = Buffer.from(perfUploadCsv(`${runId}-${index}`), "utf8");
      const presign = await fetch(`${BASE_URL}/api/tenders/upload-presign`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ fileName, mimeType, sizeBytes: file.length }),
      });
      if (presign.status !== 200) throw new Error(`[perf] upload presign failed (${presign.status}): ${await presign.text()}`);
      const { item } = (await presign.json()) as { item: { uploadUrl: string; storageKey: string } };
      const put = await fetch(item.uploadUrl, { method: "PUT", headers: { "content-type": mimeType }, body: file });
      await put.arrayBuffer();
      if (put.status >= 300) throw new Error(`[perf] upload PUT failed (${put.status})`);
      bodies[index] = JSON.stringify({ title: `Perf upload ${runId}-${index}`, storageKey: item.storageKey, fileName, mimeType, sizeBytes: file.length });
    }
  };
  await Promise.all(Array.from({ length: budgets.connections }, worker));
  return bodies;
}

async function measureUploads(budget: Budget & { uploads: Uploads }, budgets: Budgets, cookie: string, bodies: string[]): Promise<RouteResult> {
  const headers = { cookie, "content-type": "application/json" };
  const parts = await Promise.all(
    splitAmongConnections(bodies, budgets.connections).map((owned) =>
      runInstance({
        url: `${BASE_URL}${budget.path}`,
        connections: 1,
        amount: owned.length,
        requests: owned.map((body) => ({ method: budget.method, path: budget.path, headers, body })),
      })
    )
  );
  return toResult(budget, parts);
}

/** `maxGzipBytes`: size of one response body, raw and gzipped. */
async function measurePayload(budget: Budget, cookie: string): Promise<{ rawBytes: number; gzipBytes: number }> {
  const response = await fetch(`${BASE_URL}${budget.path}`, { method: budget.method, headers: { cookie } });
  const body = Buffer.from(await response.arrayBuffer());
  if (!response.ok) throw new Error(`[perf] payload of ${budget.name} failed (${response.status})`);
  return { rawBytes: body.length, gzipBytes: gzipSync(body).length };
}

function measure(budget: Budget, budgets: Budgets, cookie: string): Promise<RouteResult> {
  return new Promise((resolve, reject) => {
    const samples: number[] = [];
    let non2xx = 0;
    const instance = autocannon({
      url: `${BASE_URL}${budget.path}`,
      method: budget.method,
      connections: connectionsOf(budget, budgets),
      duration: budgets.durationSeconds,
      headers: budgetHeaders(budget, cookie),
      body: budgetBody(budget),
    });
    instance.on("response", (_client, statusCode, _bytes, responseTime) => {
      samples.push(responseTime);
      if (statusCode < 200 || statusCode >= 300) non2xx += 1;
    });
    instance.on("done", (result) => {
      const sorted = [...samples].sort((a, b) => a - b);
      const p95ms = percentile(sorted, 95);
      const p99ms = percentile(sorted, 99);
      resolve({
        ...budget,
        requests: result.requests.total,
        non2xx,
        errors: result.errors + result.timeouts,
        p50: percentile(sorted, 50),
        p95ms,
        p99ms,
        pass: non2xx === 0 && result.errors === 0 && p95ms <= budget.p95 && p99ms <= budget.p99,
      });
    });
    instance.on("error", reject);
  });
}

function printTable(results: RouteResult[]) {
  const rows = [
    ["route", "p50", "p95", "p99", "budget p95/p99", "req", "non2xx", "gzip KB", "result"],
    ...results.map((r) => [
      `${r.method} ${r.path}`,
      String(r.p50),
      String(r.p95ms),
      String(r.p99ms),
      `${r.p95}/${r.p99}`,
      String(r.requests),
      String(r.non2xx),
      r.gzipBytes === undefined ? "" : `${(r.gzipBytes / 1024).toFixed(1)}/${((r.maxGzipBytes ?? 0) / 1024).toFixed(0)}`,
      r.pass ? "PASS" : "FAIL",
    ]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  for (const row of rows) console.log(row.map((cell, column) => cell.padEnd(widths[column])).join(" | "));
}

async function main() {
  const reportOnly = process.argv.includes("--report-only");
  const outIndex = process.argv.indexOf("--out");
  const budgets = JSON.parse(await fs.readFile(path.join(__dirname, "budgets.json"), "utf8")) as Budgets;
  for (const budget of budgets.routes) budget.path = resolvePerfPath(budget.path);
  for (const page of budgets.pages ?? []) page.path = resolvePerfPath(page.path);

  const cookie = await login();
  // M09/T7: `auth: "admin"` budgets use the perf Super Admin's cookie (plain routes only).
  for (const budget of budgets.routes) {
    if (budget.auth !== undefined && (budget.auth !== "admin" || budget.cycle || budget.uploads)) {
      throw new Error(`[perf] ${budget.name}: auth "${budget.auth}" is only supported as "admin" on plain routes`);
    }
  }
  const adminCookie = budgets.routes.some((budget) => budget.auth === "admin") ? await adminLogin() : null;
  const cookieOf = (budget: Budget) => (budget.auth === "admin" && adminCookie ? adminCookie : cookie);

  // Warm up each route once (compilation / caches) before measuring. Cycle routes are primed + warmed up; upload
  // routes get their objects (and one warm-up registration).
  const uploadBodies = new Map<Budget, string[]>();
  for (const budget of budgets.routes) {
    if (budget.cycle) await primeCycle(budget as Budget & { cycle: Cycle }, budgets, cookie);
    else if (budget.uploads) {
      const bodies = await prepareUploads(budget as Budget & { uploads: Uploads }, budgets, cookie);
      const warmup = await fetch(`${BASE_URL}${budget.path}`, { method: budget.method, headers: { cookie, "content-type": "application/json" }, body: bodies.pop() });
      if (warmup.status !== 202) throw new Error(`[perf] warm-up ${budget.name} failed (${warmup.status}): ${await warmup.text()}`);
      uploadBodies.set(budget, bodies);
    } else if (!budget.oneShot) await fetch(`${BASE_URL}${budget.path}`, { method: budget.method, headers: budgetHeaders(budget, cookieOf(budget)), body: budgetBody(budget) });
  }

  const pages: PageResult[] = [];
  for (const page of budgets.pages ?? []) {
    console.log(`[perf] page ${page.path} …`);
    pages.push(await measurePageVitals({ baseUrl: BASE_URL, email: PERF_EMAIL, password: PERF_PASSWORD, page }));
  }

  const results: RouteResult[] = [];
  for (const budget of budgets.routes) {
    console.log(`[perf] ${budget.method} ${budget.path} …`);
    let result: RouteResult;
    if (budget.cycle) result = await measureCycle(budget as Budget & { cycle: Cycle }, budgets, cookie);
    else if (budget.uploads) result = await measureUploads(budget as Budget & { uploads: Uploads }, budgets, cookie, uploadBodies.get(budget) ?? []);
    else if (budget.oneShot) result = await measureOneShot(budget as Budget & { oneShot: OneShot }, cookieOf(budget));
    else result = await measure(budget, budgets, cookieOf(budget));
    if (budget.maxGzipBytes !== undefined) {
      const size = await measurePayload(budget, cookieOf(budget));
      result = { ...result, ...size, pass: result.pass && size.gzipBytes <= budget.maxGzipBytes };
    }
    results.push(result);
  }

  printTable(results);
  if (pages.length > 0) printPageTable(pages);

  const date = new Date().toISOString().slice(0, 10);
  const outFile = outIndex > -1 && process.argv[outIndex + 1]
    ? path.resolve(process.argv[outIndex + 1])
    : path.join(__dirname, `results-${date}.json`);
  await fs.writeFile(
    outFile,
    `${JSON.stringify({ date: new Date().toISOString(), baseUrl: BASE_URL, connections: budgets.connections, durationSeconds: budgets.durationSeconds, results, pages }, null, 2)}\n`
  );
  console.log(`[perf] results → ${path.relative(process.cwd(), outFile)}`);

  const failed = [...results, ...pages].filter((r) => !r.pass);
  if (failed.length > 0 && !reportOnly) {
    console.error(`[perf] ${failed.length} route(s)/page(s) over budget`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("[perf] failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
