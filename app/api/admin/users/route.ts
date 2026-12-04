import { NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { getAllUsers, updateAccountStatus } from "@/db/repository/admin";
import { checkActivationUserLimit, userLimitResponse } from "@/db/repository/user-limit";
import { emitAccountStatusChanged } from "@/lib/account-status-events";
import { updateAccountStatusSchema } from "@/validators/admin.schema";
import { buildValidationError } from "@/utils/api/validation";

export async function GET() {
  try {
    const session = await getAdminSession();
    if (!session.success) {
      return session.response;
    }

    const result = await getAllUsers();
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { message: "Error fetching users: " + error, success: false },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await getAdminSession();
    if (!session.success) {
      return session.response;
    }

    const body = await request.json();
    const validation = updateAccountStatusSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(buildValidationError(validation.error), { status: 400 });
    }

    const { userId, account_status } = validation.data;

    // M09/B2: reactivating a suspended user takes a seat of the company's plan → 409 beyond the limit.
    const seat = await checkActivationUserLimit({ userId, accountStatus: account_status });
    if (!seat.allowed) return userLimitResponse(seat);

    const result = await updateAccountStatus(userId, account_status);

    if (result.success) {
      emitAccountStatusChanged({
        userId,
        account_status,
        at: Date.now(),
      });
    }

    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  } catch (error) {
    return NextResponse.json(
      { message: "Error updating account status: " + error, success: false },
      { status: 500 }
    );
  }
}
