/**
 * Universal Planning spec (18 Dec 2026): the company's working time, departments, internal agenda categories and
 * birthday visibility (CompanySettings.planning / .agenda), merged with the defaults. companyId first, always.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CompanyProfile from "@/db/models/CompanyProfile";
import CompanySettings from "@/db/models/CompanySettings";
import { recordAuditLog } from "@/db/repository/audit";
import { countryCodeOf } from "@/lib/countries";
import { companyIndustry } from "@/lib/industry/company-industry";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import {
  BIRTHDAY_VISIBILITIES,
  DEFAULT_AGENDA_SETTINGS,
  DEFAULT_PLANNING_SETTINGS,
  DEPARTMENT_COLORS,
  INTERNAL_EVENT_VISIBILITIES,
  minutesOf,
  WEEKDAYS,
  type AgendaSettings,
  type BirthdayVisibility,
  type CustomInternalCategory,
  type DepartmentColor,
  type InternalEventVisibility,
  type PlanningDepartment,
  type PlanningSettings,
  type Weekday,
} from "@/lib/planning/resources";
import { planningProfileFor, SECTOR_PLANNING_PROFILE, suggestedDepartments, type PlanningProfileConfig } from "@/lib/planning/sector-config";
import { VEHICLES_CAPABILITY } from "@/lib/industry/modules";

type ObjectIdT = mongoose.Types.ObjectId;
const toId = (value: string | ObjectIdT) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

type StoredPlanning = {
  workingDays?: number[] | null;
  dayStart?: string | null;
  dayEnd?: string | null;
  showWeekend?: boolean | null;
  departments?: Array<{ key: string; label: string; color?: string | null }> | null;
} | null;
type StoredAgenda = { customCategories?: Array<Partial<CustomInternalCategory>> | null; birthdays?: string | null } | null;

export type EffectivePlanningSettings = PlanningSettings & {
  /** True when the departments are the sector's suggestions (the company never saved its own). */
  departmentsSuggested: boolean;
};

export function mergePlanningSettings(stored: StoredPlanning, config: PlanningProfileConfig, locale: "en" | "fr", publicHolidays = DEFAULT_PLANNING_SETTINGS.publicHolidays): EffectivePlanningSettings {
  const workingDays = (stored?.workingDays ?? []).filter((day): day is Weekday => (WEEKDAYS as readonly number[]).includes(day));
  const defaults = config.defaultHours ?? DEFAULT_PLANNING_SETTINGS;
  const dayStart = stored?.dayStart && Number.isFinite(minutesOf(stored.dayStart)) ? stored.dayStart : defaults.dayStart;
  const dayEnd = stored?.dayEnd && Number.isFinite(minutesOf(stored.dayEnd)) && minutesOf(stored.dayEnd) > minutesOf(dayStart) ? stored.dayEnd : defaults.dayEnd;
  const saved = Array.isArray(stored?.departments) ? stored.departments : null;
  const departments: PlanningDepartment[] = saved
    ? saved.map((row) => ({
        key: row.key,
        label: row.label,
        color: (DEPARTMENT_COLORS as readonly string[]).includes(String(row.color)) ? (row.color as DepartmentColor) : "slate",
      }))
    : suggestedDepartments(config, locale);
  return {
    workingDays: workingDays.length ? [...new Set(workingDays)].sort() : [...DEFAULT_PLANNING_SETTINGS.workingDays],
    dayStart,
    dayEnd: minutesOf(dayEnd) > minutesOf(dayStart) ? dayEnd : defaults.dayEnd,
    showWeekend: typeof stored?.showWeekend === "boolean" ? stored.showWeekend : DEFAULT_PLANNING_SETTINGS.showWeekend,
    publicHolidays,
    departments,
    departmentsSuggested: !saved,
  };
}

