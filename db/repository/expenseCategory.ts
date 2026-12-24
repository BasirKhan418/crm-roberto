import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Expense from "@/db/models/Expense";
import ExpenseCategory from "@/db/models/ExpenseCategory";
import {
  DEFAULT_EXPENSE_CATEGORY_DEFINITIONS,
  GARAGE_EXPENSE_CATEGORY_DEFINITIONS,
  resolveExpenseCategoryCanonicalKey,
  toExpenseCategorySlug,
} from "@/lib/expenses/category-i18n";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { isMaterialExpenseCategory } from "@/lib/profitability/expense-bucket";

type CreateExpenseCategoryInput = {
  name?: string;
  nameEn?: string;
  nameFr?: string;
  slug?: string;
  isEnabled?: boolean;
  sortOrder?: number;
};

type UpdateExpenseCategoryInput = {
  name?: string;
  nameEn?: string;
  nameFr?: string;
  isEnabled?: boolean;
  sortOrder?: number;
};

function isValidObjectId(value: string) {
  return mongoose.Types.ObjectId.isValid(value);
}

function normalizeNonEmptyString(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim();
}

function buildNormalizedCategoryNames(input: {
  name?: unknown;
  nameEn?: unknown;
  nameFr?: unknown;
}) {
  const name = normalizeNonEmptyString(input.name);
  const explicitNameEn = normalizeNonEmptyString(input.nameEn);
  const nameFr = normalizeNonEmptyString(input.nameFr);
  const nameEn = explicitNameEn || (name && !nameFr ? name : "");
  const displayName = nameEn || nameFr || name;

  return {
    name: displayName,
    nameEn: nameEn || "",
    nameFr: nameFr || "",
  };
}

type ExistingCategoryShape = {
  _id: mongoose.Types.ObjectId;
  slug?: string;
  canonicalKey?: string;
  name?: string;
  nameEn?: string;
  nameFr?: string;
  isEnabled?: boolean;
  isDefault?: boolean;
  sortOrder?: number;
};

function resolveCategoryCanonicalFromRecord(category: ExistingCategoryShape) {
  return (
    normalizeNonEmptyString(category.canonicalKey) ||
    resolveExpenseCategoryCanonicalKey({
      slug: category.slug,
      name: category.name,
      nameEn: category.nameEn,
      nameFr: category.nameFr,
    })
  );
}

async function findCategoryConflictByCanonicalKey(params: {
  companyId: string;
  canonicalKey: string;
  excludeCategoryId?: string;
}) {
  if (!params.canonicalKey) return null;

  const categories = await ExpenseCategory.find({
    companyId: params.companyId,
    ...(params.excludeCategoryId ? { _id: { $ne: params.excludeCategoryId } } : {}),
  })
    .select("_id canonicalKey slug name nameEn nameFr isEnabled isDefault sortOrder")
    .lean<ExistingCategoryShape[]>();

  return (
    categories.find(
      (category) => resolveCategoryCanonicalFromRecord(category) === params.canonicalKey
    ) || null
  );
}

export async function ensureDefaultExpenseCategories(companyId: string) {
  await ConnectDb();

  if (!isValidObjectId(companyId)) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCompany") };
  }

  // Garage report 18 Dec 2026 (G9): a garage's trade categories come first in its list.
  const garage = await usesVehiclesCompany(companyId);
  const definitions = garage
    ? [
        ...GARAGE_EXPENSE_CATEGORY_DEFINITIONS.map((definition, index) => ({ definition, sortOrder: index - GARAGE_EXPENSE_CATEGORY_DEFINITIONS.length })),
        ...DEFAULT_EXPENSE_CATEGORY_DEFINITIONS.map((definition, index) => ({ definition, sortOrder: index })),
      ]
    : DEFAULT_EXPENSE_CATEGORY_DEFINITIONS.map((definition, index) => ({ definition, sortOrder: index }));

  for (const { definition: categoryDefinition, sortOrder: index } of definitions) {
    const canonicalKey = categoryDefinition.key;
    const slug = toExpenseCategorySlug(canonicalKey) || toExpenseCategorySlug(categoryDefinition.nameEn);

    await ExpenseCategory.updateOne(
      {
        companyId,
        $or: [{ canonicalKey }, { slug }],
      },
      {
        $setOnInsert: {
          companyId,
          name: categoryDefinition.nameEn,
          slug,
          isDefault: true,
          isEnabled: true,
          sortOrder: index,
        },
        $set: {
          canonicalKey,
          nameEn: categoryDefinition.nameEn,
          nameFr: categoryDefinition.nameFr,
        },
      },
      { upsert: true }
    );
  }

  const categories = await ExpenseCategory.find({ companyId })
    .sort({ sortOrder: 1, name: 1 })
    .lean();

  return { success: true as const, categories };
}

