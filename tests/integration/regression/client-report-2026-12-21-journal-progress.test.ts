/**
 * Client spec 21 Dec 2026 §3.1 / §3.2 (CH1, CH2) through the real routes: the site journal's « Travaux réalisés »
 * feed the progress once.
 *  - day 1 (yesterday, manager): +10 m² → 10 done; day 2 (today, technician): +20 m² → 30 done / 90 remaining / 25 %;
 *  - unlock + correct 20 → 15 + validate again → 25 m², a correction entry (no duplicate);
 *  - « terminé » on a line → 100 %;
 *  - an overrun refused by the settings keeps the report a draft (all-or-nothing).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ProgressEntry from "@/db/models/ProgressEntry";
import ProjectDailyReport from "@/db/models/ProjectDailyReport";
import WorkItem from "@/db/models/WorkItem";
import { addDays, businessToday } from "@/lib/calendar/view";
import { progressFigures } from "@/lib/construction/ui-progress";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { buildConstructionWorld, call, type ConstructionWorld } from "../construction/b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { PUT as putRoute } from "@/app/api/projects/[id]/daily-reports/[date]/route";
import { POST as unlockRoute } from "@/app/api/projects/[id]/daily-reports/[date]/unlock/route";
import { POST as validateRoute } from "@/app/api/projects/[id]/daily-reports/[date]/validate/route";

let W: ConstructionWorld;
const today = businessToday();
const yesterday = addDays(today, -1);
const oid = (id: string) => new mongoose.Types.ObjectId(id);
const put = (day: string, body: Record<string, unknown>) => call(putRoute, `/api/projects/${W.projectA}/daily-reports/${day}`, "PUT", body, { id: W.projectA, date: day });
const validate = (day: string) => call(validateRoute, "/x", "POST", undefined, { id: W.projectA, date: day });
const unlock = (day: string) => call(unlockRoute, "/x", "POST", undefined, { id: W.projectA, date: day });
const item = async (id: string) => (await WorkItem.findById(oid(id)).lean<{ contractQuantity: number; completedQuantity: number; completedPercent: number; unit: string }>())!;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildConstructionWorld();
  // A 120 m² line, as in the spec's example.
  await WorkItem.updateOne({ _id: oid(W.wi1) }, { $set: { contractQuantity: 120 } });
});

describe("CH2 — journal → progress", () => {
  it("10 + 20 m² → 30 done / 90 remaining / 25 %; a correction after unlock is not a duplicate", async () => {
    session.user = W.manager;
    expect((await put(yesterday, { workDone: "Pose membrane", progressLines: [{ workItemId: W.wi1, quantity: "10", completed: false }] })).status).toBe(201);
    const first = await validate(yesterday);
    expect(first.status, first.text).toBe(200);
    expect((await item(W.wi1)).completedQuantity).toBe(10);

    session.user = W.technician;
    const saved = await put(today, { progressLines: [{ workItemId: W.wi1, quantity: "20", completed: false }] });
    expect(saved.status, saved.text).toBe(201);
    expect(saved.body.item.progressLines).toEqual([{ workItemId: W.wi1, quantity: 20, completed: false }]);
    expect(saved.body.item.workItems.map((row: { _id: string }) => row._id)).toEqual([W.wi1]);
    expect((await validate(today)).status).toBe(200);
    const after = await item(W.wi1);
    expect(progressFigures({ unit: after.unit, contractQuantity: after.contractQuantity, completedQuantity: after.completedQuantity, completedPercent: after.completedPercent })).toMatchObject({ planned: 120, done: 30, remaining: 90, percent: 25 });

    // Validating again does not count it twice (already validated → 409, nothing written).
    expect((await validate(today)).status).toBe(409);
    expect(await ProgressEntry.countDocuments({ workItemId: oid(W.wi1) })).toBe(2);

    session.user = W.manager;
    expect((await unlock(today)).status).toBe(200);
    expect((await put(today, { progressLines: [{ workItemId: W.wi1, quantity: "15", completed: false }] })).status).toBe(200);
    expect((await validate(today)).status).toBe(200);
    expect((await item(W.wi1)).completedQuantity).toBe(25);
    const entries = await ProgressEntry.find({ workItemId: oid(W.wi1) }).sort({ _id: 1 }).lean<Array<{ cumulativeQuantity: number; isCorrection: boolean; note: string | null }>>();
    expect(entries.map((entry) => [entry.cumulativeQuantity, entry.isCorrection])).toEqual([
      [10, false],
      [30, false],
      [25, true],
    ]);
    expect(entries[1].note).toMatch(/^Journal de chantier du \d{2}\/\d{2}\/\d{4}$/);
    // Unlocked and validated again without change: nothing new.
    expect((await unlock(today)).status).toBe(200);
    expect((await validate(today)).status).toBe(200);
    expect(await ProgressEntry.countDocuments({ workItemId: oid(W.wi1) })).toBe(3);
  });

  it("« terminé » → 100 %", async () => {
    session.user = W.manager;
    await put(today, { progressLines: [{ workItemId: W.wi2, quantity: null, completed: true }] });
    expect((await validate(today)).status).toBe(200);
    expect((await item(W.wi2)).completedPercent).toBe(100);
  });

  it("a refused overrun keeps the report a draft and writes nothing", async () => {
    session.user = W.manager;
    await put(today, { progressLines: [{ workItemId: W.wi1, quantity: "500", completed: false }] });
    const refused = await validate(today);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await ProjectDailyReport.findOne({ projectId: oid(W.projectA) }).lean<{ status: string }>())!.status).toBe("draft");
    expect(await ProgressEntry.countDocuments({})).toBe(0);
  });

  it("400 on a negative quantity", async () => {
    session.user = W.manager;
    const bad = await put(today, { progressLines: [{ workItemId: W.wi1, quantity: "-3", completed: false }] });
    expect(bad.status).toBe(400);
  });
});
