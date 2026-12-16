import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import ConnectionLog from "@/db/models/ConnectionLog";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { adminFeatureFlagsOf, adminFeatureFlagsOfMany, applyLegacyFlagOverrides } from "@/db/repository/legacy-flag-overrides";
import type { CompanyFeatureFlagsDTO } from "@/validators/super-admin.schema";
import { buildPagination } from "@/utils/api/query";
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey } from "@/lib/i18n/messages";

type MaybeObjectId = string | mongoose.Types.ObjectId | null | undefined;

function isValidObjectId(value: MaybeObjectId): boolean {
  return typeof value === "string" && mongoose.Types.ObjectId.isValid(value);
}

function toObjectId(value: string) {
  return new mongoose.Types.ObjectId(value);
}

function normalizeFeatureFlags(flags?: Partial<CompanyFeatureFlagsDTO> | null) {
  return {
    expenses: flags?.expenses ?? true,
    tickets: flags?.tickets ?? true,
    financialDashboard: flags?.financialDashboard ?? true,
    accountantPortal: flags?.accountantPortal ?? true,
    exports: flags?.exports ?? true,
    advancedRoles: flags?.advancedRoles ?? false,
    customFields: flags?.customFields ?? true,
    workflows: flags?.workflows ?? true,
    businessCenter: flags?.businessCenter ?? true,
    construction: flags?.construction ?? false,
    aiTenderImport: flags?.aiTenderImport ?? flags?.construction ?? false,
    // M06: paid project-chat options (off unless switched on).
    voiceMessages: flags?.voiceMessages ?? false,
    videoMessages: flags?.videoMessages ?? false,
    aiTranscription: flags?.aiTranscription ?? false,
    aiGarageAssist: flags?.aiGarageAssist ?? false,
  };
}

const USAGE_KEYS = ["expenses", "tickets", "financialDashboard", "accountantPortal", "exports", "advancedRoles"] as const;
type ModuleUsageRow = { _id: null } & Record<(typeof USAGE_KEYS)[number], number>;

/**
 * M09-D12: module adoption counts from the configured (entitlement) flags of every non-deleted company instead of
 * the raw Company.featureFlags (a subscription override / plan counts; legacy companies count their legacy flags).
 * Same shape as the former aggregate ([] when there is no company).
 */
async function moduleUsageCounts(): Promise<ModuleUsageRow[]> {
  const companies = await Company.find({ deletedAt: null })
    .select("_id status deletedAt featureFlags")
    .lean<Array<{ _id: mongoose.Types.ObjectId; status?: string; deletedAt?: Date | null; featureFlags?: unknown }>>();
  if (companies.length === 0) return [];
  const flags = await adminFeatureFlagsOfMany(companies);
  const row: ModuleUsageRow = { _id: null, expenses: 0, tickets: 0, financialDashboard: 0, accountantPortal: 0, exports: 0, advancedRoles: 0 };
  for (const companyFlags of flags.values()) {
    for (const key of USAGE_KEYS) if (companyFlags[key]) row[key] += 1;
  }
  return [row];
}

export async function getPlatformStats() {
  await ConnectDb();

  const [companyCount, activeCompanies, activeUsers, activeAccountants, recentAuditEvents, moduleUsage] = await Promise.all([
    Company.countDocuments({ deletedAt: null }),
    Company.countDocuments({ status: "active", deletedAt: null }),
    User.countDocuments({ account_status: "active" }),
    User.countDocuments({ role: "external_accountant", account_status: "active" }),
    AuditLog.find({}).sort({ performedAt: -1 }).limit(8).populate("performedBy", "name email").lean(),
    moduleUsageCounts(),
  ]);

  return {
    success: true as const,
    data: {
      companyCount,
      activeCompanies,
      activeUsers,
      activeAccountants,
      recentAuditEvents,
      moduleUsage: moduleUsage[0] || {
        expenses: 0,
        tickets: 0,
        financialDashboard: 0,
        accountantPortal: 0,
        exports: 0,
        advancedRoles: 0,
      },
    },
  };
}

