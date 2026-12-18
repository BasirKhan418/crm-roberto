/**
 * Which modules belong to a trade (pure, client-safe).
 *
 * Every company works with the general modules (clients, quotes, invoices, projects, tasks, calendar, expenses,
 * tickets, dashboard…). The construction family only makes sense for building trades: a template asks for it by
 * listing "construction" in `moduleKeys`. For every other industry the family is hidden from the workspace: menus,
 * project tabs, settings tabs, role matrix, quick actions, wording.
 *
 * Field-service trades (garages…) list "construction" AND the "fieldService" capability: they get the workshop half of
 * the "Construction & Field Service" licence (planning, team, absences, checklists, materials and stock, purchase
 * orders, photos, project chat) without the building-site screens (tenders, construction dashboard, work items,
 * progress billing, amendments, completion reports): `showsSiteWork()`.
 *
 * Industry capabilities are template `moduleKeys` that are not licensed modules: "fieldService" (above) and
 * "vehicles" (customer vehicles on quotes, invoices and repair orders, with maintenance reminders).
 *
 * Hidden is not disabled: the licence does not change, and an administrator can show the module again in
 * Settings → Modules.
 */
export const CONSTRUCTION_FAMILY = ["construction", "aiTenderImport", "voiceMessages", "videoMessages", "aiTranscription"] as const;

const FAMILY = new Set<string>(CONSTRUCTION_FAMILY);

export function isConstructionFamilyKey(moduleKey: string): boolean {
  return FAMILY.has(moduleKey);
}

/** Industry capabilities (template moduleKeys that are not licensed modules). */
export const FIELD_SERVICE_CAPABILITY = "fieldService";
export const VEHICLES_CAPABILITY = "vehicles";
export const INDUSTRY_CAPABILITIES = [FIELD_SERVICE_CAPABILITY, VEHICLES_CAPABILITY] as const;

/** A field-service trade: the workshop half of the construction licence, without the building-site screens. */
export function isFieldServiceTrade(templateModuleKeys: ReadonlyArray<string>): boolean {
  return templateModuleKeys.includes(FIELD_SERVICE_CAPABILITY) && templateModuleKeys.some(isConstructionFamilyKey);
}

/** The industry template asks for the construction family as a building trade. */
export function isBuildingTrade(templateModuleKeys: ReadonlyArray<string>): boolean {
  return templateModuleKeys.some(isConstructionFamilyKey) && !templateModuleKeys.includes(FIELD_SERVICE_CAPABILITY);
}

/** The industry works with the construction licence (building trade or field service). */
export function usesConstructionModules(templateModuleKeys: ReadonlyArray<string>): boolean {
  return templateModuleKeys.some(isConstructionFamilyKey);
}

/** Modules to hide for an industry, from the modules its template lists. */
export function modulesHiddenForIndustry(templateModuleKeys: ReadonlyArray<string>): string[] {
  if (isBuildingTrade(templateModuleKeys)) return [];
  // Field service: tender import is a building-site tool; everything else of the family stays.
  if (isFieldServiceTrade(templateModuleKeys)) return ["aiTenderImport"];
  return [...CONSTRUCTION_FAMILY];
}

/** The hidden list after choosing an industry: only the construction family follows it, other choices are kept. */
export function hiddenModulesAfterIndustry(current: ReadonlyArray<string>, templateModuleKeys: ReadonlyArray<string>): string[] {
  return [...new Set([...current.filter((key) => !isConstructionFamilyKey(key)), ...modulesHiddenForIndustry(templateModuleKeys)])].sort();
}

type WorkspaceUser = {
  featureFlags?: { construction?: boolean } | null;
  hiddenModules?: ReadonlyArray<string> | null;
  /** The company's industry template moduleKeys (GET /api/me `industryModules`). */
  industryModules?: ReadonlyArray<string> | null;
} | null | undefined;

/**
 * Garage QA report 18 Dec 2026 (G1): the workshop of a vehicle trade (reception, repair tracking, quality control and
 * delivery, claims, photos, parts). It is the core of the trade: it follows the licence only, never the "hidden"
 * list, so the menu entries (shown with the licence) and their pages always agree. A garage created with the first
 * garage template had "construction" hidden: its menus opened the dashboard.
 */
export function showsWorkshop(user: WorkspaceUser): boolean {
  return user?.featureFlags?.construction === true && usesVehicles(user);
}

/** The hidden list a user sees: a licensed vehicle trade never hides its workshop ("construction"), see showsWorkshop. */
export function hiddenModulesForTrade(hidden: ReadonlyArray<string> | null | undefined, industryModules: ReadonlyArray<string>, constructionLicensed: boolean): string[] {
  const list = [...(hidden ?? [])];
  return constructionLicensed && industryModules.includes(VEHICLES_CAPABILITY) ? list.filter((key) => key !== "construction") : list;
}

/** The construction screens belong to this workspace: licensed AND not hidden (by the industry or by the company). */
export function showsConstruction(user: WorkspaceUser): boolean {
  if (showsWorkshop(user)) return true;
  return user?.featureFlags?.construction === true && !(user?.hiddenModules ?? []).includes("construction");
}

/**
 * The building-site screens (tenders, construction dashboard, work items, progress billing, amendments, completion
 * reports): the construction workspace of a building trade, never of a field-service trade.
 */
export function showsSiteWork(user: WorkspaceUser): boolean {
  return showsConstruction(user) && !(user?.industryModules ?? []).includes(FIELD_SERVICE_CAPABILITY);
}

/** The company's trade is a field-service one (garage): no building-site screens (site dashboard, tenders). */
export function isFieldServiceUser(user: WorkspaceUser): boolean {
  return (user?.industryModules ?? []).includes(FIELD_SERVICE_CAPABILITY);
}

/** Customer vehicles (garages): the industry lists the "vehicles" capability. */
export function usesVehicles(user: WorkspaceUser): boolean {
  return (user?.industryModules ?? []).includes(VEHICLES_CAPABILITY);
}
