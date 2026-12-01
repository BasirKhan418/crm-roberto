/**
 * expectIndexUsed (01-TESTING-STRATEGY §4.2): runs the query with explain("executionStats") and
 * fails when any plan stage is a COLLSCAN. Returns the names of the indexes the winning plan used,
 * so tests can also assert WHICH index serves a hot query.
 */
import type { Model } from "mongoose";
import { expect } from "vitest";

type PlanNode = Record<string, unknown>;

function collect(node: unknown, stages: string[], indexes: string[]) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collect(item, stages, indexes);
    return;
  }
  const record = node as PlanNode;
  if (typeof record.stage === "string") stages.push(record.stage);
  if (typeof record.indexName === "string") indexes.push(record.indexName);
  for (const [key, value] of Object.entries(record)) {
    // Rejected plans are alternatives the planner did not run; only the winning plan counts.
    if (key === "rejectedPlans" || key === "allPlansExecution") continue;
    collect(value, stages, indexes);
  }
}

export async function expectIndexUsed<T>(
  model: Model<T>,
  filter: Record<string, unknown>,
  sort: Record<string, 1 | -1> = {},
  limit = 20
): Promise<{ indexes: string[]; stages: string[] }> {
  const explained = (await model.find(filter).sort(sort).limit(limit).explain("executionStats")) as unknown;
  const root = Array.isArray(explained) ? explained[0] : explained;
  const planner = (root as PlanNode)?.queryPlanner as PlanNode | undefined;
  expect(planner, "explain() returned no queryPlanner").toBeTruthy();

  const stages: string[] = [];
  const indexes: string[] = [];
  collect(planner?.winningPlan, stages, indexes);

  expect(stages, `COLLSCAN in winning plan for ${model.modelName} ${JSON.stringify(filter)}`).not.toContain("COLLSCAN");
  expect(indexes.length, `no index used by ${model.modelName}`).toBeGreaterThan(0);
  return { indexes: [...new Set(indexes)], stages };
}
