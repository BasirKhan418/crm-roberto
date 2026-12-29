import { NextRequest, NextResponse } from "next/server";

import { clientReportView, getClientReport } from "@/db/repository/client-progress-report";
import { clientReportGate, reportLocale } from "@/lib/client-reports/http";
import { clientReportFileName, clientReportProject, renderClientReportPdf } from "@/lib/client-reports/pdf";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { getStorageDriver } from "@/lib/storage/driver";
import { isMissingFile } from "@/lib/storage/missing-file";

type RouteParams = { params: Promise<{ id: string; reportId: string }> };

async function streamToBuffer(stream: AsyncIterable<unknown>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

/**
 * GET /api/projects/[id]/client-reports/[reportId]/pdf (progress:view): a draft is rendered on the fly (preview);
 * a sent report answers the PDF that was sent.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, reportId } = await params;
    const gate = await clientReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    const row = await getClientReport({ companyId: gate.auth.companyObjectId, projectId: gate.project._id, reportId });
    if (!row) return NextResponse.json({ success: false, message: createI18nKey("clientReports.notFound") }, { status: 404 });
    const report = clientReportView(row);
    let pdf: Buffer;
    let fileName: string;
    // A sent report whose archived PDF is missing from the storage is drawn again from the report itself.
    const archived = row.status === "sent" && row.pdfStorageKey ? await getStorageDriver().getObjectStream(row.pdfStorageKey).then(streamToBuffer).catch((error: unknown) => (isMissingFile(error) ? null : Promise.reject(error))) : null;
    if (archived) {
      pdf = archived;
      fileName = clientReportFileName(await clientReportProject(gate.auth.companyObjectId, gate.project._id), report);
    } else {
      ({ pdf, fileName } = await renderClientReportPdf({ companyId: gate.auth.companyObjectId, report, locale: reportLocale(gate.auth) }));
    }
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"`, "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return internalError("GET /api/projects/[id]/client-reports/[reportId]/pdf", error);
  }
}
