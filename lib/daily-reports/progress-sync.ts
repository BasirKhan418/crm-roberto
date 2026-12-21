/**
 * Client spec 21 Dec 2026 §3.2: the site journal's « Travaux réalisés » feed the project's progress (entered once).
 * Pure planner: from the report's lines (today's quantity or « terminé » per work item), what this report already
 * counted (appliedProgress) and the work items' current progress, the progress entries to write so that the project
 * counts exactly this report's lines once:
 *  - a new quantity → cumulative + quantity (quantity mode);
 *  - validated again after an unlock → only the difference (a lower value is a correction, never a duplicate);
 *  - « terminé » → 100 %; un-ticked later → back to the percent the line had before;
 *  - a line removed after it was counted → its quantity is taken back.
 */
export type ReportProgressLine = { workItemId: string; quantity: number | null; completed: boolean };
export type AppliedProgressLine = { workItemId: string; quantity: number; completed: boolean; previousPercent: number | null };
export type ProgressItemState = { contractQuantity: number; completedQuantity: number; completedPercent: number };

const round3 = (value: number) => Math.round(value * 1000) / 1000;

export function planReportProgress(params: {
  lines: readonly ReportProgressLine[];
  applied: readonly AppliedProgressLine[];
  items: ReadonlyMap<string, ProgressItemState>;
}): { entries: Array<{ workItemId: string; mode: "quantity" | "percent"; value: number; correction: boolean }>; applied: AppliedProgressLine[] } {
  const lines = new Map(params.lines.map((line) => [line.workItemId.toLowerCase(), line]));
  const applied = new Map(params.applied.map((line) => [line.workItemId.toLowerCase(), line]));
  const entries: Array<{ workItemId: string; mode: "quantity" | "percent"; value: number; correction: boolean }> = [];
  const nextApplied: AppliedProgressLine[] = [];
  for (const id of new Set([...lines.keys(), ...applied.keys()])) {
    const item = params.items.get(id);
    if (!item) continue;
    const target = lines.get(id) ?? { workItemId: id, quantity: null, completed: false };
    const before = applied.get(id) ?? { workItemId: id, quantity: 0, completed: false, previousPercent: null };
    // Browser re-test 22 Dec 2026: a line this report already applied (validated, unlocked, validated again) is a
    // « Correction » in the progress history, not new work.
    const correction = applied.has(id);
    const quantity = target.completed ? 0 : Math.max(0, target.quantity ?? 0);

    if (target.completed) {
      if (!before.completed && item.completedPercent < 100) entries.push({ workItemId: id, mode: "percent", value: 100, correction });
      nextApplied.push({ workItemId: id, quantity: 0, completed: true, previousPercent: before.completed ? before.previousPercent : item.completedPercent });
      continue;
    }
    if (before.completed) {
      // « terminé » taken back: return to the percent before it, plus today's quantity if any.
      const previousPercent = before.previousPercent ?? 0;
      if (quantity > 0 && item.contractQuantity > 0) {
        entries.push({ workItemId: id, mode: "quantity", value: round3((previousPercent / 100) * item.contractQuantity + quantity), correction });
      } else if (previousPercent !== item.completedPercent) {
        entries.push({ workItemId: id, mode: "percent", value: previousPercent, correction });
      }
    } else {
      const delta = round3(quantity - (before.quantity ?? 0));
      if (delta !== 0) entries.push({ workItemId: id, mode: "quantity", value: Math.max(0, round3(item.completedQuantity + delta)), correction });
    }
    if (quantity > 0) nextApplied.push({ workItemId: id, quantity, completed: false, previousPercent: null });
  }
  return { entries, applied: nextApplied };
}
