import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import { recordAiCall } from "@/db/repository/trial";
import { VOICE_MAX_DURATION_SEC } from "@/lib/chat/constants";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { getVoiceProvider } from "@/lib/media/voice-provider";
import { accessibleProjectIds } from "@/lib/projects/access";
import { internalError } from "@/lib/projects/http";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { assertQuota, normalizeQuotas, QuotaExceededError, recordUsage } from "@/lib/usage/quotas";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

export const runtime = "nodejs";
export const maxDuration = 60;

type RouteParams = { params: Promise<{ id: string }> };

const DICTATION_MIME_TYPES = ["audio/webm", "audio/mp4", "audio/mpeg", "audio/ogg"] as const;
const DICTATION_MAX_BYTES = 10 * 1024 * 1024;
const TEXT_MAX = 5000;

const fail = (status: number, key: string) => NextResponse.json({ success: false, message: createI18nKey(key) }, { status });

/**
 * POST /api/projects/[id]/dictation (multipart: file, durationSec, language?) (projects:edit; automotive requirements
 * §19): voice-to-text of a dictated diagnosis or recommendation, with the "AI transcription" option and its monthly
 * minutes (same provider and quota as chat voice notes). The audio is stored only for the call and deleted after;
 * the text is returned for the user to edit, nothing is saved on the repair order.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) return fail(404, "serverMessages.notFound");
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id, "reservation"); // client report 18 Dec 2026 I4: helper of the restitution report (possible on a closed order)
      if (readOnly) return readOnly;
    }
    const projectIds = await accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role });
    if (projectIds && !projectIds.some((projectId) => String(projectId) === id)) return fail(404, "serverMessages.notFound");
    if (!(await Project.exists({ _id: id, companyId: auth.companyObjectId, deletedAt: null }))) return fail(404, "serverMessages.notFound");

    const company = await Company.findOne({ _id: auth.companyObjectId }).select("quotas").lean<{ quotas?: Record<string, unknown> } | null>();
    if (!auth.company.featureFlags.aiTranscription || normalizeQuotas(company?.quotas).transcriptionMinutesPerMonth <= 0) return fail(403, "garage.dictation.errors.optionOff");

    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return fail(400, "garage.dictation.errors.noAudio");
    const mimeType = file.type.split(";")[0].trim().toLowerCase();
    if (!(DICTATION_MIME_TYPES as readonly string[]).includes(mimeType) || file.size <= 0 || file.size > DICTATION_MAX_BYTES) return fail(400, "garage.dictation.errors.noAudio");
    const claimed = Math.min(VOICE_MAX_DURATION_SEC, Math.max(1, Math.ceil(Number(form?.get("durationSec")) || 1)));
    const language = String(form?.get("language") ?? "");

    try {
      await assertQuota({ companyId: auth.companyObjectId, metric: "transcriptionSeconds", increment: claimed });
    } catch (error) {
      if (error instanceof QuotaExceededError) return fail(429, "garage.dictation.errors.quota");
      throw error;
    }

    const key = buildCompanyStorageKey({ companyId: auth.companyObjectId, area: "garage", fileName: `dictation.${mimeType.split("/")[1]}` });
    const driver = getStorageDriver();
    await driver.putObject({ key, body: Buffer.from(await file.arrayBuffer()), contentType: mimeType });
    try {
      const result = await getVoiceProvider().transcribe({ storageKey: key, mimeType, durationHintSec: claimed, ...(language === "fr" || language === "en" || language === "de" ? { languageHint: language } : {}) });
      const seconds = Math.min(VOICE_MAX_DURATION_SEC, Math.ceil(result.durationSec > 0 ? result.durationSec : claimed));
      await recordUsage({ companyId: auth.companyObjectId, metric: "transcriptionSeconds", increment: seconds });
      await recordAiCall(auth.companyObjectId);
      return NextResponse.json({ success: true, text: result.text.trim().slice(0, TEXT_MAX), language: result.language || null });
    } catch (error) {
      console.error("[POST /api/projects/[id]/dictation] transcription failed", error instanceof Error ? error.message : error);
      return fail(502, "garage.dictation.errors.failed");
    } finally {
      await driver.deleteObject(key).catch(() => undefined);
    }
  } catch (error) {
    return internalError("POST /api/projects/[id]/dictation", error);
  }
}
