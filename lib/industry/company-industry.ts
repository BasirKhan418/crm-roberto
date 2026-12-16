/**
 * Server-only: a company's trade (Company.industryKey) and its template's moduleKeys (industry capabilities such as
 * "fieldService" and "vehicles", lib/industry/modules.ts). Shared by GET /api/me and the repositories that behave
 * differently for garages. Never throws: an unknown trade has no capability.
 */
import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import { FIELD_SERVICE_CAPABILITY, VEHICLES_CAPABILITY } from "@/lib/industry/modules";

export async function companyIndustry(companyId: unknown): Promise<{ industryKey: string | null; industryModules: string[] }> {
  const none = { industryKey: null, industryModules: [] };
  if (!companyId) return none;
  try {
    await ConnectDb();
    const company = await Company.findOne({ _id: companyId }).select("industryKey").lean<{ industryKey?: string | null } | null>();
    if (!company?.industryKey) return none;
    const template = await IndustryTemplate.findOne({ key: company.industryKey }).select("moduleKeys").lean<{ moduleKeys?: string[] } | null>();
    return { industryKey: company.industryKey, industryModules: template?.moduleKeys ?? [] };
  } catch {
    return none;
  }
}

/** A field-service trade (garage): repair orders without work items or progress billing. */
export async function isFieldServiceCompany(companyId: unknown): Promise<boolean> {
  return (await companyIndustry(companyId)).industryModules.includes(FIELD_SERVICE_CAPABILITY);
}

/** A trade with customer vehicles (garage). */
export async function usesVehiclesCompany(companyId: unknown): Promise<boolean> {
  return (await companyIndustry(companyId)).industryModules.includes(VEHICLES_CAPABILITY);
}
