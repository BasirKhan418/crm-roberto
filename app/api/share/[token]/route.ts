import { NextRequest, NextResponse } from "next/server";

import { recordShareAccess, resolvePublicShare } from "@/db/repository/share-link";
import { loadTenantScope } from "@/lib/company-scope";
import { SHARE_NO_STORE_HEADERS, shareNotFound, shareRateLimited } from "@/lib/share/public";
import { getClientIp } from "@/utils/api/request";
import { createI18nKey } from "@/lib/i18n/messages";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * GET /api/share/[token] (public-token): metadata of a shared file { fileName, size, mimeType, companyName, expiresAt,
 * downloadsRemaining }. Unknown, revoked, expired or exhausted link, suspended company, Business Center off or a
 * deleted resource → 404. Every access is audited.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token: raw } = await params;
    const token = decodeURIComponent(raw ?? "");
    const limited = await shareRateLimited(request, token);
    if (limited) return limited;
    const share = await resolvePublicShare({ token, scopeLoader: loadTenantScope });
    if (!share) return shareNotFound();
    await recordShareAccess({ link: share.link, event: "metadata", ipAddress: getClientIp(request), userAgent: request.headers.get("user-agent") });
    const remaining = typeof share.link.maxDownloads === "number" ? Math.max(0, share.link.maxDownloads - share.link.downloadCount) : null;
    return NextResponse.json(
      {
        success: true,
        item: {
          fileName: share.resource.fileName,
          size: share.resource.size,
          mimeType: share.resource.mimeType,
          companyName: share.companyName,
          expiresAt: new Date(share.link.expiresAt).toISOString(),
          downloadsRemaining: remaining,
        },
      },
      { headers: SHARE_NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error("[GET /api/share/[token]]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
