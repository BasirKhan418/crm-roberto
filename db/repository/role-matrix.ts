import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import RoleMatrix from "@/db/models/RoleMatrix";
import { normalizeModulePermissionSet, type AppRole } from "@/lib/permissions";
import { createI18nKey } from "@/lib/i18n/messages";

export const ROLE_MATRIX_MODULES = [
  "users",
  "expenses",
  "tickets",
  "invoices",
  "clients",
  "suppliers",
  "catalogue",
  "quotes",
  "notes",
  "financialDashboard",
  "settings",
  "auditTrail",
  "customFields",
  "workflows",
  // M03 Business Center (00-GROUND-RULES §4.1)
  "projects",
  "tasks",
  "calendar",
  "documents",
  "projectFinancials",
  // M04 tenders (00-GROUND-RULES §4.1)
  "tenders",
  // M05 planning, absences, checklists (00-GROUND-RULES §4.1)
  "planning",
  "absences",
  "checklists",
  // M06 materials, purchase orders, project media, project chat (00-GROUND-RULES §4.1)
  "materials",
  "purchaseOrders",
  "projectMedia",
  "projectChat",
  // M07 progress, amendments, completion (00-GROUND-RULES §4.1)
  "progress",
  "amendments",
  "completion",
  // M08 construction dashboard (00-GROUND-RULES §4.1)
  "constructionDashboard",
  // Human resources (29 Dec 2026): employee files, and their confidential part
  "hr",
  "hrConfidential",
  "hrTime",
  "hrTimeAll",
] as const;
export type RoleMatrixModuleKey = (typeof ROLE_MATRIX_MODULES)[number];

export type RoleMatrixPermissions = {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canExport: boolean;
  canManage: boolean;
};

export type RoleMatrixRow = {
  moduleKey: RoleMatrixModuleKey;
  permissions: RoleMatrixPermissions;
};

function normalizeRoleMatrixRow(row: RoleMatrixRow): RoleMatrixRow {
  return {
    ...row,
    permissions: normalizeModulePermissionSet(row.permissions),
  };
}

function objectIdOrNull(value?: string | null) {
  if (!value || !mongoose.Types.ObjectId.isValid(value)) return null;
  return new mongoose.Types.ObjectId(value);
}

export async function listCompanyRoleMatrix(companyId: string, role: AppRole) {
  await ConnectDb();
  const companyObjectId = objectIdOrNull(companyId);
  if (!companyObjectId) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCompany") };
  }

  const rows = await RoleMatrix.find({ companyId: companyObjectId, role })
    .select("moduleKey permissions updatedAt updatedBy")
    .sort({ moduleKey: 1 })
    .lean<Array<{
      moduleKey: RoleMatrixModuleKey;
      permissions: RoleMatrixPermissions;
      updatedAt?: Date;
      updatedBy?: mongoose.Types.ObjectId;
    }>>();

  return {
    success: true as const,
    rows: rows.map((row) => normalizeRoleMatrixRow({ moduleKey: row.moduleKey, permissions: row.permissions })),
  };
}

export async function saveCompanyRoleMatrix(params: {
  companyId: string;
  role: AppRole;
  rows: RoleMatrixRow[];
  updatedBy: string;
}) {
  await ConnectDb();
  const companyObjectId = objectIdOrNull(params.companyId);
  const updatedByObjectId = objectIdOrNull(params.updatedBy);
  if (!companyObjectId || !updatedByObjectId) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCompanyOrUser") };
  }

  await Promise.all(
    params.rows.map((row) =>
      RoleMatrix.findOneAndUpdate(
        { companyId: companyObjectId, role: params.role, moduleKey: row.moduleKey },
        {
          $set: {
            permissions: normalizeRoleMatrixRow(row).permissions,
            updatedBy: updatedByObjectId,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      )
    )
  );

  return listCompanyRoleMatrix(params.companyId, params.role);
}

export async function getRoleMatrixOverride(params: {
  companyId: string;
  role: AppRole;
  moduleKey: RoleMatrixModuleKey;
}) {
  await ConnectDb();
  const companyObjectId = objectIdOrNull(params.companyId);
  if (!companyObjectId) {
    return null;
  }

  const row = await RoleMatrix.findOne({
    companyId: companyObjectId,
    role: params.role,
    moduleKey: params.moduleKey,
  })
    .select("permissions")
    .lean<{ permissions: RoleMatrixPermissions } | null>();

  return row ? normalizeModulePermissionSet(row.permissions) : null;
}