export async function listCompanies(params: {
  search?: string;
  status?: "all" | "active" | "suspended";
  page?: number;
  limit?: number;
}) {
  await ConnectDb();

  const page = params.page || 1;
  const limit = params.limit || 12;
  const query: Record<string, unknown> = { deletedAt: null };

  if (params.status && params.status !== "all") {
    query.status = params.status;
  }

  if (params.search?.trim()) {
    query.$or = [
      { name: { $regex: escapeRegex(params.search.trim()), $options: "i" } },
      { slug: { $regex: escapeRegex(params.search.trim()), $options: "i" } },
    ];
  }

  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    Company.find(query)
      .populate("ownerUserId", "name email account_status")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Company.countDocuments(query),
  ]);

  const companyIds = items.map((item) => item._id);
  const userCounts = await User.aggregate<{ _id: mongoose.Types.ObjectId; totalUsers: number; activeUsers: number; accountantUsers: number }>([
    { $match: { companyId: { $in: companyIds } } },
    {
      $group: {
        _id: "$companyId",
        totalUsers: { $sum: 1 },
        activeUsers: { $sum: { $cond: [{ $eq: ["$account_status", "active"] }, 1, 0] } },
        accountantUsers: { $sum: { $cond: [{ $eq: ["$role", "external_accountant"] }, 1, 0] } },
      },
    },
  ]);

  const countsByCompanyId = new Map(userCounts.map((entry) => [String(entry._id), entry]));
  // M09-D1: the configured (resolved) flags under the same keys; legacy companies keep their legacy flags.
  const resolvedFlags = await adminFeatureFlagsOfMany(items as Array<{ _id: mongoose.Types.ObjectId; status?: string; deletedAt?: Date | null; featureFlags?: unknown }>);

  return {
    success: true as const,
    data: {
      items: items.map((item) => {
        const counts = countsByCompanyId.get(String(item._id));
        return {
          ...item,
          userSummary: {
            totalUsers: counts?.totalUsers || 0,
            activeUsers: counts?.activeUsers || 0,
            accountantUsers: counts?.accountantUsers || 0,
          },
          featureFlags:
            resolvedFlags.get(String(item._id)) ?? normalizeFeatureFlags((item as { featureFlags?: Partial<CompanyFeatureFlagsDTO> }).featureFlags),
        };
      }),
      pagination: buildPagination(page, limit, total),
    },
  };
}

export async function getCompanyDetail(params: {
  companyId: string;
  auditPage?: number;
  auditLimit?: number;
  connectionPage?: number;
  connectionLimit?: number;
}) {
  await ConnectDb();
  if (!isValidObjectId(params.companyId)) {
    return { success: false as const, status: 400, message: createI18nKey("serverMessages.invalidCompanyId") };
  }

  const company = await Company.findOne({ _id: params.companyId, deletedAt: null })
    .populate("ownerUserId", "name email account_status role")
    .lean();

  if (!company) {
    return { success: false as const, status: 404, message: createI18nKey("serverMessages.companyNotFound") };
  }

  const auditPage = params.auditPage || 1;
  const auditLimit = params.auditLimit || 8;
  const connectionPage = params.connectionPage || 1;
  const connectionLimit = params.connectionLimit || 8;

  const auditSkip = (auditPage - 1) * auditLimit;
  const connectionSkip = (connectionPage - 1) * connectionLimit;

  const [users, auditLogs, auditTotal, connectionLogs, connectionTotal] = await Promise.all([
    User.find({ companyId: params.companyId }).select("name email role account_status createdAt lastLoginAt accessRevokedAt").sort({ createdAt: -1 }).lean(),
    AuditLog.find({ companyId: params.companyId }).sort({ performedAt: -1 }).skip(auditSkip).limit(auditLimit).populate("performedBy", "name email").lean(),
    AuditLog.countDocuments({ companyId: params.companyId }),
    ConnectionLog.find({ companyId: params.companyId }).sort({ createdAt: -1 }).skip(connectionSkip).limit(connectionLimit).populate("userId", "name email role").lean(),
    ConnectionLog.countDocuments({ companyId: params.companyId }),
  ]);

  // M09-D1: the configured (resolved) flags under the same keys; legacy companies keep their legacy flags.
  const resolvedFlags = await adminFeatureFlagsOf(params.companyId);

  return {
    success: true as const,
    data: {
      company: {
        ...company,
        featureFlags: resolvedFlags ?? normalizeFeatureFlags((company as { featureFlags?: Partial<CompanyFeatureFlagsDTO> }).featureFlags),
      },
      users,
      auditLogs,
      auditPagination: buildPagination(auditPage, auditLimit, auditTotal),
      connectionLogs,
      connectionPagination: buildPagination(connectionPage, connectionLimit, connectionTotal),
    },
  };
}

