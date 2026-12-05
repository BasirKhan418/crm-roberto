/**
 * M08/T7: route JS budget ("JS for a new page route should stay < 250 kB gzipped", 01-TESTING-STRATEGY §7), read
 * from the output of `next build` — this script never builds.
 *
 *   npm run build                                   (or reuse the build the perf / test server made)
 *   npx tsx tests/perf/route-js.ts                  → /construction, budget < 250 kB gz beyond the CRM shell; exit 1 on breach
 *   npx tsx tests/perf/route-js.ts --route /materials --max-kb 250 --dir .next
 *
 * Source: `.next/diagnostics/route-bundle-stats.json` (Next 16 writes it on every build): per app route, the chunks a
 * first load of that route downloads. Each chunk is gzipped (zlib default level, like run-latency.ts `maxGzipBytes`)
 * and counted once. 1 kB = 1,000 bytes.
 *
 * Measured like M06-D14: the budget applies to the route's OWN JS beyond the shared CRM shell, because the Next
 * runtime + root layout + CRM shell alone are ~300 kB gz (no CRM page is under 250 kB in total). The shell = the
 * chunks EVERY page using `components/crm-shell` loads (found from app/<route>/page.tsx); with this definition the
 * M06 routes give the M06-D14 figures again (/materials ~170 kB, /purchase-orders ~150 kB). The total first-load
 * size is printed too. Lazy chunks (next/dynamic, e.g. the dashboard charts) are not first-load JS.
 */
import { existsSync, readFileSync } from "fs";
import path from "path";
import { gzipSync } from "zlib";

export type RouteBundleStat = { route: string; firstLoadChunkPaths: string[] };

/** Chunks every given route loads (their intersection). */
export function sharedChunks(stats: readonly RouteBundleStat[]): Set<string> {
  if (stats.length === 0) return new Set();
  const [first, ...rest] = stats;
  const shared = new Set(first.firstLoadChunkPaths);
  for (const stat of rest) {
    const own = new Set(stat.firstLoadChunkPaths);
    for (const chunk of shared) if (!own.has(chunk)) shared.delete(chunk);
  }
  return shared;
}

/** Routes whose page source imports the CRM shell (`readPage` returns the page source, or null when there is none). */
export function crmShellRoutes(stats: readonly RouteBundleStat[], readPage: (route: string) => string | null): RouteBundleStat[] {
  return stats.filter((stat) => /components\/crm-shell['"]/.test(readPage(stat.route) ?? ""));
}

export type RouteJsSize = { route: string; totalGzipBytes: number; shellGzipBytes: number; ownGzipBytes: number; ownChunks: number; totalChunks: number; shellRoutes: number };

/** Gzip sizes of a route's first-load chunks: total, CRM shell (shared by every shell route) and own (total − shell). */
export function routeJsSize(stats: readonly RouteBundleStat[], route: string, shellRoutes: readonly RouteBundleStat[], gzipBytesOf: (chunk: string) => number): RouteJsSize {
  const stat = stats.find((entry) => entry.route === route);
  if (!stat) throw new Error(`[route-js] route ${route} is not in route-bundle-stats.json`);
  if (shellRoutes.length === 0) throw new Error("[route-js] no route imports components/crm-shell: cannot tell the shell apart");
  const shell = sharedChunks(shellRoutes);
  const chunks = [...new Set(stat.firstLoadChunkPaths)];
  let totalGzipBytes = 0;
  let shellGzipBytes = 0;
  for (const chunk of chunks) {
    const size = gzipBytesOf(chunk);
    totalGzipBytes += size;
    if (shell.has(chunk)) shellGzipBytes += size;
  }
  return {
    route,
    totalGzipBytes,
    shellGzipBytes,
    ownGzipBytes: totalGzipBytes - shellGzipBytes,
    ownChunks: chunks.filter((chunk) => !shell.has(chunk)).length,
    totalChunks: chunks.length,
    shellRoutes: shellRoutes.length,
  };
}

function argument(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index > -1 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function main() {
  const route = argument("--route", "/construction");
  const maxKb = Number(argument("--max-kb", "250"));
  const dir = path.resolve(argument("--dir", ".next"));
  // The project root holds app/ and the build dir; chunk paths in the stats are relative to it (".next/static/…").
  const root = path.dirname(dir);
  const statsFile = path.join(dir, "diagnostics", "route-bundle-stats.json");
  if (!existsSync(statsFile)) throw new Error(`[route-js] ${statsFile} not found: run \`npm run build\` first (Next 16 writes it on every build)`);
  const stats = JSON.parse(readFileSync(statsFile, "utf8")) as RouteBundleStat[];
  const readPage = (pageRoute: string) => {
    // CRM pages live in the (crm) route group, which is not part of the URL.
    const segments = pageRoute.split("/").filter(Boolean);
    const file = [path.join(root, "app", ...segments, "page.tsx"), path.join(root, "app", "(crm)", ...segments, "page.tsx")].find(existsSync);
    return file ? readFileSync(file, "utf8") : null;
  };
  const chunkFile = (chunk: string) => path.join(dir, chunk.replace(/^\.next[\\/]/, ""));
  const size = routeJsSize(stats, route, crmShellRoutes(stats, readPage), (chunk) => gzipSync(readFileSync(chunkFile(chunk))).length);
  const kb = (bytes: number) => (bytes / 1000).toFixed(1);
  const pass = size.ownGzipBytes < maxKb * 1000;
  console.log(
    `[route-js] ${route}: own JS ${kb(size.ownGzipBytes)} kB gz (${size.ownChunks} chunks) beyond the CRM shell ` +
      `${kb(size.shellGzipBytes)} kB gz (shared by ${size.shellRoutes} shell routes); first load ${kb(size.totalGzipBytes)} kB gz ` +
      `(${size.totalChunks} chunks); budget own < ${maxKb} kB gz → ${pass ? "PASS" : "FAIL"}`
  );
  if (!pass) process.exitCode = 1;
}

if (process.argv[1] && /route-js\.ts$/.test(process.argv[1])) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
