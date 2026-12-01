/**
 * Deterministic ids shared by tests/perf/seed-perf.ts (writes them) and tests/perf/run-latency.ts
 * (sends them in request bodies). Same hashing as tests/setup/factories.ts seedObjectId(), kept
 * dependency-free so the latency runner does not load the Mongoose models.
 */
import { createHash } from "crypto";

export function perfObjectIdHex(label: string): string {
  return createHash("sha1").update(label).digest("hex").slice(0, 24);
}

/** Quotes 0…PERF_WORKFLOW_QUOTES-1 of the Perf company are moved through the perf quote workflow. */
export const PERF_WORKFLOW_QUOTES = 1_050;

export const perfQuoteIdHex = (index: number) => perfObjectIdHex(`quote:perf:${index}`);

/** Named record sets a budget `cycle` can reference (tests/perf/budgets.json). */
export const PERF_RECORD_SETS: Record<string, () => string[]> = {
  workflowQuotes: () => Array.from({ length: PERF_WORKFLOW_QUOTES }, (_, index) => perfQuoteIdHex(index)),
};
