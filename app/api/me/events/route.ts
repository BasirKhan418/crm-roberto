import { NextRequest } from "next/server";

import ConnectDb from "@/db/connectDb";
import RoleMatrix from "@/db/models/RoleMatrix";
import User from "@/db/models/User";
import { onAccountStatusChanged } from "@/lib/account-status-events";
import { createI18nKey as i18nKey, messageMatchText } from "@/lib/i18n/messages";
import { featureFlagsIgnoringSuspension, getCompanyEntitlementContext } from "@/lib/modules/entitlements";
import { normalizeRole } from "@/lib/permissions";
import { denyIfCompanyInactive } from "@/lib/company-route-access";
import checkMe from "@/utils/middlewares/checkMe";

type StreamUserProjection = {
  account_status?: "active" | "suspended";
  accessRevokedAt?: Date | null;
  role?: string;
  companyId?: string | null;
};

type PermissionSnapshot = {
  accountStatus: "active" | "suspended" | null;
  role: string;
  companyId: string | null;
  advancedRoles: boolean;
  latestRoleMatrixUpdateAt: string | null;
};

async function getPermissionSnapshot(userId: string): Promise<PermissionSnapshot | null> {
  const user = await User.findById(userId)
    .select("account_status accessRevokedAt role companyId")
    .lean<StreamUserProjection | null>();

  if (!user) {
    return null;
  }

  const role = normalizeRole(user.role);
  const companyId = user.companyId ? String(user.companyId) : null;
  let advancedRoles = false;
  let latestRoleMatrixUpdateAt: string | null = null;

  if (companyId) {
    // M09-D12: advancedRoles from the entitlements, re-read on every poll (fresh: the stream outlives a request memo;
    // the subscription inputs stay cached and are invalidated by version).
    const context = await getCompanyEntitlementContext(companyId, { fresh: true });
    advancedRoles = context ? featureFlagsIgnoringSuspension(context).advancedRoles === true : false;

    if (advancedRoles && role !== "super_admin") {
      const latestRoleMatrixRow = await RoleMatrix.findOne({ companyId, role })
        .sort({ updatedAt: -1 })
        .select("updatedAt")
        .lean<{ updatedAt?: Date | null } | null>();

      latestRoleMatrixUpdateAt = latestRoleMatrixRow?.updatedAt?.toISOString() ?? null;
    }
  }

  return {
    accountStatus: user.accessRevokedAt && user.accessRevokedAt <= new Date() ? "suspended" : user.account_status ?? null,
    role,
    companyId,
    advancedRoles,
    latestRoleMatrixUpdateAt,
  };
};

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const me = await checkMe(true);
  if (!me.success || !me.user) {
    const forbiddenStateMessages = new Set([
      i18nKey("auth.accountSuspended"),
      i18nKey("auth.accountRevoked"),
      i18nKey("auth.accountTemporarilyLocked"),
      i18nKey("auth.externalAccountantPortalOnly"),
    ]);
    const lowerMessage = typeof me.message === "string" ? messageMatchText(me.message) : "";
    const isForbiddenState =
      (typeof me.message === "string" && forbiddenStateMessages.has(me.message)) ||
      lowerMessage.includes("suspended") ||
      lowerMessage.includes("revoked") ||
      lowerMessage.includes("locked") ||
      lowerMessage.includes("portal");

    return new Response(me.message || "Unauthorized", { status: isForbiddenState ? 403 : 401 });
  }

  // M01/B7: a suspended (or deleted) company gets 403, like a suspended account above.
  const inactive = await denyIfCompanyInactive(me.user.companyId ? String(me.user.companyId) : null);
  if (inactive) return inactive;

  const userId = me.user.id;
  const initialSnapshot: PermissionSnapshot = {
    accountStatus: "active",
    role: normalizeRole(me.user.role),
    companyId: me.user.companyId ? String(me.user.companyId) : null,
    advancedRoles: me.user.featureFlags?.advancedRoles === true,
    latestRoleMatrixUpdateAt: null,
  };

  await ConnectDb();

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let heartbeatTimer: NodeJS.Timeout | null = null;
      let statusTimer: NodeJS.Timeout | null = null;
      let unsubscribe: (() => void) | null = null;
      let lastSnapshot = initialSnapshot;

      const sendEvent = (eventName: string, payload: Record<string, unknown>) => {
        if (closed) return;
        const body = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
        controller.enqueue(encoder.encode(body));
      };

      const close = () => {
        if (closed) return;
        closed = true;

        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (statusTimer) clearInterval(statusTimer);
        if (unsubscribe) unsubscribe();

        controller.close();
      };

      const checkUserStatus = async () => {
        try {
          const snapshot = await getPermissionSnapshot(userId);

          if (!snapshot || snapshot.accountStatus === "suspended" || snapshot.role === "external_accountant") {
            sendEvent("suspended", {
              reason: snapshot?.role === "external_accountant" ? "access_restricted" : "account_suspended",
              at: Date.now(),
            });
            close();
            return;
          }

          if (
            snapshot.role !== lastSnapshot.role ||
            snapshot.companyId !== lastSnapshot.companyId ||
            snapshot.advancedRoles !== lastSnapshot.advancedRoles ||
            snapshot.latestRoleMatrixUpdateAt !== lastSnapshot.latestRoleMatrixUpdateAt
          ) {
            lastSnapshot = snapshot;
            sendEvent("refresh", {
              reason: "permissions_changed",
              at: Date.now(),
            });
          }
        } catch {
          sendEvent("error", { message: "status_check_failed", at: Date.now() });
        }
      };

      unsubscribe = onAccountStatusChanged((event) => {
        if (event.userId !== userId) return;

        if (event.account_status === "suspended") {
          sendEvent("suspended", {
            reason: "account_suspended",
            at: event.at,
          });
          close();
        }
      });

      heartbeatTimer = setInterval(() => {
        sendEvent("ping", { at: Date.now() });
      }, 20000);

      statusTimer = setInterval(() => {
        void checkUserStatus();
      }, 5000);

      void getPermissionSnapshot(userId).then((snapshot) => {
        if (snapshot) {
          lastSnapshot = snapshot;
        }
        sendEvent("connected", { at: Date.now() });
        void checkUserStatus();
      });

      request.signal.addEventListener("abort", close);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
