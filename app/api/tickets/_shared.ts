import { NextResponse } from "next/server";

import {
  getTicketPermissionState,
  type TicketPermission,
} from "@/lib/tickets/access";
import { authorizeCompanyRoute } from "@/lib/company-route-access";

export type TicketRouteContext = {
  user: {
    id: string;
    role?: string;
    companyId?: string | null;
  };
  permissionState: ReturnType<typeof getTicketPermissionState>;
  accessScope: {
    ownOrAssignedOnly: boolean;
    userId: string;
  };
};

export async function authorizeTicketRoute(permission: TicketPermission): Promise<
  | { success: true; context: TicketRouteContext }
  | { success: false; response: NextResponse }
> {
  // M01/B7: shared authorizer (401 → 400 → 404 → 403 suspended → 403 feature → 403 role matrix).
  const auth = await authorizeCompanyRoute({
    moduleKey: "tickets",
    action: permission === "view" ? "view" : "manage",
    feature: "tickets",
  });
  if (!auth.success) {
    return { success: false, response: auth.response };
  }
  const me = { user: auth.user };
  const matrixCheck = { permissions: auth.permissions };

  const defaultPermissionState = getTicketPermissionState(me.user.role);
  const permissionState = {
    ...defaultPermissionState,
    canView: matrixCheck.permissions.canView,
    canManage: matrixCheck.permissions.canManage,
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
        ownOrAssignedOnly: permissionState.ownOrAssignedOnly,
        userId: me.user.id,
      },
    },
  };
}
