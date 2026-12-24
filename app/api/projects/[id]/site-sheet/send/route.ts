import { NextRequest, NextResponse } from "next/server";

import { clientReportGate, reportLocale } from "@/lib/client-reports/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError, readJson } from "@/lib/projects/http";
import { sendSiteSheet } from "@/lib/site-sheets/send";
import { buildValidationError } from "@/utils/api/validation";
import { sendSiteSheetSchema } from "@/validators/site-sheet.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/projects/[id]/site-sheet/send { to, cc[], subject?, message? } (progress:create): « Envoyer au responsable ». */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await clientReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    const parsed = sendSiteSheetSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await sendSiteSheet({ companyId: gate.auth.companyObjectId, projectId: gate.project._id, ...parsed.data, actorId: gate.actor.userId, locale: reportLocale(gate.auth) });
    if (!result.ok) {
      const message = createI18nKey(result.messageKey);
      return NextResponse.json({ success: false, message, ...(result.field ? { errors: [{ field: result.field, message }] } : {}) }, { status: result.status });
    }
    return NextResponse.json({ success: true, sendId: result.sendId });
  } catch (error) {
    return internalError("POST /api/projects/[id]/site-sheet/send", error);
  }
}
