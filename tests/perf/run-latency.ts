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
 */
import { promises as fs } from "fs";
import path from "path";

import autocannon from "autocannon";

const BASE_URL = process.env.PERF_BASE_URL || "http://localhost:3100";
const PERF_EMAIL = "perf-admin@perf.test";
const PERF_PASSWORD = "Test1234!";

type Budget = { name: string; method: string; path: string; class: string; p95: number; p99: number };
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

  const cookie = await login();

  // Warm up each route once (compilation / caches) before measuring.
  for (const budget of budgets.routes) {
    await fetch(`${BASE_URL}${budget.path}`, { method: budget.method, headers: { cookie } });
  }

  const results: RouteResult[] = [];
  for (const budget of budgets.routes) {
    console.log(`[perf] ${budget.method} ${budget.path} …`);
    results.push(await measure(budget, budgets, cookie));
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
