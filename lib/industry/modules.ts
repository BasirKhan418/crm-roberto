/**
 * Which modules belong to a trade (pure, client-safe).
 *
 * Every company works with the general modules (clients, quotes, invoices, projects, tasks, calendar, expenses,
 * tickets, dashboard…). The construction family only makes sense for building trades: a template asks for it by
 * listing "construction" in `moduleKeys`. For every other industry the family is hidden from the workspace: menus,
 * project tabs, settings tabs, role matrix, quick actions, wording.
 *
 * Hidden is not disabled: the licence does not change, and an administrator can show the module again in
 * Settings → Modules.
 */
export const CONSTRUCTION_FAMILY = ["construction", "aiTenderImport", "voiceMessages", "videoMessages", "aiTranscription"] as const;

const FAMILY = new Set<string>(CONSTRUCTION_FAMILY);

export function isConstructionFamilyKey(moduleKey: string): boolean {
  return FAMILY.has(moduleKey);
}

/** The industry template asks for the construction family. */
export function isBuildingTrade(templateModuleKeys: ReadonlyArray<string>): boolean {
  return templateModuleKeys.some(isConstructionFamilyKey);
}

/** Modules to hide for an industry, from the modules its template lists. */
export function modulesHiddenForIndustry(templateModuleKeys: ReadonlyArray<string>): string[] {
  return isBuildingTrade(templateModuleKeys) ? [] : [...CONSTRUCTION_FAMILY];
}

/** The hidden list after choosing an industry: only the construction family follows it, other choices are kept. */
export function hiddenModulesAfterIndustry(current: ReadonlyArray<string>, templateModuleKeys: ReadonlyArray<string>): string[] {
  return [...new Set([...current.filter((key) => !isConstructionFamilyKey(key)), ...modulesHiddenForIndustry(templateModuleKeys)])].sort();
}

type WorkspaceUser = { featureFlags?: { construction?: boolean } | null; hiddenModules?: ReadonlyArray<string> | null } | null | undefined;

/** The construction screens belong to this workspace: licensed AND not hidden (by the industry or by the company). */
export function showsConstruction(user: WorkspaceUser): boolean {
  return user?.featureFlags?.construction === true && !(user.hiddenModules ?? []).includes("construction");
}
