/**
 * Universal Planning spec (18 Dec 2026, §6): one planner engine, configured per existing sector (pure, client-safe).
 * The 13 industries offered by ROBY-HUB map to 6 planning profiles. A profile says which groupings make sense, which
 * one opens first, the period it opens on, the resource kinds it books, the words of the project rows and the
 * departments it suggests (suggestions only: a company edits its own in Settings → Planning).
 *
 * Scope guard (§6): no new sector, no vertical module. A grouping is only offered when the company has something to
 * show in it (planningGroupingsFor()).
 */
import {
  FIELD_RESOURCE_KINDS,
  OFFICE_KINDS,
  WORKSHOP_KINDS,
  type PlanningDepartment,
  type PlanningGrouping,
  type PlanningPeriod,
  type ResourceKind,
} from "@/lib/planning/resources";

export const PLANNING_PROFILES = ["field_service", "workshop", "it_projects", "creative", "commerce", "services"] as const;
export type PlanningProfile = (typeof PLANNING_PROFILES)[number];

/** The 13 existing sectors (industry template keys) → planning profile. */
export const SECTOR_PLANNING_PROFILE: Record<string, PlanningProfile> = {
  construction: "field_service",
  electrician: "field_service",
  plumber: "field_service",
  painter: "field_service",
  carpenter: "field_service",
  gardener: "field_service",
  cleaning: "field_service",
  garage: "workshop",
  it_services: "it_projects",
  graphic_design: "creative",
  retail: "commerce",
  professional_services: "services",
  architecture: "services",
};

export const PLANNING_SECTOR_KEYS = Object.keys(SECTOR_PLANNING_PROFILE);

/**
 * How the project rows are named per sector (spec §6 table): sites/projects, sites/interventions, projects/tickets,
 * projects/tasks, files/projects. The key is planning.groupings.project_<variant>.
 */
export type ProjectRowVariant = "sites_projects" | "sites_interventions" | "repair_orders" | "projects_tickets" | "projects_tasks" | "files_projects" | "files_sites" | "projects";

export type PlanningProfileConfig = {
  profile: PlanningProfile;
  groupings: readonly PlanningGrouping[];
  defaultGrouping: PlanningGrouping;
  periods: readonly PlanningPeriod[];
  defaultPeriod: PlanningPeriod;
  resourceKinds: readonly ResourceKind[];
  /** Label of the "resource" grouping: planning.groupings.resource_<variant>. */
  resourceVariant: "material_vehicles" | "equipment" | "rooms" | "equipment_spaces";
  projectVariant: ProjectRowVariant;
  /**
   * Label of the "department" grouping when the sector calls it differently: commerce plans per establishment
   * (shop, showroom, warehouse), configured as departments in Settings → Planning (§6, no new vertical module).
   */
  departmentVariant?: "establishments";
  /** Suggested departments when the company has none yet (labels per locale). */
  suggestedDepartments: ReadonlyArray<{ key: string; label: { en: string; fr: string }; color: PlanningDepartment["color"] }>;
  /** Working hours until the company saves its own (approved garage mockup: 08:00–17:00); else the global default. */
  defaultHours?: { dayStart: string; dayEnd: string };
};

const ALL_PERIODS = ["day", "week", "month", "list"] as const;

const GARAGE_DEPARTMENTS: PlanningProfileConfig["suggestedDepartments"] = [
  { key: "mechanics", label: { en: "Mechanics", fr: "Mécanique" }, color: "blue" },
  { key: "bodywork", label: { en: "Bodywork", fr: "Carrosserie" }, color: "amber" },
  { key: "painting", label: { en: "Painting", fr: "Peinture" }, color: "violet" },
  { key: "tyres", label: { en: "Tyres", fr: "Pneumatiques" }, color: "emerald" },
  { key: "diagnostic", label: { en: "Diagnostic", fr: "Diagnostic" }, color: "cyan" },
];

