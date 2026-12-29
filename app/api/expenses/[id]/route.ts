import { NextRequest, NextResponse } from "next/server";
import argon2 from "argon2";

import {
  archiveExpense,
  deleteDraftExpense,
  getExpenseById,
  softDeleteExpense,
  updateExpense
} from "@/db/repository/expense";
import { listLinkedTickets } from "@/db/repository/ticket";
import { authorizeExpenseRoute } from "@/app/api/expenses/_shared";
import { canPermanentlyDeleteExpense } from "@/lib/expenses/access";
import { getTicketPermissionState } from "@/lib/tickets/access";
import { permanentDeleteExpenseSchema, updateExpenseSchema } from "@/validators/expense.schema";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import ConnectDb from "@/db/connectDb";
import User from "@/db/models/User";
import { canSignIn, ensureAccount } from "@/db/repository/accounts";
import { createI18nKey, messageMatchText } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

function getDeleteMode(request: NextRequest): "archive" | "delete" | "draft-delete" {
  const mode = request.nextUrl.searchParams.get("mode")?.toLowerCase();
  if (mode === "archive" || mode === "draft-delete") {
    return mode;
  }

  return "delete";
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeExpenseRoute("view");
    if (!auth.success) {
      return auth.response;
    }

    const { id } = await params;
    const result = await getExpenseById({
      companyId: auth.context.user.companyId || "",
      expenseId: id,
      access: auth.context.accessScope,
    });

    if (!result.success) {
      return NextResponse.json(result, { status: 404 });
    }

    const ticketPermission = getTicketPermissionState(auth.context.user.role);
    let linkedTickets: Array<Record<string, unknown>> = [];

    if (ticketPermission.canView && auth.context.user.companyId) {
      const linkedTicketResult = await listLinkedTickets({
        companyId: auth.context.user.companyId,
        linkedType: "expense",
        linkedId: id,
        access: {
          userId: auth.context.user.id,
          ownOrAssignedOnly: ticketPermission.ownOrAssignedOnly,
        },
        limit: 30,
      });

      if (linkedTicketResult.success) {
        linkedTickets = linkedTicketResult.items;
      }
    }

    return NextResponse.json(
      {
        success: true,
        expense: {
          ...result.expense,
          linkedTickets,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error fetching expense detail") },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeExpenseRoute("manage");
    if (!auth.success) {
      return auth.response;
    }

    const { id } = await params;
    const body = await request.json();
    const parsed = updateExpenseSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const updated = await updateExpense({
      companyId: auth.context.user.companyId || "",
      expenseId: id,
      updatedBy: auth.context.user.id,
      payload: parsed.data,
      access: auth.context.accessScope,
      ipAddress: getClientIp(request),
    });

    if (!updated.success) {
      if ("code" in updated && updated.code === "project_read_only") return NextResponse.json(updated, { status: 409 }); // client report 18 Dec 2026 I4
      if ("code" in updated && updated.code === "ocr_warnings") return NextResponse.json(updated, { status: 409 }); // client report 27 Dec 2026 BUG-08
      return NextResponse.json(updated, { status: messageMatchText(updated.message).includes("not found") ? 404 : 400 });
    }

    return NextResponse.json({ success: true, expense: updated.expense }, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error updating expense") },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const mode = getDeleteMode(request);
    const auth = await authorizeExpenseRoute("manage");
    if (!auth.success) {
      return auth.response;
    }

    const { id } = await params;

    if (mode === "delete") {
      if (!canPermanentlyDeleteExpense(auth.context.user.role)) {
        return NextResponse.json(
          { success: false, message: createI18nKey("serverMessages.onlySuperAdminCanPermanentlyDeleteExpenses") },
          { status: 403 }
        );
      }

      let body: unknown = {};
      try {
        body = await request.json();
      } catch {
        body = {};
      }

      const parsedDeleteRequest = permanentDeleteExpenseSchema.safeParse(body);
      if (!parsedDeleteRequest.success) {
        return NextResponse.json(buildValidationError(parsedDeleteRequest.error), { status: 400 });
      }

      await ConnectDb();
      const actor = await User.findOne({ _id: auth.context.user.id, companyId: auth.context.user.companyId })
        .select("email")
        .lean<{ email: string } | null>();
      // The password is the account's (one login for all the person's companies), not the membership row's.
      const account = actor ? await ensureAccount(actor.email) : null;
      if (!canSignIn(account)) {
        return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
      }

      const pepper = process.env.PASSWORD_PEPPER || "";
      let isPasswordValid = await argon2.verify(
        account.password,
        `${parsedDeleteRequest.data.password}${pepper}`
      );

      // Backward compatibility for accounts created before PASSWORD_PEPPER was configured.
      if (!isPasswordValid && pepper) {
        isPasswordValid = await argon2.verify(account.password, parsedDeleteRequest.data.password);
      }

      if (!isPasswordValid) {
        return NextResponse.json(
          { success: false, message: createI18nKey("serverMessages.passwordConfirmationFailed") },
          { status: 403 }
        );
      }

      const removed = await softDeleteExpense({
        companyId: auth.context.user.companyId || "",
        expenseId: id,
        updatedBy: auth.context.user.id,
        deleteReason: parsedDeleteRequest.data.deleteReason,
        access: auth.context.accessScope,
        ipAddress: getClientIp(request),
      });

      if (!removed.success) {
        return NextResponse.json(removed, { status: messageMatchText(removed.message).includes("not found") ? 404 : 400 });
      }

      return NextResponse.json({ success: true, expense: removed.expense }, { status: 200 });
    }

    if (mode === "draft-delete") {
      const removedDraft = await deleteDraftExpense({
        companyId: auth.context.user.companyId || "",
        expenseId: id,
        updatedBy: auth.context.user.id,
        access: auth.context.accessScope,
        ipAddress: getClientIp(request),
      });

      if (!removedDraft.success) {
        return NextResponse.json(removedDraft, {
          status: messageMatchText(removedDraft.message).includes("not found") ? 404 : 400,
        });
      }

      return NextResponse.json({ success: true, expense: removedDraft.expense }, { status: 200 });
    }

    if (mode === "archive") {
      const archived = await archiveExpense({
        companyId: auth.context.user.companyId || "",
        expenseId: id,
        updatedBy: auth.context.user.id,
        access: auth.context.accessScope,
        ipAddress: getClientIp(request),
      });

      if (!archived.success) {
        return NextResponse.json(archived, { status: 404 });
      }

      return NextResponse.json({ success: true, expense: archived.expense }, { status: 200 });
    }

    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.unsupportedDeleteMode") }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error removing expense") },
      { status: 500 }
    );
  }
}