/**
 * Client report 24 Dec 2026 P3-27: the category proposed for the invoice of a purchase order — the company's own
 * « Matériaux » category (a garage: its parts), created the first time when the company has none. A company that
 * switched it off gets no proposal.
 */
export async function materialExpenseCategoryId(companyId: string): Promise<string | null> {
  await ConnectDb();
  if (!isValidObjectId(companyId)) return null;
  const all = await ExpenseCategory.find({ companyId })
    .sort({ sortOrder: 1, name: 1 })
    .select("_id canonicalKey slug name nameEn nameFr isEnabled")
    .lean<Array<{ _id: unknown; canonicalKey?: string; slug?: string; name?: string; nameEn?: string; nameFr?: string; isEnabled?: boolean }>>();
  const material = all.filter((category) => isMaterialExpenseCategory(category));
  if (material.length > 0) {
    const enabled = material.find((category) => category.isEnabled !== false);
    return enabled ? String(enabled._id) : null;
  }
  const created = await ExpenseCategory.findOneAndUpdate(
    { companyId, slug: "materials" },
    { $setOnInsert: { companyId, slug: "materials", canonicalKey: "materials", name: "Materials", nameEn: "Materials", nameFr: "Matériaux", isDefault: false, isEnabled: true, sortOrder: all.length } },
    { upsert: true, returnDocument: "after" },
  ).lean<{ _id: unknown } | null>();
  return created ? String(created._id) : null;
}

export async function listExpenseCategories(companyId: string, includeDisabled = true) {
  await ConnectDb();

  if (!isValidObjectId(companyId)) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCompany"), categories: [] };
  }

  const query: Record<string, unknown> = { companyId };
  if (!includeDisabled) {
    query.isEnabled = true;
  }

  const categories = await ExpenseCategory.find(query).sort({ sortOrder: 1, name: 1 }).lean();
  return { success: true as const, categories };
}

export async function createExpenseCategory(companyId: string, input: CreateExpenseCategoryInput) {
  await ConnectDb();

  if (!isValidObjectId(companyId)) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCompany") };
  }

  const names = buildNormalizedCategoryNames(input);
  if (!names.name) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCategoryName") };
  }

  const canonicalKey = resolveExpenseCategoryCanonicalKey({
    key: input.slug,
    slug: input.slug,
    name: names.name,
    nameEn: names.nameEn,
    nameFr: names.nameFr,
  });

  if (!canonicalKey) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCategoryName") };
  }

  const conflict = await findCategoryConflictByCanonicalKey({
    companyId,
    canonicalKey,
  });

  if (conflict) {
    if (conflict.isEnabled === false) {
      return {
        success: false as const,
        code: "CATEGORY_EXISTS_DISABLED",
        message:
          createI18nKey("serverMessages.categoryAlreadyExistsButIsCurrentlyDisabled"),
        conflictCategory: conflict,
      };
    }

    return { success: false as const, message: createI18nKey("serverMessages.categoryAlreadyExists") };
  }

  const slug = toExpenseCategorySlug(input.slug || names.nameEn || names.nameFr || names.name) || canonicalKey;

  const created = await ExpenseCategory.create({
    companyId,
    name: names.name,
    nameEn: names.nameEn || undefined,
    nameFr: names.nameFr || undefined,
    slug,
    canonicalKey,
    isDefault: false,
    isEnabled: input.isEnabled ?? true,
    sortOrder: input.sortOrder ?? 999,
  });

  return { success: true as const, category: created.toObject() };
}

