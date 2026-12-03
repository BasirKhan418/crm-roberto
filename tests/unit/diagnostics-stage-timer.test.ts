/** KI-004: the stage timer logs one line only for slow requests, with per-stage durations and no content. */
import { describe, expect, it } from "vitest";

import { createStageTimer } from "@/lib/diagnostics/stage-timer";

function clock(times: number[]) {
  let index = 0;
  return () => times[Math.min(index++, times.length - 1)];
}

describe("createStageTimer", () => {
  it("logs the stages when the total exceeds the threshold", () => {
    const lines: string[] = [];
    const timer = createStageTimer({ now: clock([0, 100, 4100, 4300, 4350]), log: (line) => lines.push(line) });
    timer.mark("pdf");
    timer.mark("email");
    timer.mark("status");
    expect(timer.report("POST /x", "abc")).toBe(4350);
    expect(lines).toEqual(["[slow] POST /x abc total=4350ms pdf=100ms email=4000ms status=200ms"]);
  });

  it("stays silent under the threshold", () => {
    const lines: string[] = [];
    const timer = createStageTimer({ now: clock([0, 10, 20]), log: (line) => lines.push(line) });
    timer.mark("pdf");
    expect(timer.report("POST /x")).toBe(20);
    expect(lines).toEqual([]);
    expect(timer.stages()).toEqual([["pdf", 10]]);
  });

  it("uses a custom threshold", () => {
    const lines: string[] = [];
    const timer = createStageTimer({ thresholdMs: 5, now: clock([0, 10]), log: (line) => lines.push(line) });
    timer.report("GET /y");
    expect(lines).toEqual(["[slow] GET /y total=10ms "]);
  });
});