export async function createCompany(params: {
  name: string;
  slug: string;
  ownerUserId: string;
  featureFlags?: Partial<CompanyFeatureFlagsDTO>;
  performedBy: string;
  ipAddress?: string | null;
}) {
  await ConnectDb();

  if (!isValidObjectId(params.ownerUserId)) {
    return { success: false as const, status: 400, message: createI18nKey("serverMessages.invalidOwnerUserId") };
  }

  const existingCompany = await Company.findOne({ slug: params.slug.toLowerCase().trim(), deletedAt: null }).lean();
  if (existingCompany) {
    return { success: false as const, status: 400, message: createI18nKey("serverMessages.companySlugAlreadyExists") };
  }

  const owner = await User.findById(params.ownerUserId)
    .select("_id companyId name email locale")
    .lean<{ _id: mongoose.Types.ObjectId; companyId?: mongoose.Types.ObjectId | null; name: string; email: string; locale?: string } | null>();
  if (!owner) {
    return { success: false as const, status: 404, message: createI18nKey("serverMessages.ownerUserNotFound") };
  }

  // The owner already belongs to a company: they get a second membership, and stay where they are. (A row waiting in a
  // reserved company id — provisionCompany — becomes the owner itself.)
  const belongsElsewhere = Boolean(owner.companyId && (await Company.exists({ _id: owner.companyId })));
  const companyId = new mongoose.Types.ObjectId();
  const ownerUserId = belongsElsewhere ? new mongoose.Types.ObjectId() : owner._id;

  const company = await Company.create({
    _id: companyId,
    name: params.name.trim(),
    slug: params.slug.toLowerCase().trim(),
    ownerUserId,
    featureFlags: normalizeFeatureFlags(params.featureFlags),
  });

  if (belongsElsewhere) {
    await User.create({
      _id: ownerUserId,
      name: owner.name,
      email: owner.email,
      locale: owner.locale ?? "fr",
      isEmailVerified: true,
      role: "administrator",
      companyId,
      invitationStatus: "accepted",
      isOnboardingComplete: true,
    });
  } else {
    await User.updateOne({ _id: owner._id }, { $set: { companyId, role: "administrator" } });
  }

  await recordAuditLog({
    entityType: "user",
    entityId: String(company._id),
    companyId: String(company._id),
    action: "created",
    performedBy: params.performedBy,
    fieldName: "company",
    newValue: { name: company.name, slug: company.slug },
    ipAddress: params.ipAddress,
    source: "api",
  });

  return { success: true as const, data: company.toObject() };
}

export async function updateCompanyStatus(params: {
  companyId: string;
  status: "active" | "suspended";
  performedBy: string;
  ipAddress?: string | null;
}) {
  await ConnectDb();
  if (!isValidObjectId(params.companyId)) {
    return { success: false as const, status: 400, message: createI18nKey("serverMessages.invalidCompanyId") };
  }

  const update = {
    status: params.status,
    suspendedAt: params.status === "suspended" ? new Date() : null,
  };

  const company = await Company.findOneAndUpdate({ _id: params.companyId, deletedAt: null }, { $set: update }, { new: true }).lean();
  if (!company) {
    return { success: false as const, status: 404, message: createI18nKey("serverMessages.companyNotFound") };
  }

  // Only the members the company suspension switches off come back with it; one the company had suspended stays so.
  const companyId = toObjectId(params.companyId);
  if (params.status === "suspended") {
    await User.updateMany({ companyId, role: { $ne: "super_admin" }, account_status: { $ne: "suspended" } }, { $set: { account_status: "suspended", suspendedWithCompany: true } });
  } else {
    await User.updateMany({ companyId, suspendedWithCompany: true }, { $set: { account_status: "active", suspendedWithCompany: false } });
  }

  await recordAuditLog({
    entityType: "user",
    entityId: params.companyId,
    companyId: params.companyId,
    action: "status_changed",
    performedBy: params.performedBy,
    fieldName: "company.status",
    newValue: params.status,
    ipAddress: params.ipAddress,
    source: "api",
  });

  return { success: true as const, data: company };
}

