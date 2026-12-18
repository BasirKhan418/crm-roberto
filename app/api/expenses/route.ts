import { NextRequest, NextResponse } from "next/server";

import { createManualExpense, listExpenses } from "@/db/repository/expense";
import { authorizeExpenseRoute } from "@/app/api/expenses/_shared";
import {
  createManualExpenseSchema,
  expenseListFilterSchema,
} from "@/validators/expense.schema";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import Project from "@/db/models/Project";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeExpenseRoute("view");
    if (!auth.success) {
      return auth.response;
    }

    const filterPayload = {
      status: request.nextUrl.searchParams.get("status") || undefined,
      paymentStatus: request.nextUrl.searchParams.get("paymentStatus") || undefined,
      paymentStatusGroup: request.nextUrl.searchParams.get("paymentStatusGroup") || undefined,
      categoryId: request.nextUrl.searchParams.get("categoryId") || undefined,
      supplierId: request.nextUrl.searchParams.get("supplierId") || undefined,
      projectId: request.nextUrl.searchParams.get("projectId") || undefined,
      periodStart: request.nextUrl.searchParams.get("periodStart") || undefined,
      periodEnd: request.nextUrl.searchParams.get("periodEnd") || undefined,
      dueStart: request.nextUrl.searchParams.get("dueStart") || undefined,
      dueEnd: request.nextUrl.searchParams.get("dueEnd") || undefined,
      dueBefore: request.nextUrl.searchParams.get("dueBefore") || undefined,
      search: request.nextUrl.searchParams.get("search") || undefined,
      sortBy: request.nextUrl.searchParams.get("sortBy") || undefined,
      sortOrder: request.nextUrl.searchParams.get("sortOrder") || undefined,
      page: request.nextUrl.searchParams.get("page") || undefined,
      limit: request.nextUrl.searchParams.get("limit") || undefined,
    };

    const parsedFilters = expenseListFilterSchema.safeParse(filterPayload);
    if (!parsedFilters.success) {
      return NextResponse.json(buildValidationError(parsedFilters.error), { status: 400 });
    }

    const options = {
      page: parsedFilters.data.page || 1,
      limit: parsedFilters.data.limit || 10,
      search: parsedFilters.data.search || "",
      sortBy: parsedFilters.data.sortBy || "expenseDate",
      sortOrder: parsedFilters.data.sortOrder || "desc",
    } as const;

    const includeTotalsRaw = request.nextUrl.searchParams.get("includeTotals");
    const includeTotals = includeTotalsRaw === "1" || includeTotalsRaw === "true";

    const result = await listExpenses({
      companyId: auth.context.user.companyId || "",
      options,
      filters: {
        status: parsedFilters.data.status,
        paymentStatus: parsedFilters.data.paymentStatus,
        paymentStatusGroup: parsedFilters.data.paymentStatusGroup,
        categoryId: parsedFilters.data.categoryId,
        supplierId: parsedFilters.data.supplierId,
        projectId: parsedFilters.data.projectId,
        periodStart: parsedFilters.data.periodStart,
        periodEnd: parsedFilters.data.periodEnd,
        dueStart: parsedFilters.data.dueStart,
        dueEnd: parsedFilters.data.dueEnd,
        dueBefore: parsedFilters.data.dueBefore,
      },
      access: auth.context.accessScope,
      includeTotals,
    });

    return NextResponse.json({
      success: true,
      items: result.items,
      pagination: result.pagination,
      totals: result.totals,
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching expenses") },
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
    const parsed = createManualExpenseSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    // Garage report 18 Dec 2026 (RG20): an expense put on a project / repair order without a client takes its client.
    const payload = { ...parsed.data };
    const companyIdText = auth.context.user.companyId || "";
    if (payload.projectId && !payload.clientId && /^[a-f0-9]{24}$/i.test(String(payload.projectId)) && /^[a-f0-9]{24}$/i.test(companyIdText) && (await usesVehiclesCompany(companyIdText))) {
      const project = await Project.findOne({ _id: String(payload.projectId), companyId: companyIdText, deletedAt: null }).select("clientId").lean<{ clientId?: unknown } | null>();
      if (project?.clientId) payload.clientId = String(project.clientId);
    }

    const created = await createManualExpense({
      companyId: companyIdText,
      createdBy: auth.context.user.id,
      payload,
      ipAddress: getClientIp(request),
    });

    if (!created.success) {
      // Client report 18 Dec 2026 I4: a cancelled / closed project takes no new cost (409, code project_read_only).
      return NextResponse.json(created, { status: "code" in created && created.code === "project_read_only" ? 409 : 400 });
    }

    return NextResponse.json(
      {
        success: true,
        message: createI18nKey("serverMessages.expenseCreatedSuccessfully"),
        expense: created.expense,
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error creating expense") },
      { status: 500 }
    );
  }
}