export function mergeAgendaSettings(stored: StoredAgenda): AgendaSettings {
  const birthdays = (BIRTHDAY_VISIBILITIES as readonly string[]).includes(String(stored?.birthdays)) ? (stored?.birthdays as BirthdayVisibility) : DEFAULT_AGENDA_SETTINGS.birthdays;
  const customCategories = (stored?.customCategories ?? [])
    .filter((row) => typeof row.key === "string" && typeof row.label === "string")
    .map((row) => ({
      key: String(row.key),
      label: String(row.label),
      color: String(row.color ?? "slate"),
      blocks: Boolean(row.blocks),
      visibility: (INTERNAL_EVENT_VISIBILITIES as readonly string[]).includes(String(row.visibility)) ? (row.visibility as InternalEventVisibility) : "company",
    }));
  return { birthdays, customCategories };
}

export type CompanyPlanningContext = {
  industryKey: string | null;
  config: PlanningProfileConfig;
  planning: EffectivePlanningSettings;
  agenda: AgendaSettings;
};

/** Everything the planner and the internal agenda need about the company, in one read. */
export async function loadCompanyPlanningContext(companyId: string | ObjectIdT, options: { locale?: "en" | "fr"; construction?: boolean } = {}): Promise<CompanyPlanningContext> {
  await ConnectDb();
  const id = toId(companyId);
  const [settings, industry, profile] = await Promise.all([
    CompanySettings.findOne({ companyId: id }).select("planning agenda").lean<{ planning?: StoredPlanning; agenda?: StoredAgenda } | null>(),
    companyIndustry(id),
    CompanyProfile.findOne({ companyId: id }).select("country").lean<{ country?: string | null } | null>(),
  ]);
  // No country on the profile: Luxembourg, where ROBY-HUB companies are by default.
  const country = profile?.country?.trim();
  // A trade created later by the Super Admin from the garage template keeps the workshop profile.
  const industryKey = industry.industryKey && SECTOR_PLANNING_PROFILE[industry.industryKey] ? industry.industryKey : industry.industryModules.includes(VEHICLES_CAPABILITY) ? "garage" : industry.industryKey;
  const config = planningProfileFor(industryKey, { construction: options.construction ?? industry.industryModules.includes("construction") });
  return {
    industryKey,
    config,
    planning: mergePlanningSettings(settings?.planning ?? null, config, options.locale ?? "fr", !country || countryCodeOf(country) === "LU"),
    agenda: mergeAgendaSettings(settings?.agenda ?? null),
  };
}

export type PlanningSettingsInput = {
  workingDays?: number[];
  dayStart?: string;
  dayEnd?: string;
  showWeekend?: boolean;
  departments?: PlanningDepartment[];
  customCategories?: CustomInternalCategory[];
  birthdays?: BirthdayVisibility;
};

export async function updatePlanningSettings(params: { companyId: ObjectIdT; userId: string; input: PlanningSettingsInput; ipAddress?: string | null }): Promise<void> {
  await ConnectDb();
  const set: Record<string, unknown> = { updatedBy: toId(params.userId) };
  const input = params.input;
  if (input.workingDays !== undefined) set["planning.workingDays"] = [...new Set(input.workingDays)].sort();
  if (input.dayStart !== undefined) set["planning.dayStart"] = input.dayStart;
  if (input.dayEnd !== undefined) set["planning.dayEnd"] = input.dayEnd;
  if (input.showWeekend !== undefined) set["planning.showWeekend"] = input.showWeekend;
  if (input.departments !== undefined) set["planning.departments"] = input.departments;
  if (input.customCategories !== undefined) set["agenda.customCategories"] = input.customCategories;
  if (input.birthdays !== undefined) set["agenda.birthdays"] = input.birthdays;
  // A null sub-document cannot take dotted paths: create the containers first.
  await CompanySettings.updateOne({ companyId: params.companyId, $or: [{ planning: null }, { planning: { $exists: false } }] }, { $set: { planning: {} } });
  await CompanySettings.updateOne({ companyId: params.companyId, $or: [{ agenda: null }, { agenda: { $exists: false } }] }, { $set: { agenda: {} } });
  await CompanySettings.updateOne({ companyId: params.companyId }, { $set: set }, { upsert: true });
  await recordAuditLog({
    entityType: "companySettings",
    entityId: String(params.companyId),
    companyId: String(params.companyId),
    action: "updated",
    performedBy: params.userId,
    fieldName: "planning",
    newValue: input as Record<string, unknown>,
    ipAddress: params.ipAddress,
  });
  await invalidatePlanningCache(params.companyId);
}