export async function updateCompanyFeatureFlags(params: {
  companyId: string;
  featureFlags: CompanyFeatureFlagsDTO;
  performedBy: string;
  ipAddress?: string | null;
}) {
  await ConnectDb();
  if (!isValidObjectId(params.companyId)) {
    return { success: false as const, status: 400, message: createI18nKey("serverMessages.invalidCompanyId") };
  }

  const company = await Company.findOneAndUpdate(
    { _id: params.companyId, deletedAt: null },
    { $set: { featureFlags: normalizeFeatureFlags(params.featureFlags) } },
    { new: true }
  ).lean();

  if (!company) {
    return { success: false as const, status: 404, message: createI18nKey("serverMessages.companyNotFound") };
  }

  await recordAuditLog({
    entityType: "user",
    entityId: params.companyId,
    companyId: params.companyId,
    action: "updated",
    performedBy: params.performedBy,
    fieldName: "company.featureFlags",
    newValue: params.featureFlags,
    ipAddress: params.ipAddress,
    source: "api",
  });

  // M09-D1: a company with a subscription gets the submitted keys as overrides (Company.featureFlags is written as
  // before: the rollback path); the response carries the configured flags under the same keys.
  await applyLegacyFlagOverrides({ companyId: params.companyId, flags: params.featureFlags, performedBy: params.performedBy });
  const resolvedFlags = await adminFeatureFlagsOf(params.companyId);

  return { success: true as const, data: resolvedFlags ? { ...company, featureFlags: resolvedFlags } : company };
}

export async function listPlatformAuditLogs(params: { companyId?: string; entityType?: string; period?: string; page?: number; limit?: number }) {
  await ConnectDb();

  const page = params.page || 1;
  const limit = params.limit || 20;
  const query: Record<string, unknown> = {};
  if (params.companyId && isValidObjectId(params.companyId)) {
    query.companyId = toObjectId(params.companyId);
  }
  if (params.entityType && params.entityType !== "all") {
    query.entityType = params.entityType;
  }
  if (params.period && params.period !== "all") {
    const since = new Date();
    if (params.period === "24h") {
      since.setHours(since.getHours() - 24);
    } else if (params.period === "7d") {
      since.setDate(since.getDate() - 7);
    } else if (params.period === "30d") {
      since.setDate(since.getDate() - 30);
    }
    query.performedAt = { $gte: since };
  }

  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    AuditLog.find(query).sort({ performedAt: -1 }).skip(skip).limit(limit).populate("performedBy", "name email").lean(),
    AuditLog.countDocuments(query),
  ]);

  return { success: true as const, data: { items, pagination: buildPagination(page, limit, total) } };
}

export async function listConnectionLogs(params: { companyId?: string; search?: string; period?: string; eventType?: string; page?: number; limit?: number }) {
  await ConnectDb();

  const page = params.page || 1;
  const limit = params.limit || 20;
  const query: Record<string, unknown> = {};

  if (params.companyId && isValidObjectId(params.companyId)) {
    query.companyId = toObjectId(params.companyId);
  }
  if (params.eventType && params.eventType !== "all") {
    query.eventType = params.eventType;
  }
  if (params.search?.trim()) {
    query.$or = [
      { ipAddress: { $regex: escapeRegex(params.search.trim()), $options: "i" } },
      { deviceLabel: { $regex: escapeRegex(params.search.trim()), $options: "i" } },
      { userAgent: { $regex: escapeRegex(params.search.trim()), $options: "i" } },
    ];
  }
  if (params.period && params.period !== "all") {
    const since = new Date();
    if (params.period === "24h") {
      since.setHours(since.getHours() - 24);
    } else if (params.period === "7d") {
      since.setDate(since.getDate() - 7);
    } else if (params.period === "30d") {
      since.setDate(since.getDate() - 30);
    }
    query.createdAt = { $gte: since };
  }

  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    ConnectionLog.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).populate("userId", "name email role").populate("companyId", "name slug").lean(),
    ConnectionLog.countDocuments(query),
  ]);

  return { success: true as const, data: { items, pagination: buildPagination(page, limit, total) } };
}