const PROFILES: Record<PlanningProfile, Omit<PlanningProfileConfig, "projectVariant">> = {
  field_service: {
    profile: "field_service",
    groupings: ["person", "team", "project", "resource"],
    defaultGrouping: "person",
    periods: ALL_PERIODS,
    defaultPeriod: "week",
    resourceKinds: FIELD_RESOURCE_KINDS,
    resourceVariant: "material_vehicles",
    suggestedDepartments: [],
  },
  workshop: {
    profile: "workshop",
    groupings: ["person", "team", "vehicle", "resource", "department"],
    defaultGrouping: "person",
    periods: ALL_PERIODS,
    defaultPeriod: "day",
    resourceKinds: WORKSHOP_KINDS,
    resourceVariant: "equipment",
    suggestedDepartments: GARAGE_DEPARTMENTS,
    defaultHours: { dayStart: "08:00", dayEnd: "17:00" },
  },
  it_projects: {
    profile: "it_projects",
    groupings: ["person", "team", "project", "client", "department"],
    defaultGrouping: "person",
    periods: ALL_PERIODS,
    defaultPeriod: "week",
    resourceKinds: OFFICE_KINDS,
    resourceVariant: "equipment",
    suggestedDepartments: [],
  },
  creative: {
    profile: "creative",
    groupings: ["person", "team", "project", "client", "department"],
    defaultGrouping: "person",
    periods: ALL_PERIODS,
    defaultPeriod: "week",
    resourceKinds: OFFICE_KINDS,
    resourceVariant: "equipment",
    suggestedDepartments: [],
  },
  commerce: {
    profile: "commerce",
    groupings: ["person", "team", "department", "client", "resource"],
    defaultGrouping: "person",
    periods: ALL_PERIODS,
    defaultPeriod: "week",
    resourceKinds: OFFICE_KINDS,
    resourceVariant: "equipment_spaces",
    departmentVariant: "establishments",
    suggestedDepartments: [],
  },
  services: {
    profile: "services",
    groupings: ["person", "team", "client", "project", "department", "resource"],
    defaultGrouping: "person",
    periods: ALL_PERIODS,
    defaultPeriod: "week",
    resourceKinds: OFFICE_KINDS,
    resourceVariant: "rooms",
    suggestedDepartments: [],
  },
};

const PROJECT_VARIANT: Record<string, ProjectRowVariant> = {
  construction: "sites_projects",
  carpenter: "sites_projects",
  electrician: "sites_interventions",
  plumber: "sites_interventions",
  painter: "sites_interventions",
  gardener: "sites_interventions",
  cleaning: "sites_interventions",
  garage: "repair_orders",
  it_services: "projects_tickets",
  graphic_design: "projects_tasks",
  retail: "projects",
  professional_services: "files_projects",
  architecture: "files_sites",
};

/**
 * The configuration of a company's sector. A company without a sector (or with one created later by the Super Admin)
 * gets the field-service profile when it has the construction module, the services profile otherwise.
 */
export function planningProfileFor(industryKey: string | null | undefined, options: { construction?: boolean } = {}): PlanningProfileConfig {
  const key = industryKey ?? "";
  const profile = SECTOR_PLANNING_PROFILE[key] ?? (options.construction ? "field_service" : "services");
  const variant = PROJECT_VARIANT[key] ?? (profile === "field_service" ? "sites_projects" : profile === "workshop" ? "repair_orders" : "projects");
  return { ...PROFILES[profile], projectVariant: variant };
}

/** What the company actually has, to hide empty groupings (§6 scope guard). */
export type PlanningInventory = { teams: number; resources: number; departments: number; vehicles: boolean; clients: boolean };

/** Groupings to offer, in the profile's order: person and project always, others only when there is data. */
export function planningGroupingsFor(config: PlanningProfileConfig, inventory: PlanningInventory): PlanningGrouping[] {
  return config.groupings.filter((grouping) => {
    if (grouping === "team") return inventory.teams > 0;
    if (grouping === "resource") return inventory.resources > 0;
    if (grouping === "department") return inventory.departments > 0;
    if (grouping === "vehicle") return inventory.vehicles;
    if (grouping === "client") return inventory.clients;
    return true;
  });
}

/** Suggested departments in one language (Settings → Planning "Use the suggested departments"). */
export function suggestedDepartments(config: PlanningProfileConfig, locale: "en" | "fr"): PlanningDepartment[] {
  return config.suggestedDepartments.map((department) => ({ key: department.key, label: department.label[locale], color: department.color }));
}
