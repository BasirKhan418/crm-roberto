/**
 * M07/T7: the progress-batch budget's record set and body builder (tests/perf/perf-ids.ts), which the latency runner
 * uses to send valid 300-entry batches, and the new budgets' placeholders.
 */
import { readFileSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import { batchProgressSchema } from "@/validators/progress.schema";
import {
  PERF_CYCLE_BODY_BUILDERS,
  PERF_M07_BATCH_ITEMS,
  PERF_M07_BATCH_PROJECTS,
  PERF_RECORD_SETS,
  perfM07BatchProjectIdHex,
  perfM07BatchWorkItemIdHex,
  perfObjectIdHex,
  resolvePerfPath,
} from "@/tests/perf/perf-ids";

describe("M07/T7 progress batch record set", () => {
  it("lists the batch projects: distinct ObjectId hex strings, one more than the 20 connections", () => {
    const projects = PERF_RECORD_SETS.m07BatchProjects();
    expect(projects).toHaveLength(PERF_M07_BATCH_PROJECTS);
    expect(projects.length).toBeGreaterThanOrEqual(21);
    expect(new Set(projects).size).toBe(projects.length);
    expect(projects[0]).toBe(perfObjectIdHex("project:perf:m07:batch:0"));
    for (const id of projects) expect(id).toMatch(/^[0-9a-f]{24}$/);
  });

  it("work-item ids derive from the project id (distinct per project and per item)", () => {
    const a = perfM07BatchProjectIdHex(0);
    const b = perfM07BatchProjectIdHex(1);
    expect(perfM07BatchWorkItemIdHex(a, 0)).not.toBe(perfM07BatchWorkItemIdHex(b, 0));
    expect(new Set(Array.from({ length: PERF_M07_BATCH_ITEMS }, (_, index) => perfM07BatchWorkItemIdHex(a, index))).size).toBe(PERF_M07_BATCH_ITEMS);
  });
});

describe("M07/T7 m07ProgressBatch body builder", () => {
  const build = PERF_CYCLE_BODY_BUILDERS.m07ProgressBatch;

  it("builds a 300-entry batch the API schema accepts, every item of the project at the given percent", () => {
    const project = perfM07BatchProjectIdHex(3);
    const body = build(project, { percent: 45 });
    const parsed = batchProgressSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    expect(parsed.data!.entries).toHaveLength(300);
    expect(parsed.data!.entries[0]).toEqual({ workItemId: perfM07BatchWorkItemIdHex(project, 0), mode: "percent", value: 45 });
    expect(parsed.data!.entries.every((entry) => entry.mode === "percent" && entry.value === 45)).toBe(true);
  });

  it("refuses a percent outside 0…100", () => {
    expect(() => build(perfM07BatchProjectIdHex(0), { percent: 101 })).toThrow("m07ProgressBatch needs a percent");
    expect(() => build(perfM07BatchProjectIdHex(0), { })).toThrow("m07ProgressBatch needs a percent");
  });
});

describe("M07/T7 budgets", () => {
  type Budget = { name: string; method: string; path: string; p95: number; p99: number; connections?: number; body?: unknown; cycle?: { records: string; bodyBuilder?: string; bodies: Record<string, unknown>[] } };
  const budgets = JSON.parse(readFileSync(path.join(process.cwd(), "tests/perf/budgets.json"), "utf8")) as { routes: Budget[] };
  const m07 = budgets.routes.filter((budget) => budget.name.startsWith("M07 "));

  it("has the M07 §8 T7 budgets with p99 = 2 × p95 and resolvable paths", () => {
    const byName = (prefix: string) => m07.find((budget) => budget.name.startsWith(prefix))!;
    expect(byName("M07 progress summary").p95).toBe(300);
    expect(byName("M07 billing summary").p95).toBe(400);
    expect(byName("M07 billing preview")).toMatchObject({ method: "POST", p95: 500 });
    expect(byName("M07 progress batch")).toMatchObject({ method: "POST", p95: 800 });
    expect(byName("M07 invoice PDF")).toMatchObject({ p95: 2000, connections: 1 });
    for (const budget of m07) {
      expect(budget.p99, budget.name).toBe(2 * budget.p95);
      expect(() => resolvePerfPath(budget.path), budget.name).not.toThrow();
    }
  });

  it("the batch cycle names a known record set and builder, and its bodies alternate two valid percents", () => {
    const batch = m07.find((budget) => budget.cycle)!;
    expect(PERF_RECORD_SETS[batch.cycle!.records]).toBeTypeOf("function");
    expect(PERF_CYCLE_BODY_BUILDERS[batch.cycle!.bodyBuilder!]).toBeTypeOf("function");
    expect(PERF_RECORD_SETS[batch.cycle!.records]().length).toBeGreaterThan(batch.connections ?? 20);
    const percents = batch.cycle!.bodies.map((body) => body.percent);
    expect(new Set(percents).size).toBe(2);
  });
});
