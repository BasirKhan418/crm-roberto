/** Shapes of GET /api/dashboard/operations (pure, client-safe). */
type Localized = { en: string; fr: string };

export type OperationsPipeline = {
  entity: "project" | "task" | "quote";
  name: Localized;
  steps: Array<{ key: string; label: Localized; color: string; count: number }>;
};

/** null = the caller may not view that module. */
export type OperationsSummary = {
  projects: { active: number; late: number } | null;
  tasks: { open: number; today: number; overdue: number } | null;
  appointments: { today: number } | null;
  pipelines: OperationsPipeline[];
};
