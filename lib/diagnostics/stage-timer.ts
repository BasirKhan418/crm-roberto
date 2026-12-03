/**
 * KI-004 (M06): per-stage timings for a slow request. `mark(name)` records the time since the previous mark;
 * `report(label, ref)` logs one line ONLY when the total exceeds `thresholdMs` (default 3 s). Never logs content.
 */
export type StageTimer = { mark: (name: string) => void; report: (label: string, ref?: string) => number; stages: () => Array<[string, number]> };

export function createStageTimer(options: { thresholdMs?: number; now?: () => number; log?: (line: string) => void } = {}): StageTimer {
  const now = options.now ?? (() => performance.now());
  const log = options.log ?? ((line: string) => console.warn(line));
  const threshold = options.thresholdMs ?? 3000;
  const start = now();
  let last = start;
  const stages: Array<[string, number]> = [];
  return {
    mark(name) {
      const at = now();
      stages.push([name, Math.round(at - last)]);
      last = at;
    },
    report(label, ref) {
      const total = Math.round(now() - start);
      if (total > threshold) log(`[slow] ${label}${ref ? ` ${ref}` : ""} total=${total}ms ${stages.map(([name, ms]) => `${name}=${ms}ms`).join(" ")}`);
      return total;
    },
    stages: () => [...stages],
  };
}
