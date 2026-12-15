/**
 * Test report v3 C3: the Pilotage chart counts chantiers per step of the company's chantier journey (the steps the
 * list, the board and the chantier page show), with « En pause » and « Annulé » as separate states. Without a
 * journey the dashboard keeps its per-status chart (null here).
 */
import type { WorkflowStepLike } from "@/lib/workflows/constants";
import { projectStep } from "@/lib/projects/step-status";

export type DashboardStepCount = {
  key: string;
  kind: "step" | "on_hold" | "cancelled";
  label: { en: string; fr: string } | null;
  color: string | null;
  count: number;
};

export function stepBreakdown(
  projects: ReadonlyArray<{ status: string; workflowStep?: string | null }>,
  definition: { steps: WorkflowStepLike[] } | null | undefined
): DashboardStepCount[] | null {
  if (!definition || definition.steps.length === 0) return null;
  const steps = [...definition.steps].sort((a, b) => a.order - b.order);
  const counts = new Map<string, number>();
  let onHold = 0;
  let cancelled = 0;
  for (const project of projects) {
    if (project.status === "on_hold") onHold += 1;
    else if (project.status === "cancelled") cancelled += 1;
    else {
      const key = projectStep({ steps }, project);
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const rows: DashboardStepCount[] = steps
    .filter((step) => (counts.get(step.key) ?? 0) > 0)
    .map((step) => ({ key: step.key, kind: "step", label: { en: step.label.en, fr: step.label.fr }, color: step.color ? String(step.color) : null, count: counts.get(step.key) ?? 0 }));
  if (onHold > 0) rows.push({ key: "on_hold", kind: "on_hold", label: null, color: null, count: onHold });
  if (cancelled > 0) rows.push({ key: "cancelled", kind: "cancelled", label: null, color: null, count: cancelled });
  return rows;
}
