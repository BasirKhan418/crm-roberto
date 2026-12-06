/**
 * CRM → Settings → Subscription: until online subscription exists (M11, Stripe), "Subscribe" sends a request to the
 * Super Admins (AuditLog "subscription_requested" + email), who set the licence in Super Admin → Companies; the
 * workspace and all its data are kept as they are (the trial converts when a paid plan becomes active).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import Plan from "@/db/models/Plan";
import { recordAuditLog } from "@/db/repository/audit";
import { superAdminRecipients } from "@/db/repository/registration";
import { appBaseUrlFromEnv, sendPlatformEmail } from "@/emails/platform/platformEmails";
import { createI18nKey } from "@/lib/i18n/messages";
import { TRIAL_PLAN_KEY } from "@/lib/trial/config";
import type { SubscriptionRequestInput } from "@/validators/registration.schema";

const REQUEST_COOLDOWN_MS = 10 * 60_000;

export type PublicPlanView = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  monthlyCents: number | null;
  yearlyCents: number | null;
  currency: string;
  includedModuleKeys: string[];
  maxUsers: number | null;
  storageGb: number | null;
  highlight: boolean;
};

export async function listPublicPlans(): Promise<PublicPlanView[]> {
  await ConnectDb();
  const rows = await Plan.find({ visibility: "public", isActive: true, key: { $ne: TRIAL_PLAN_KEY } })
    .sort({ sortOrder: 1, key: 1 })
    .select("key name description prices includedModuleKeys limits highlight")
    .lean<Array<{ key: string; name?: { en?: string; fr?: string }; description?: { en?: string; fr?: string }; prices?: { monthlyCents?: number | null; yearlyCents?: number | null; currency?: string }; includedModuleKeys?: string[]; limits?: { maxUsers?: number | null; storageGb?: number | null }; highlight?: boolean }>>();
  return rows.map((row) => ({
    key: row.key,
    name: { en: row.name?.en ?? row.key, fr: row.name?.fr ?? row.name?.en ?? row.key },
    description: { en: row.description?.en ?? "", fr: row.description?.fr ?? row.description?.en ?? "" },
    monthlyCents: row.prices?.monthlyCents ?? null,
    yearlyCents: row.prices?.yearlyCents ?? null,
    currency: row.prices?.currency ?? "EUR",
    includedModuleKeys: row.includedModuleKeys ?? [],
    maxUsers: row.limits?.maxUsers ?? null,
    storageGb: row.limits?.storageGb ?? null,
    highlight: row.highlight === true,
  }));
}

export async function currentPlanKey(companyId: mongoose.Types.ObjectId): Promise<{ planKey: string | null; status: string | null }> {
  const row = await CompanySubscription.findOne({ companyId }).select("planKey status").lean<{ planKey?: string | null; status?: string | null } | null>();
  return { planKey: row?.planKey ?? null, status: row?.status ?? null };
}

export async function lastSubscriptionRequest(companyId: mongoose.Types.ObjectId): Promise<{ planKey: string | null; requestedAt: string } | null> {
  const row = await AuditLog.findOne({ companyId, action: "subscription_requested" })
    .sort({ performedAt: -1 })
    .select("newValue performedAt")
    .lean<{ newValue?: { planKey?: string }; performedAt?: Date } | null>();
  return row?.performedAt ? { planKey: row.newValue?.planKey ?? null, requestedAt: new Date(row.performedAt).toISOString() } : null;
}

export async function requestSubscription(params: {
  companyId: mongoose.Types.ObjectId;
  user: { id: string; name?: string | null; email?: string | null };
  input: SubscriptionRequestInput;
  ipAddress?: string | null;
  now?: Date;
}): Promise<{ success: true; item: { planKey: string; requestedAt: string } } | { success: false; status: number; message: string; field?: string }> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const plans = await listPublicPlans();
  const plan = plans.find((entry) => entry.key === params.input.planKey);
  if (!plan) return { success: false, status: 404, message: createI18nKey("subscriptionPage.errors.planUnavailable"), field: "planKey" };
  const last = await lastSubscriptionRequest(params.companyId);
  if (last && now.getTime() - new Date(last.requestedAt).getTime() < REQUEST_COOLDOWN_MS) {
    return { success: false, status: 429, message: createI18nKey("subscriptionPage.errors.alreadyRequested") };
  }
  const company = await Company.findOne({ _id: params.companyId }).select("name trial").lean<{ name?: string; trial?: { status?: string; endsAt?: Date } | null } | null>();
  await recordAuditLog({
    entityType: "subscription",
    entityId: String(params.companyId),
    companyId: String(params.companyId),
    action: "subscription_requested",
    performedBy: params.user.id,
    fieldName: "subscription.request",
    newValue: {
      planKey: plan.key,
      billingCycle: params.input.billingCycle,
      moduleKeys: params.input.moduleKeys,
      message: params.input.message,
      phone: params.input.phone,
      requestedByName: params.user.name ?? null,
      requestedByEmail: params.user.email ?? null,
    },
    ipAddress: params.ipAddress ?? null,
    source: "api",
  });
  try {
    const recipients = await superAdminRecipients();
    if (recipients.length > 0) {
      const price = params.input.billingCycle === "yearly" ? plan.yearlyCents : plan.monthlyCents;
      await sendPlatformEmail({
        to: recipients,
        locale: "fr",
        kind: "admin_subscription_request",
        params: { company: company?.name ?? "" },
        details: [
          { label: "Company / Entreprise", value: company?.name ?? "" },
          { label: "Plan / Formule", value: `${plan.name.fr} (${plan.key})` },
          { label: "Billing / Facturation", value: params.input.billingCycle === "yearly" ? "Yearly / Annuelle" : "Monthly / Mensuelle" },
          ...(price !== null ? [{ label: "Price / Prix", value: `${(price / 100).toFixed(2)} ${plan.currency}` }] : []),
          ...(params.input.moduleKeys.length ? [{ label: "Modules", value: params.input.moduleKeys.join(", ") }] : []),
          { label: "Contact", value: `${params.user.name ?? ""} <${params.user.email ?? ""}>${params.input.phone ? ` · ${params.input.phone}` : ""}` },
          ...(company?.trial?.status ? [{ label: "Trial / Essai", value: company.trial.status }] : []),
          ...(params.input.message ? [{ label: "Message", value: params.input.message }] : []),
        ],
        cta: { url: `${appBaseUrlFromEnv()}/admin/companies/${String(params.companyId)}` },
      });
    }
  } catch (error) {
    console.error("[subscription-request] Super Admin email failed", error instanceof Error ? error.message : error);
  }
  return { success: true, item: { planKey: plan.key, requestedAt: now.toISOString() } };
}
