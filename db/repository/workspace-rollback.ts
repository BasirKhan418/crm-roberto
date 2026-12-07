/**
 * Undoes a workspace whose creation failed half-way (Super Admin "Create company", public registration), so a failed
 * attempt never leaves an account that holds the email. Only for a workspace created in the same request: it has no
 * data of its own yet. Never throws.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import CompanyProfile from "@/db/models/CompanyProfile";
import CompanySettings from "@/db/models/CompanySettings";
import CompanySubscription from "@/db/models/CompanySubscription";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import User from "@/db/models/User";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { deleteAccountWithoutCompany } from "@/db/repository/accounts";

export async function discardNewWorkspace(params: { companyId: string; ownerUserId: string; cause: unknown }): Promise<void> {
  console.error("[workspace] creation failed, rolling back", { companyId: params.companyId, error: params.cause instanceof Error ? params.cause.message : params.cause });
  try {
    const companyId = new mongoose.Types.ObjectId(params.companyId);
    const ownerUserId = new mongoose.Types.ObjectId(params.ownerUserId);
    const scoped = [CustomFieldDefinition, WorkflowDefinition, CompanySettings, CompanySubscription, CompanyProfile] as unknown as Array<mongoose.Model<unknown>>;
    for (const model of scoped) await model.deleteMany({ companyId });
    const owner = await User.findOneAndDelete({ _id: ownerUserId, companyId }).select("email").lean<{ email: string } | null>();
    if (owner) await deleteAccountWithoutCompany(owner.email);
    await Company.deleteOne({ _id: companyId, ownerUserId });
  } catch (error) {
    console.error("[workspace] rollback failed", error instanceof Error ? error.message : error);
  }
}
