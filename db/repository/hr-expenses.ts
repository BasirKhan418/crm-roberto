/**
 * Human resources (29 Dec 2026): expense claims. A claim IS an expense of the Expenses module (draft, with its receipt
 * and the employee to reimburse): it is checked, approved and paid there like any other, and the employee follows it
 * here. Server-only.
 */
import path from "path";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Expense from "@/db/models/Expense";
import ExpenseAttachment from "@/db/models/ExpenseAttachment";
import ExpenseCategory from "@/db/models/ExpenseCategory";
import { inspectUploadedObject } from "@/db/repository/document";
import { createExpenseAttachment, createManualExpense } from "@/db/repository/expense";
import { ensureDefaultExpenseCategories, listExpenseCategories } from "@/db/repository/expenseCategory";
import { auditEmployee, hrFail, toId, type HrActor, type HrResult, type OwnEmployee } from "@/db/repository/hr-employee";
import { findVisibleProject } from "@/db/repository/project";
import type { ClaimStatus, ClaimView } from "@/lib/hr/types";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";
import { buildPrivateStoragePlaceholderUrl } from "@/lib/storage/private-file-urls";
import type { ExpenseClaimInput } from "@/validators/hr.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type CategoryRow = { _id: ObjectIdT; name: string; nameEn?: string | null; nameFr?: string | null };
const bothNames = (row: CategoryRow) => ({ en: row.nameEn || row.name, fr: row.nameFr || row.name });
type ExpenseRow = { _id: ObjectIdT; status: string; paymentStatus: string; expenseDate?: Date | null; amountInclVatCents: number; amountPaidCents?: number; notes?: string | null; categoryId?: ObjectIdT | null };

/** draft = submitted, validated = approved, paid = reimbursed; archived without a full payment = closed. */
const statusOf = (row: ExpenseRow): ClaimStatus => (row.paymentStatus === "paid" ? "reimbursed" : row.status === "draft" ? "submitted" : row.status === "active" ? "approved" : "closed");

export async function listClaims(companyId: ObjectIdT, employeeId: string): Promise<ClaimView[]> {
  const rows = await Expense.find({ companyId, employeeId: toId(employeeId), deletedAt: null }).select("_id status paymentStatus expenseDate amountInclVatCents amountPaidCents notes categoryId").sort({ expenseDate: -1, _id: -1 }).limit(200).lean<ExpenseRow[]>();
  const categories = rows.length ? await ExpenseCategory.find({ companyId, _id: { $in: rows.filter((row) => row.categoryId).map((row) => row.categoryId) } }).select("_id name nameEn nameFr").lean<CategoryRow[]>() : [];
  const names = new Map(categories.map((row) => [String(row._id), bothNames(row)]));
  return rows.map((row) => ({
    _id: String(row._id),
    date: row.expenseDate ? dateToDay(row.expenseDate) : null,
    amountCents: row.amountInclVatCents,
    paidCents: row.amountPaidCents ?? 0,
    description: row.notes ?? "",
    category: row.categoryId ? (names.get(String(row.categoryId)) ?? null) : null,
    status: statusOf(row),
  }));
}

export async function claimCategories(companyId: ObjectIdT): Promise<Array<{ _id: string; en: string; fr: string }>> {
  // Creates the default categories of a company that never opened Expenses, like the Expenses page does.
  await ensureDefaultExpenseCategories(String(companyId));
  const { categories } = await listExpenseCategories(String(companyId), false);
  return (categories as CategoryRow[]).map((row) => ({ _id: String(row._id), ...bothNames(row) }));
}

export async function prepareReceiptUpload(companyId: ObjectIdT, file: { fileName: string; mimeType: string; size: number }): Promise<HrResult<{ uploadUrl: string; storageKey: string; expiresIn: number }>> {
  const check = validateUpload({ area: "expenses", contentType: file.mimeType, sizeBytes: file.size });
  if (!check.ok) return { success: false, status: 400, message: check.message, field: "receipt" };
  const storageKey = buildCompanyStorageKey({ companyId, area: "expenses", fileName: file.fileName });
  return { success: true, data: { uploadUrl: await getStorageDriver().presignPut({ key: storageKey, contentType: file.mimeType, expiresIn: DEFAULT_PRESIGN_EXPIRES_SECONDS }), storageKey, expiresIn: DEFAULT_PRESIGN_EXPIRES_SECONDS } };
}