export async function updateExpenseCategory(
  companyId: string,
  categoryId: string,
  input: UpdateExpenseCategoryInput
) {
  await ConnectDb();

  if (!isValidObjectId(companyId) || !isValidObjectId(categoryId)) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCategoryContext") };
  }

  const current = await ExpenseCategory.findOne({ _id: categoryId, companyId })
    .select("_id name nameEn nameFr slug canonicalKey")
    .lean<ExistingCategoryShape | null>();

  if (!current) {
    return { success: false as const, message: createI18nKey("serverMessages.categoryNotFound") };
  }

  const updatePayload: Record<string, unknown> = {};

  const nameInput = normalizeNonEmptyString(input.name);
  const nameEnInput = normalizeNonEmptyString(input.nameEn);
  const nameFrInput = normalizeNonEmptyString(input.nameFr);

  const hasNamePatch = Boolean(nameInput || nameEnInput || nameFrInput);

  if (hasNamePatch) {
    const nextNameEn = nameEnInput || (nameInput ? nameInput : normalizeNonEmptyString(current.nameEn) || normalizeNonEmptyString(current.name));
    const nextNameFr = nameFrInput || normalizeNonEmptyString(current.nameFr);
    const nextName = nextNameEn || nextNameFr;

    const nextCanonicalKey = resolveExpenseCategoryCanonicalKey({
      key: normalizeNonEmptyString(current.canonicalKey),
      slug: normalizeNonEmptyString(current.slug),
      name: nextName,
      nameEn: nextNameEn,
      nameFr: nextNameFr,
    });

    const nextSlug = toExpenseCategorySlug(nextNameEn || nextNameFr || nextName) || nextCanonicalKey;

    if (!nextSlug || !nextCanonicalKey || !nextName) {
      return { success: false as const, message: createI18nKey("serverMessages.invalidCategoryName") };
    }

    const conflict = await findCategoryConflictByCanonicalKey({
      companyId,
      canonicalKey: nextCanonicalKey,
      excludeCategoryId: categoryId,
    });

    if (conflict) {
      return { success: false as const, message: createI18nKey("serverMessages.categoryAlreadyExists") };
    }

    updatePayload.name = nextName;
    updatePayload.nameEn = nextNameEn || undefined;
    updatePayload.nameFr = nextNameFr || undefined;
    updatePayload.slug = nextSlug;
    updatePayload.canonicalKey = nextCanonicalKey;
  }

  if (typeof input.isEnabled === "boolean") {
    updatePayload.isEnabled = input.isEnabled;
  }

  if (typeof input.sortOrder === "number") {
    updatePayload.sortOrder = Math.round(input.sortOrder);
  }

  if (Object.keys(updatePayload).length === 0) {
    return { success: false as const, message: createI18nKey("serverMessages.nothingToUpdate") };
  }

  const updated = await ExpenseCategory.findOneAndUpdate(
    { _id: categoryId, companyId },
    updatePayload,
    { returnDocument: "after", runValidators: true }
  ).lean();

  if (!updated) {
    return { success: false as const, message: createI18nKey("serverMessages.categoryNotFound") };
  }

  return { success: true as const, category: updated };
}

export async function deleteExpenseCategory(companyId: string, categoryId: string) {
  await ConnectDb();

  if (!isValidObjectId(companyId) || !isValidObjectId(categoryId)) {
    return { success: false as const, message: createI18nKey("serverMessages.invalidCategoryContext") };
  }

  const category = await ExpenseCategory.findOne({ _id: categoryId, companyId })
    .select("_id isDefault")
    .lean<{ _id: mongoose.Types.ObjectId; isDefault?: boolean } | null>();

  if (!category) {
    return { success: false as const, message: createI18nKey("serverMessages.categoryNotFound") };
  }

  if (category.isDefault) {
    return { success: false as const, message: createI18nKey("serverMessages.defaultCategoriesCannotBeDeleted") };
  }

  const usageCount = await Expense.countDocuments({ companyId, categoryId });
  if (usageCount > 0) {
    return {
      success: false as const,
      message: createI18nKey("serverMessages.categoryIsAlreadyUsedByExpensesAnd"),
    };
  }

  await ExpenseCategory.deleteOne({ _id: categoryId, companyId });
  return { success: true as const };
}
