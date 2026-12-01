/**
 * Latency harness (M00/B6). Boots nothing: expects the app on :3100 with the perf dataset:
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
 */
import { promises as fs } from "fs";
import path from "path";

import autocannon from "autocannon";

import { PERF_RECORD_SETS, resolvePerfPath } from "./perf-ids";

const BASE_URL = process.env.PERF_BASE_URL || "http://localhost:3100";
const PERF_EMAIL = "perf-admin@perf.test";
const PERF_PASSWORD = "Test1234!";

type Cycle = { records: string; bodies: Record<string, unknown>[] };
type Budget = { name: string; method: string; path: string; class: string; p95: number; p99: number; cycle?: Cycle };
type Budgets = { connections: number; durationSeconds: number; routes: Budget[] };
type RouteResult = Budget & {
  requests: number;
  non2xx: number;
  errors: number;
  p50: number;
  p95ms: number;
  p99ms: number;
  pass: boolean;
};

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
  const records = cycleRecords(cycle, budgets.connections);
  let next = 0;
  const worker = async () => {
    while (next < records.length) {
      const recordId = records[next++];
      const status = await sendCycle(budget, cookie, recordId, cycleBody(cycle, 0, recordId));
      if (status !== 409 && (status < 200 || status >= 300)) throw new Error(`[perf] priming ${budget.name} failed (${status}) on ${recordId}`);
    }
  };
  await Promise.all(Array.from({ length: budgets.connections }, worker));

  const warmup = records[records.length - 1];
  for (const index of [...cycle.bodies.keys()].slice(1).concat(0)) {
    const status = await sendCycle(budget, cookie, warmup, cycleBody(cycle, index, warmup));
    if (status < 200 || status >= 300) throw new Error(`[perf] warm-up ${budget.name} failed (${status})`);
  }
}

async function measureCycle(budget: Budget & { cycle: Cycle }, budgets: Budgets, cookie: string): Promise<RouteResult> {
  const { cycle } = budget;
  const records = cycleRecords(cycle, budgets.connections).slice(0, -1); // the last one is the warm-up record
  const order = [...cycle.bodies.keys()].slice(1).concat(0);
  const headers = { cookie, "content-type": "application/json" };
  const parts = await Promise.all(
    Array.from({ length: budgets.connections }, (_, connection) => {
      const owned = records.filter((_, index) => index % budgets.connections === connection);
      const requests = order.flatMap((bodyIndex) =>
        owned.map((recordId) => ({ method: budget.method, path: cyclePath(budget, recordId), headers, body: cycleBody(cycle, bodyIndex, recordId) }))
      );
      return runInstance({ url: `${BASE_URL}${cyclePath(budget, owned[0])}`, connections: 1, duration: budgets.durationSeconds, requests });
    })
  );
  return toResult(budget, parts);
}

function measure(budget: Budget, budgets: Budgets, cookie: string): Promise<RouteResult> {
  return new Promise((resolve, reject) => {
    const samples: number[] = [];
    let non2xx = 0;
    const instance = autocannon({
      url: `${BASE_URL}${budget.path}`,
      method: budget.method,
      connections: budgets.connections,
      duration: budgets.durationSeconds,
      headers: { cookie },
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
    ["route", "p50", "p95", "p99", "budget p95/p99", "req", "non2xx", "result"],
    ...results.map((r) => [
      `${r.method} ${r.path}`,
      String(r.p50),
      String(r.p95ms),
      String(r.p99ms),
      `${r.p95}/${r.p99}`,
      String(r.requests),
      String(r.non2xx),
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

  const cookie = await login();

  // Warm up each route once (compilation / caches) before measuring. Cycle routes are primed + warmed up.
  for (const budget of budgets.routes) {
    if (budget.cycle) await primeCycle(budget as Budget & { cycle: Cycle }, budgets, cookie);
    else await fetch(`${BASE_URL}${budget.path}`, { method: budget.method, headers: { cookie } });
  }

  const results: RouteResult[] = [];
  for (const budget of budgets.routes) {
    console.log(`[perf] ${budget.method} ${budget.path} …`);
    results.push(
      budget.cycle ? await measureCycle(budget as Budget & { cycle: Cycle }, budgets, cookie) : await measure(budget, budgets, cookie)
    );
  }

  printTable(results);

  const date = new Date().toISOString().slice(0, 10);
  const outFile = outIndex > -1 && process.argv[outIndex + 1]
    ? path.resolve(process.argv[outIndex + 1])
    : path.join(__dirname, `results-${date}.json`);
  await fs.writeFile(
    outFile,
    `${JSON.stringify({ date: new Date().toISOString(), baseUrl: BASE_URL, connections: budgets.connections, durationSeconds: budgets.durationSeconds, results }, null, 2)}\n`
  );
  console.log(`[perf] results → ${path.relative(process.cwd(), outFile)}`);

  const failed = results.filter((r) => !r.pass);
  if (failed.length > 0 && !reportOnly) {
    console.error(`[perf] ${failed.length} route(s) over budget`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("[perf] failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
