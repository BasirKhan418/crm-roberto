/** Garage sector integration tests: a company on the garage trade (template applied: workflow, terms, capabilities). */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import { applyTemplateToCompany } from "@/db/repository/industry-templates";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let templatesSeeded = false;

/** Seeds the industry templates once per database (call again after clearDb with `reseed`). */
export async function ensureTemplates(reseed = false) {
  if (templatesSeeded && !reseed) return;
  await seedIndustryTemplates();
  templatesSeeded = true;
}

export async function seedGarageTenant(name: string): Promise<Tenant> {
  await ensureTemplates(true);
  const tenant = await seedTenant(name);
  await Company.updateOne({ _id: tenant.companyId }, { $set: { industryKey: "garage", "featureFlags.businessCenter": true, "featureFlags.construction": true } });
  const applied = await applyTemplateToCompany({ companyId: tenant.companyId, key: "garage", publishedOnly: false, actorId: tenant.admin.id });
  if (!applied.success) throw new Error(`garage template: ${JSON.stringify(applied)}`);
  return tenant;
}

export const objectId = (value: string) => new mongoose.Types.ObjectId(value);
