import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import { authorizeExpenseRoute } from "@/app/api/expenses/_shared";
import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Supplier from "@/db/models/Supplier";
import { createSupplier } from "@/db/repository/supplier";
import { ensureDefaultExpenseCategories, listExpenseCategories } from "@/db/repository/expenseCategory";
import {
  createExpenseInlineSupplierSchema,
  expenseLookupQuerySchema,
} from "@/validators/expense.schema";
import { buildValidationError } from "@/utils/api/validation";
import { loadTenantScope } from "@/lib/company-scope";
import { scopedFilter } from "@/lib/tenant";
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { trialErrorResponse } from "@/lib/trial/http";

function escapeRegexForQuery(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseAmountQueryToCents(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed || !/[0-9]/.test(trimmed)) {
    return null;
  }

  const amountLike = /^[\d\s.,€$]+$/.test(trimmed);
  if (!amountLike) {
    return null;
  }

  let normalized = trimmed.replace(/[€$\s]/g, "");

  const hasComma = normalized.includes(",");
  const hasDot = normalized.includes(".");

  if (hasComma && hasDot) {
    normalized = normalized.replace(/\./g, "").replace(",", ".");
  } else if (hasComma) {
    normalized = normalized.replace(",", ".");
  }

  const amount = Number(normalized);
  if (!Number.isFinite(amount)) {
    return null;
  }

  return Math.max(0, Math.round(amount * 100));
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeExpenseRoute("view");
    if (!auth.success) {
      return auth.response;
    }

    const parsedQuery = expenseLookupQuerySchema.safeParse({
      search: request.nextUrl.searchParams.get("search") || undefined,
      limit: request.nextUrl.searchParams.get("limit") || undefined,
    });

    if (!parsedQuery.success) {
      return NextResponse.json(buildValidationError(parsedQuery.error), { status: 400 });
    }

    const search = parsedQuery.data.search || "";
    const limit = parsedQuery.data.limit || 20;

    // M01: lookups are company-scoped (companyId from the session).
    const companyId = auth.context.user.companyId || "";
    if (!mongoose.Types.ObjectId.isValid(companyId)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.companyContextMissing") }, { status: 400 });
    }
    const tenant = await loadTenantScope(companyId);

    // Garage browser re-test 19 Dec 2026 (G9): the form's first load also gets the default (and garage) categories,
    // like GET /api/expenses/categories; before, a company whose categories were never listed saw an empty list.
    const categoriesPromise = ensureDefaultExpenseCategories(auth.context.user.companyId || "").then(() => listExpenseCategories(auth.context.user.companyId || "", false));

    const suppliersPromise = Supplier.find(scopedFilter(tenant, "user", {
      ...(search
        ? {
            $or: [
              { fullName: { $regex: escapeRegex(search), $options: "i" } },
              { companyName: { $regex: escapeRegex(search), $options: "i" } },
              { email: { $regex: escapeRegex(search), $options: "i" } },
            ],
          }
        : {}),
    }))
      .select("_id fullName companyName email")
      .sort({ fullName: 1 })
      .limit(limit)
      .lean();

    const clientsPromise = Client.find(scopedFilter(tenant, "user", {
      ...(search
        ? {
            $or: [
              { fullName: { $regex: escapeRegex(search), $options: "i" } },
              { companyName: { $regex: escapeRegex(search), $options: "i" } },
              { email: { $regex: escapeRegex(search), $options: "i" } },
            ],
          }
        : {}),
    }))
      .select("_id fullName companyName email")
      .sort({ fullName: 1 })
      .limit(limit)
      .lean();

    const invoiceQuery: Record<string, unknown> = {};

    if (search) {
      const escapedSearch = escapeRegexForQuery(search);
      const invoiceNumberSearchCandidates = new Set<string>([search]);

      if (/^inv/i.test(search)) {
        invoiceNumberSearchCandidates.add(search.replace(/^inv/i, "FAC"));
      }

      if (/^fac/i.test(search)) {
        invoiceNumberSearchCandidates.add(search.replace(/^fac/i, "INV"));
      }

      const amountCents = parseAmountQueryToCents(search);

      const invoiceSearchConditions: Record<string, unknown>[] = [
        { "clientSnapshot.fullName": { $regex: escapedSearch, $options: "i" } },
        { "clientSnapshot.companyName": { $regex: escapedSearch, $options: "i" } },
      ];

      for (const candidate of invoiceNumberSearchCandidates) {
        invoiceSearchConditions.push({
          invoiceNumber: { $regex: escapeRegexForQuery(candidate), $options: "i" },
        });
      }

      if (typeof amountCents === "number") {
        const hasDecimalPart = /[,.]\d{1,2}$/.test(search.trim());
        const margin = hasDecimalPart ? 1 : 99;

        invoiceSearchConditions.push({
          totalIncludingTax: {
            $gte: Math.max(0, amountCents - margin),
            $lte: amountCents + margin,
          },
        });
      }

      invoiceQuery.$or = invoiceSearchConditions;
    }

    const invoicesPromise = Invoice.find(scopedFilter(tenant, "userId", invoiceQuery))
      .select("_id invoiceNumber date totalIncludingTax status clientSnapshot.fullName clientSnapshot.companyName")
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const [categoriesResult, suppliers, clients, invoices] = await Promise.all([
      categoriesPromise,
      suppliersPromise,
      clientsPromise,
      invoicesPromise,
    ]);

    if (!categoriesResult.success) {
      return NextResponse.json(
        { success: false, message: categoriesResult.message || createI18nKey("serverMessages.failedToLoadCategories") },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        categories: categoriesResult.categories,
        suppliers,
        clients,
        invoices,
      },
      { status: 200 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error loading expense lookups") },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeExpenseRoute("manage");
    if (!auth.success) {
      return auth.response;
    }

    const body = await request.json();
    const parsed = createExpenseInlineSupplierSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const supplier = await createSupplier(auth.context.user.id, {
      fullName: parsed.data.fullName,
      contactName: parsed.data.contactName || undefined,
      email: parsed.data.email || undefined,
      phone: parsed.data.phone || undefined,
      category: "other",
      tags: undefined,
    }, auth.context.user.companyId);

    return NextResponse.json(
      {
        success: true,
        message: createI18nKey("serverMessages.supplierCreated"),
        supplier,
      },
      { status: 201 }
    );
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error creating inline supplier") },
      { status: 500 }
    );
  }
}
