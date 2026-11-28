import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";

/** Scans app/api/** and db/repository/** for findById-family calls (00-GROUND-RULES §3.3). */
export const SCAN_DIRS = ["app/api", "db/repository"];
export const FINDBYID_PATTERN = /\.(findById|findByIdAndUpdate|findByIdAndDelete)\s*\(/g;

export type FindByIdCounts = Record<string, Record<string, number>>;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js)$/.test(name)) out.push(full);
  }
  return out;
}

export function scanFindById(root: string = process.cwd()): FindByIdCounts {
  const counts: FindByIdCounts = {};
  for (const dir of SCAN_DIRS) {
    for (const full of walk(path.join(root, dir))) {
      const source = readFileSync(full, "utf8");
      for (const match of source.matchAll(FINDBYID_PATTERN)) {
        const file = path.relative(root, full).replace(/\\/g, "/");
        counts[file] ??= {};
        counts[file][match[1]] = (counts[file][match[1]] ?? 0) + 1;
      }
    }
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}
