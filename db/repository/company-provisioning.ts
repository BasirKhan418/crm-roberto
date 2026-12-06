/**
 * Super Admin → Companies → "Create company": the workspace, its owner (invited by email to set a password) and how
 * it starts — on the universal free trial or directly on a plan — plus the industry template.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import Plan from "@/db/models/Plan";
import User from "@/db/models/User";
import { freeEmailForNewWorkspace, isEmailHeld } from "@/db/repository/account-recovery";
import { buildUniqueCompanySlug, createCompanyInvitation } from "@/db/repository/company";
import { ensureCompanyProfile } from "@/db/repository/cprofile";
import { applyIndustryAtWorkspaceSetup, isPublishedTemplateKey } from "@/db/repository/industry-templates";
import { createCompany } from "@/db/repository/super-admin";
import { updateSubscription } from "@/db/repository/subscriptions";
import { startCompanyTrial } from "@/db/repository/trial";
import { discardNewWorkspace } from "@/db/repository/workspace-rollback";
import { appBaseUrlFromEnv } from "@/emails/platform/platformEmails";
import { sendInvitationEmail } from "@/emails/auth/sendInvitationEmail";
import { createI18nKey } from "@/lib/i18n/messages";
import { TRIAL_PLAN_KEY } from "@/lib/trial/config";
import type { ProvisionCompanyInput } from "@/validators/registration.schema";

type Failure = { success: false; status: number; message: string; field?: string };

export type ProvisionedCompany = {
  companyId: string;
  ownerUserId: string;
  invitationUrl: string;
  invitationEmailSent: boolean;
  start: "trial" | "plan";
};

export async function provisionCompany(
  input: ProvisionCompanyInput,
  actor: { adminId: string; ipAddress?: string | null; appUrl?: string | null }
): Promise<{ success: true; data: ProvisionedCompany } | Failure> {
  await ConnectDb();
  // An account left without a live workspace (deleted company, interrupted registration…) gives its email back.
  if (await isEmailHeld(input.ownerEmail)) {
    return { success: false, status: 409, message: createI18nKey("registration.errors.emailInUseAdmin"), field: "ownerEmail" };
  }
  if (input.industryKey && !(await isPublishedTemplateKey(input.industryKey))) {
    return { success: false, status: 400, message: createI18nKey("templates.errors.unknownIndustry"), field: "industryKey" };
  }
  if (input.start.kind === "plan") {
    if (input.start.planKey === TRIAL_PLAN_KEY || !(await Plan.exists({ key: input.start.planKey, isActive: { $ne: false } }))) {
      return { success: false, status: 400, message: createI18nKey("adminCommercial.errors.planNotFound"), field: "planKey" };
    }
  }

  if (!(await freeEmailForNewWorkspace(input.ownerEmail, { adminId: actor.adminId, ip: actor.ipAddress ?? null, reason: "admin_create_company" }))) {
    return { success: false, status: 409, message: createI18nKey("registration.errors.emailInUseAdmin"), field: "ownerEmail" };
  }

  // The owner is invited first (the company needs its owner id); the invitation is re-pointed by createCompany.
  const reservedId = new mongoose.Types.ObjectId();
  const invitation = await createCompanyInvitation({ companyId: String(reservedId), invitedByUserId: String(reservedId), email: input.ownerEmail, role: "administrator", name: input.ownerName });
  if (!invitation.success || !invitation.userId || !invitation.token) {
    return { success: false, status: 409, message: invitation.message ?? createI18nKey("serverMessages.internalError") };
  }
  const created = await createCompany({ name: input.companyName, slug: await buildUniqueCompanySlug(input.companyName), ownerUserId: invitation.userId, performedBy: actor.adminId, ipAddress: actor.ipAddress ?? null });
  if (!created.success) {
    await User.deleteOne({ _id: new mongoose.Types.ObjectId(invitation.userId), invitationStatus: "pending" });
    return { success: false, status: created.status, message: created.message };
  }
  const companyId = String(created.data._id);
  // From here on a failure removes what was created: the email stays free for the next attempt.
  try {
    await Company.updateOne({ _id: created.data._id }, { $set: { signupSource: "admin" } });
    await User.updateOne({ _id: new mongoose.Types.ObjectId(invitation.userId) }, { $set: { locale: input.locale, invitedBy: null } });
    if (input.start.kind === "trial") {
      await startCompanyTrial({ companyId, industryKey: input.industryKey, actorAdminId: actor.adminId });
    } else {
      await updateSubscription(companyId, { planKey: input.start.planKey, status: "active", billingCycle: input.start.billingCycle }, { adminId: actor.adminId, ipAddress: actor.ipAddress ?? undefined });
    }
    if (input.industryKey) {
      await applyIndustryAtWorkspaceSetup({ companyId, userId: invitation.userId, industryKey: input.industryKey, ipAddress: actor.ipAddress ?? null });
    }
  } catch (error) {
    await discardNewWorkspace({ companyId, ownerUserId: invitation.userId, cause: error });
    return { success: false, status: 500, message: createI18nKey("serverMessages.internalError") };
  }
  // An invited owner goes straight to the dashboard (no onboarding form): the company profile exists from the start.
  await ensureCompanyProfile({ companyId: created.data._id, ownerUserId: new mongoose.Types.ObjectId(invitation.userId), beforeInvitationAccepted: true });

  const base = (actor.appUrl || appBaseUrlFromEnv()).replace(/\/$/, "");
  const invitationUrl = `${base}/signup?invitationToken=${encodeURIComponent(invitation.token)}`;
  let invitationEmailSent = false;
  if (input.sendInvitation) {
    const sent = await sendInvitationEmail({
      email: input.ownerEmail,
      invitationUrl,
      invitedByName: "ROBY HUB",
      inviteeName: input.ownerName,
      role: "administrator",
      expiresAt: invitation.invitationExpiresAt ?? null,
      companyName: input.companyName,
      locale: input.locale,
    });
    invitationEmailSent = Boolean((sent as { success?: boolean } | undefined)?.success);
  }
  return { success: true, data: { companyId, ownerUserId: invitation.userId, invitationUrl, invitationEmailSent, start: input.start.kind } };
}
