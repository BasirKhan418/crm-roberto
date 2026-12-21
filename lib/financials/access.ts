/**
 * M03/B1: whether the caller may see project money (projectFinancials:view, role matrix + overrides).
 * Server-side only; responses are stripped with stripFinancials() when this is false.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import User from "@/db/models/User";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import type { CompanyFeatureFlags } from "@/lib/company-features";

export async function canViewProjectFinancials(auth: {
  companyId: string;
  user: { role?: string | null; id?: string | null };
  company: { featureFlags: CompanyFeatureFlags };
}): Promise<boolean> {
  if (!auth.company.featureFlags.businessCenter) return false;
  const permissions = await getEffectiveModulePermissions({
    companyId: auth.companyId,
    role: auth.user.role,
    moduleKey: "projectFinancials",
    featureFlags: auth.company.featureFlags,
  });
  if (!permissions.canView) return false;
  return auth.user.id ? userMaySeePrices(auth.user.id) : true;
}

/**
 * Client spec 21 Dec 2026 §3.4: the per-user « voir les prix » switch (User.canSeePrices). Only `false` hides prices;
 * null / missing keeps what the role allows. An invalid id (tests, system calls) changes nothing.
 */
export async function userMaySeePrices(userId: string): Promise<boolean> {
  if (!mongoose.isValidObjectId(userId)) return true;
  await ConnectDb();
  const user = await User.findById(userId).select("canSeePrices").lean<{ canSeePrices?: boolean | null } | null>();
  return user?.canSeePrices !== false;
}
