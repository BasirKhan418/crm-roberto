/**
 * Garage sector, phase 5 slices 4–5 (§19) through the REAL route handlers (AI_MOCK fixtures):
 * - dictation: only with the AI transcription option and minutes; the audio is deleted after; usage is recorded;
 * - assisted report: only with the Garage AI assistant option, from the repair order's facts, nothing saved.
 */
import { mkdtemp, readdir, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import VehicleReception from "@/db/models/VehicleReception";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as assistRoute } from "@/app/api/projects/[id]/assisted-report/route";
import { POST as dictationRoute } from "@/app/api/projects/[id]/dictation/route";

let A: Tenant;
let projectId: string;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

function dictate(id: string, type = "audio/webm") {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(4000)], "dictation", { type }));
  form.append("durationSec", "12");
  return dictationRoute(new NextRequest(new URL(`/api/projects/${id}/dictation`, "http://localhost"), { method: "POST", body: form }), params(id));
}

async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

beforeAll(async () => {
  await startMongo();
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-dictation-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
});
afterAll(async () => {
  await stopMongo();
  await rm(storageDir, { recursive: true, force: true });
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
});
beforeEach(async () => {
  await clearDb();
  resetMemoryRateLimits();
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  const martin = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin" });
  projectId = String(
    (await Project.collection.insertOne({ companyId: A.companyId, clientId: martin._id, number: "OR-1", name: "Freins", status: "in_progress", deletedAt: null, repairOrder: { diagnosis: "Plaquettes avant usées à 2 mm" }, createdBy: new mongoose.Types.ObjectId(A.admin.id) })).insertedId
  );
});

describe("dictation", () => {
  it("needs the AI transcription option and minutes; returns the text and deletes the audio", async () => {
    expect((await dictate(projectId)).status).toBe(403);
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.aiTranscription": true, "featureFlags.voiceMessages": true, "quotas.transcriptionMinutesPerMonth": 60 } });
    const response = await dictate(projectId);
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const body = await response.json();
    expect(typeof body.text).toBe("string");
    expect(body.text.length).toBeGreaterThan(0);
    expect(await filesIn(storageDir)).toEqual([]);

    expect((await dictate(projectId, "video/mp4")).status).toBe(400);
    const unknown = new mongoose.Types.ObjectId().toString();
    expect((await dictate(unknown)).status).toBe(404);
  });
});

describe("assisted report", () => {
  it("needs the Garage AI assistant option and facts; drafts from the repair order without saving", async () => {
    expect((await assistRoute(request(`/api/projects/${projectId}/assisted-report`, "POST", {}), params(projectId))).status).toBe(403);
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.aiGarageAssist": true } });

    await VehicleReception.collection.insertOne({ companyId: A.companyId, projectId: new mongoose.Types.ObjectId(projectId), reportedIssues: "Bruit au freinage", status: "signed" });
    await Amendment.collection.insertOne({ companyId: A.companyId, projectId: new mongoose.Types.ObjectId(projectId), title: "Disques avant", status: "accepted", lines: [{ description: "Disques AV x2" }], deletedAt: null });
    const response = await assistRoute(request(`/api/projects/${projectId}/assisted-report`, "POST", { testDriveNotes: "RAS" }), params(projectId));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const item = (await response.json()).item;
    expect(item.summary).toContain("plaquettes");
    expect(item.recommendations.length).toBeGreaterThan(0);
    expect(item.facts).toMatchObject({ diagnosis: "Plaquettes avant usées à 2 mm", reportedIssues: "Bruit au freinage", additionalWork: ["Disques avant: Disques AV x2"], testDriveNotes: "RAS" });

    const empty = String((await Project.collection.insertOne({ companyId: A.companyId, number: "OR-2", name: "x", status: "in_progress", deletedAt: null })).insertedId);
    expect((await assistRoute(request(`/api/projects/${empty}/assisted-report`, "POST", {}), params(empty))).status).toBe(422);
  });
});
