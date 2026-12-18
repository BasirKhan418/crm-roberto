import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import Amendment from "@/db/models/Amendment";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Project from "@/db/models/Project";
import Vehicle from "@/db/models/Vehicle";
import VehicleReception from "@/db/models/VehicleReception";
import { callOpenAIJson } from "@/lib/ai/openai";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { ASSIST_AI_JSON_SCHEMA, ASSIST_AI_SCHEMA_NAME, assistSystemPrompt, assistUserPrompt, cleanAssistText, hasAssistFacts, type AssistFacts } from "@/lib/garage/assisted-report";
import { garageAiAvailable } from "@/lib/garage/claim-classifier";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { accessibleProjectIds } from "@/lib/projects/access";
import { internalError, readJson } from "@/lib/projects/http";
import { consumeRateLimit } from "@/lib/rate-limit";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

type RouteParams = { params: Promise<{ id: string }> };
type ObjectId = mongoose.Types.ObjectId;

const bodySchema = z.object({ testDriveNotes: z.string().trim().max(2000).nullable().optional(), locale: z.enum(["en", "fr"]).optional() }).strip();
const fail = (status: number, key: string) => NextResponse.json({ success: false, message: createI18nKey(key) }, { status });

/**
 * POST /api/projects/[id]/assisted-report { testDriveNotes?, locale? } (projects:edit, garages, "Garage AI assistant"
 * option; automotive requirements §19): drafts the summary and recommendations of the restitution report from the
 * facts recorded on the repair order only (reception, diagnosis, accepted additional work, parts consumed, test
 * drive). Nothing is saved: the text is returned for the user to edit.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return fail(404, "serverMessages.notFound");
    if (!garageAiAvailable(auth.company.featureFlags)) return fail(403, "garage.assist.errors.optionOff");
    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) return fail(404, "serverMessages.notFound");
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id, "reservation"); // client report 18 Dec 2026 I4: helper of the restitution report (possible on a closed order)
      if (readOnly) return readOnly;
    }
    const projectIds = await accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role });
    if (projectIds && !projectIds.some((projectId) => String(projectId) === id)) return fail(404, "serverMessages.notFound");
    const parsed = bodySchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return fail(400, "garage.validation.textTooLong");

    const limit = await consumeRateLimit({ key: `assisted-report:${auth.user.id}`, limit: 20, windowSeconds: 600 });
    if (!limit.allowed) return fail(429, "serverMessages.tooManyRequests");

    const companyId = auth.companyObjectId;
    const projectId = new mongoose.Types.ObjectId(id);
    const project = await Project.findOne({ _id: projectId, companyId, deletedAt: null }).select("vehicleId repairOrder.diagnosis").lean<{ vehicleId?: ObjectId | null; repairOrder?: { diagnosis?: string | null } | null } | null>();
    if (!project) return fail(404, "serverMessages.notFound");
    const [vehicle, reception, amendments, requirements] = await Promise.all([
      project.vehicleId ? Vehicle.findOne({ _id: project.vehicleId, companyId }).select("plate make model").lean<{ plate: string; make?: string | null; model?: string | null } | null>() : null,
      VehicleReception.findOne({ companyId, projectId }).select("mileageKm reportedIssues requestedServices").lean<{ mileageKm?: number | null; reportedIssues?: string | null; requestedServices?: string | null } | null>(),
      Amendment.find({ companyId, projectId, deletedAt: null, status: "accepted" }).select("title lines.description").limit(20).lean<Array<{ title: string; lines?: Array<{ description?: string }> }>>(),
      MaterialRequirement.find({ companyId, projectId, deletedAt: null, consumedQty: { $gt: 0 } }).select("materialId consumedQty").limit(50).lean<Array<{ materialId: ObjectId; consumedQty: number }>>(),
    ]);
    const materials = requirements.length ? await Material.find({ _id: { $in: requirements.map((row) => row.materialId) }, companyId }).select("name unit").lean<Array<{ _id: ObjectId; name: string; unit?: string | null }>>() : [];
    const materialName = new Map(materials.map((row) => [String(row._id), row]));

    const facts: AssistFacts = {
      vehicle: vehicle ? [vehicle.plate, [vehicle.make, vehicle.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") : null,
      mileageKm: reception?.mileageKm ?? null,
      reportedIssues: reception?.reportedIssues ?? null,
      requestedServices: reception?.requestedServices ?? null,
      diagnosis: project.repairOrder?.diagnosis ?? null,
      additionalWork: amendments.map((row) => [row.title, ...(row.lines ?? []).map((line) => line.description).filter(Boolean)].join(": ")),
      parts: requirements.flatMap((row) => {
        const material = materialName.get(String(row.materialId));
        return material ? [`${material.name} × ${row.consumedQty}${material.unit ? ` ${material.unit}` : ""}`] : [];
      }),
      testDriveNotes: parsed.data.testDriveNotes ?? null,
    };
    if (!hasAssistFacts(facts)) return fail(422, "garage.assist.errors.noFacts");

    const locale = parsed.data.locale ?? (auth.user.locale === "en" ? "en" : "fr");
    let answer: unknown;
    try {
      answer = await callOpenAIJson({ system: assistSystemPrompt(locale), user: assistUserPrompt(facts), schemaName: ASSIST_AI_SCHEMA_NAME, jsonSchema: ASSIST_AI_JSON_SCHEMA, companyId: auth.companyId });
    } catch (error) {
      console.error("[POST /api/projects/[id]/assisted-report] AI failed", error instanceof Error ? error.message : error);
      return fail(502, "garage.assist.errors.failed");
    }
    const summary = cleanAssistText((answer as { summary?: unknown })?.summary);
    const recommendations = cleanAssistText((answer as { recommendations?: unknown })?.recommendations);
    return NextResponse.json({ success: true, item: { summary, recommendations, facts } });
  } catch (error) {
    return internalError("POST /api/projects/[id]/assisted-report", error);
  }
}