export async function submitClaim(actor: HrActor & { role: string }, employee: OwnEmployee, input: ExpenseClaimInput): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  if (input.projectId && !(await findVisibleProject({ companyId: actor.companyId, access: { userId: actor.userId, role: actor.role, canManage: false }, id: input.projectId }))) return hrFail(400, "projectUnknown", "projectId");
  // The receipt first: no expense is created for a file that is missing, not allowed or already used.
  if (await ExpenseAttachment.exists({ companyId: actor.companyId, storageKey: input.receipt.storageKey })) return hrFail(409, "fileInUse", "receipt");
  const receipt = await inspectUploadedObject({ companyId: actor.companyId, storageKey: input.receipt.storageKey, fileName: input.receipt.fileName, mimeType: input.receipt.mimeType, area: "expenses" });
  if (!receipt.ok) return { ...receipt.failure, field: "receipt" };

  const exclCents = Math.round(input.amount / (1 + input.vatRate / 100));
  const created = await createManualExpense({
    companyId: String(actor.companyId),
    createdBy: actor.userId,
    // The name first: the person who checks the expense sees at once who is to be reimbursed.
    payload: { status: "draft", amountExclVatCents: exclCents, vatRate: input.vatRate, amountPaidCents: undefined, expenseDate: dayToDate(input.date), categoryId: input.categoryId, expenseType: "manual_expense_note", notes: `${employee.name} — ${input.description}`, projectId: input.projectId ?? null },
    ipAddress: actor.ipAddress,
  });
  if (!created.success) return { success: false, status: "code" in created ? 409 : 400, message: created.message };
  const expenseId = String(created.expense._id);
  // The total is the one of the receipt, to the cent, whatever the rounding of the amount without VAT.
  await Expense.updateOne({ _id: toId(expenseId), companyId: actor.companyId }, { $set: { employeeId: toId(employee._id), amountInclVatCents: input.amount, vatAmountCents: input.amount - exclCents } });
  const { version } = receipt;
  const attached = await createExpenseAttachment({
    companyId: String(actor.companyId),
    expenseId,
    uploadedBy: actor.userId,
    payload: { originalName: version.fileName, displayName: version.fileName, mimeType: version.mimeType as never, extension: path.extname(version.fileName).slice(1).toLowerCase() || "pdf", sizeBytes: version.size, storageKey: version.storageKey, url: buildPrivateStoragePlaceholderUrl(version.storageKey), checksum: version.sha256 },
    ipAddress: actor.ipAddress,
  });
  if (!attached.success) {
    await Expense.deleteOne({ _id: toId(expenseId), companyId: actor.companyId, status: "draft" });
    return { success: false, status: 400, message: attached.message, field: "receipt" };
  }
  await auditEmployee(actor, employee._id, "created", { record: "expense", recordId: expenseId });
  const link = `/expenses/${expenseId}`;
  await notifyUsers({
    companyId: actor.companyId,
    userIds: await managerIdsFor(actor.companyId, "expenses"),
    excludeUserId: actor.userId,
    type: "hr_expense_submitted",
    entityType: "employee",
    entityId: employee._id,
    entityName: employee.name,
    metadata: { link },
    link,
    title: (locale) => translate(locale, "hr.notification.expenseTitle", { name: employee.name }),
    message: (locale) => translate(locale, "hr.notification.expenseMessage", { amount: new Intl.NumberFormat(locale === "en" ? "en-GB" : "fr-FR", { style: "currency", currency: "EUR" }).format(input.amount / 100) }),
    push: true,
  });
  return { success: true, data: { _id: expenseId } };
}
