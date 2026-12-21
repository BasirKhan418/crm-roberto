import { NextRequest, NextResponse } from "next/server";

import { clientReportGate, reportLocale } from "@/lib/client-reports/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { renderSiteSheetPdf } from "@/lib/site-sheets/data";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/site-sheet/pdf (progress:view): the site sheet without prices (inline). */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await clientReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    const rendered = await renderSiteSheetPdf({ companyId: gate.auth.companyObjectId, projectId: gate.project._id, locale: reportLocale(gate.auth) });
    if (!rendered) return NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
    return new NextResponse(new Uint8Array(rendered.pdf), {
      status: 200,
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${rendered.fileName}"`, "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return internalError("GET /api/projects/[id]/site-sheet/pdf", error);
  }
}
