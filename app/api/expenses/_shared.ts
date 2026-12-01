import { NextResponse } from "next/server";

import {
  getExpensePermissionState,
  type ExpensePermission,
} from "@/lib/expenses/access";
import { authorizeCompanyRoute } from "@/lib/company-route-access";

export type ExpenseRouteContext = {
  user: {
    id: string;
    role?: string;
    companyId?: string | null;
  };
  permissionState: ReturnType<typeof getExpensePermissionState>;
  accessScope: {
    ownOnly: boolean;
    userId: string;
  };
};

export async function authorizeExpenseRoute(permission: ExpensePermission): Promise<
  | { success: true; context: ExpenseRouteContext }
  | { success: false; response: NextResponse }
> {
  // M01/B7: shared authorizer (401 → 400 → 404 → 403 suspended → 403 feature → 403 role matrix).
  const auth = await authorizeCompanyRoute({
    moduleKey: "expenses",
    action: permission === "view" ? "view" : permission === "delete" ? "delete" : "manage",
    feature: "expenses",
  });
  if (!auth.success) {
    return { success: false, response: auth.response };
  }
  const me = { user: auth.user };
  const matrixCheck = { permissions: auth.permissions };

  const defaultPermissionState = getExpensePermissionState(me.user.role);
  const permissionState = {
    ...defaultPermissionState,
    canView: matrixCheck.permissions.canView,
    canManage: matrixCheck.permissions.canManage,
    canDelete: matrixCheck.permissions.canDelete,
  };

  return {
    success: true,
    context: {
      user: {
        id: me.user.id,
        role: me.user.role,
        companyId: me.user.companyId,
      },
      permissionState,
      accessScope: {
        ownOnly: permissionState.ownOnly,
        userId: me.user.id,
      },
    },
  };
}
