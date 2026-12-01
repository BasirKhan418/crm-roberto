/**
 * Deterministic ids shared by tests/perf/seed-perf.ts (writes them) and tests/perf/run-latency.ts
 * (sends them in request bodies and paths). Same hashing as tests/setup/factories.ts seedObjectId(), kept
 * dependency-free so the latency runner does not load the Mongoose models.
 */
import { createHash } from "crypto";

export function perfObjectIdHex(label: string): string {
  return createHash("sha1").update(label).digest("hex").slice(0, 24);
}

/** Quotes 0…PERF_WORKFLOW_QUOTES-1 of the Perf company are moved through the perf quote workflow. */
export const PERF_WORKFLOW_QUOTES = 1_050;

export const perfQuoteIdHex = (index: number) => perfObjectIdHex(`quote:perf:${index}`);

/** M03/T7: projects, tasks and users of the Perf company have deterministic ids. */
export const perfProjectIdHex = (index: number) => perfObjectIdHex(`project:perf:${index}`);
export const perfTaskIdHex = (index: number) => perfObjectIdHex(`task:perf:${index}`);

/** Tasks 0…PERF_CYCLE_TASKS-1 are open tasks of the perf admin, moved todo ⇄ in_progress by the status cycle (D54). */
export const PERF_CYCLE_TASKS = 1_050;

/** The perf admin's raw ICS feed token (only its SHA-256 hash is stored, like real tokens). 43 characters. */
export const PERF_ICS_TOKEN = "perfIcsFeedToken-".padEnd(43, "0");

/** Named record sets a budget `cycle` can reference (tests/perf/budgets.json). */
export const PERF_RECORD_SETS: Record<string, () => string[]> = {
  workflowQuotes: () => Array.from({ length: PERF_WORKFLOW_QUOTES }, (_, index) => perfQuoteIdHex(index)),
  cycleTasks: () => Array.from({ length: PERF_CYCLE_TASKS }, (_, index) => perfTaskIdHex(index)),
};

/** First and last day ("YYYY-MM-DD") of the Europe/Luxembourg calendar month containing `now`. */
export function luxembourgMonthRange(now: Date = new Date()): { from: string; to: string } {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Luxembourg", year: "numeric", month: "2-digit" })
    .format(now)
    .split("-")
    .map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  return { from: `${prefix}-01`, to: `${prefix}-${String(lastDay).padStart(2, "0")}` };
}

/**
 * M03-D69: budget paths may carry placeholders, resolved when the runner starts:
 *   {{id:<label>}}  → perfObjectIdHex(label) (e.g. {{id:project:perf:0}}),
 *   {{monthFrom}} / {{monthTo}} → the current Luxembourg month (the perf data is dated relative to the seed time),
 *   {{icsToken}}    → PERF_ICS_TOKEN.
 * `{{recordId}}` is left for the cycle runner. Unknown placeholders throw.
 */
export function resolvePerfPath(path: string, now: Date = new Date()): string {
  const month = luxembourgMonthRange(now);
  return path.replace(/\{\{([^}]+)\}\}/g, (match, key: string) => {
    if (key === "recordId") return match;
    if (key.startsWith("id:")) return perfObjectIdHex(key.slice(3));
    if (key === "monthFrom") return month.from;
    if (key === "monthTo") return month.to;
    if (key === "icsToken") return PERF_ICS_TOKEN;
    throw new Error(`Unknown perf path placeholder ${match}`);
  });
}
