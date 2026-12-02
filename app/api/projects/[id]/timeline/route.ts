import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectGate, timelineViewerOf } from "@/lib/media/http";
import { internalError } from "@/lib/projects/http";
import { decodeTimelineCursor, getProjectTimeline } from "@/lib/projects/timeline";
import { buildValidationError } from "@/utils/api/validation";
import { timelineQuerySchema } from "@/validators/project-media.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/timeline?cursor&limit (projectMedia:view, project access): project history (media, messages
 * of visible threads, stock receipts / consumption, project audit entries), newest first, cursor-paginated
 * (default 30, max 100) → { success, items, nextCursor }. Money is stripped per M06-D5.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = timelineQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const cursor = parsed.data.cursor ? decodeTimelineCursor(parsed.data.cursor) : null;
    if (parsed.data.cursor && !cursor) {
      const message = createI18nKey("projectMedia.validation.invalidCursor");
      return NextResponse.json(
        { success: false, message, errors: [{ field: "cursor", message, code: "custom" }], fieldErrors: { cursor: [message] }, missingFields: [] },
        { status: 400 }
      );
    }
    const result = await getProjectTimeline({
      companyId: auth.companyObjectId,
      projectId: gate.access.project._id,
      viewer: await timelineViewerOf(auth),
      cursor,
      limit: parsed.data.limit,
    });
    return NextResponse.json({ success: true, items: result.items, nextCursor: result.nextCursor });
  } catch (error) {
    return internalError("GET /api/projects/[id]/timeline", error);
  }
}
