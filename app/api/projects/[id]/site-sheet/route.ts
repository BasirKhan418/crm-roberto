import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";

import Project from "@/db/models/Project";
import User from "@/db/models/User";
import { clientReportGate } from "@/lib/client-reports/http";
import { internalError, readJson } from "@/lib/projects/http";
import { loadSiteSheet, siteSheetMissing } from "@/lib/site-sheets/data";
import { buildValidationError } from "@/utils/api/validation";
import { siteSheetSettingsSchema } from "@/validators/site-sheet.schema";

type RouteParams = { params: Promise<{ id: string }> };
type Row = { startDate?: Date | null; supervisorId?: mongoose.Types.ObjectId | null; siteSheetAutoSend?: { enabled?: boolean; time?: string | null; sentFor?: string | null } | null };

async function view(companyId: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId) {
  const project = await Project.findOne({ _id: projectId, companyId }).select("startDate supervisorId siteSheetAutoSend").lean<Row | null>();
  const lead = project?.supervisorId ? await User.findOne({ _id: project.supervisorId, companyId }).select("name email phone").lean<{ name?: string; email?: string | null; phone?: string | null } | null>() : null;
  const sheet = await loadSiteSheet(companyId, projectId, "fr");
  return {
    // Client report 24 Dec 2026 P2-18: what the site lead would look for in vain.
    missing: sheet ? siteSheetMissing(sheet) : { phones: [], address: false, siteLead: false },
    startDate: project?.startDate ? new Date(project.startDate).toISOString().slice(0, 10) : null,
    siteLead: lead ? { name: lead.name ?? "", email: lead.email ?? null, phone: lead.phone ?? null } : null,
    autoSend: { enabled: Boolean(project?.siteSheetAutoSend?.enabled), time: project?.siteSheetAutoSend?.time || "16:00", sentFor: project?.siteSheetAutoSend?.sentFor ?? null },
  };
}

/** GET /api/projects/[id]/site-sheet (progress:view): the site lead, the start date and the evening-before schedule. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await clientReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    return NextResponse.json({ success: true, ...(await view(gate.auth.companyObjectId, gate.project._id)) });
  } catch (error) {
    return internalError("GET /api/projects/[id]/site-sheet", error);
  }
}

/** PUT /api/projects/[id]/site-sheet { enabled, time } (projects:edit): the evening-before send to the site lead. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await clientReportGate(request, id, "settings", { write: true });
    if (!gate.ok) return gate.response;
    const parsed = siteSheetSettingsSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    await Project.updateOne(
      { _id: gate.project._id, companyId: gate.auth.companyObjectId },
      { $set: { "siteSheetAutoSend.enabled": parsed.data.enabled, "siteSheetAutoSend.time": parsed.data.time, "siteSheetAutoSend.sentFor": null } },
    );
    return NextResponse.json({ success: true, ...(await view(gate.auth.companyObjectId, gate.project._id)) });
  } catch (error) {
    return internalError("PUT /api/projects/[id]/site-sheet", error);
  }
}
