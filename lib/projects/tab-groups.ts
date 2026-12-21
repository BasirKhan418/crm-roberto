/** Tabs of the project page, in display order, and the groups that hold them when there are too many for one row. */
export const PROJECT_TABS = ['overview', 'reception', 'claims', 'workItems', 'progress', 'journal', 'clientReports', 'tasks', 'calendar', 'time', 'amendments', 'billing', 'finance', 'materials', 'documents', 'photos', 'completion', 'links', 'messages', 'decisions', 'history'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

export const PROJECT_TAB_GROUPS = [
  // Garages: the vehicle reception report (§6) and the insurance claims (§9) sit next to the overview.
  { key: 'overview', tabs: ['overview', 'reception', 'claims'] },
  // Site journal (« Journal de chantier »): the daily site reports, next to the progress.
  { key: 'followUp', tabs: ['workItems', 'progress', 'journal', 'clientReports', 'tasks', 'calendar', 'time'] },
  { key: 'finances', tabs: ['billing', 'amendments', 'finance'] },
  { key: 'materials', tabs: ['materials'] },
  { key: 'documents', tabs: ['documents', 'photos', 'completion', 'links'] },
  { key: 'exchanges', tabs: ['messages', 'decisions', 'history'] },
] as const satisfies ReadonlyArray<{ key: string; tabs: readonly ProjectTab[] }>;
export type ProjectTabGroup = (typeof PROJECT_TAB_GROUPS)[number]['key'];

/** Above this many tabs, the page shows groups. */
const SINGLE_ROW_LIMIT = 8;

/** The groups to show (only those with a visible tab), or null when one row is enough. */
export function projectTabGroups(visible: readonly ProjectTab[]): Array<{ key: ProjectTabGroup; tabs: ProjectTab[] }> | null {
  if (visible.length <= SINGLE_ROW_LIMIT) return null;
  return PROJECT_TAB_GROUPS.map((group) => ({ key: group.key, tabs: (group.tabs as readonly ProjectTab[]).filter((tab) => visible.includes(tab)) })).filter((group) => group.tabs.length > 0);
}
