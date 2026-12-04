/**
 * M08-D22 (lead): the dashboard's progress aggregate runs in parallel parts over disjoint project sets. A work item
 * belongs to one project, so the parts must give exactly the rows of the single aggregate: same work items, same
 * points per boundary bucket (latest recordedAt, then the largest _id, wins), entries after asOf ignored.
 * Own company with 25 projects (above the 20-project chunking threshold), never the seed.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadProgress, PROGRESS_CHUNKS, progressChunks } from "@/db/repository/construction-dashboard";
import { makeClient, makeCompany, makeProgressEntry, makeProject, makeUser, makeWorkItem } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const DAY = 24 * 60 * 60 * 1000;
const asOf = new Date("2026-12-15T12:00:00.000Z");
const boundaries = [asOf.getTime() - 60 * DAY, asOf.getTime() - 30 * DAY, asOf.getTime() - 10 * DAY, asOf.getTime()];
let companyId: mongoose.Types.ObjectId;
const projectIds: mongoose.Types.ObjectId[] = [];

beforeAll(async () => {
  await startMongo();
  await clearDb();
  const company = await makeCompany({ name: "Chunked Progress SARL", featureFlags: { construction: true } });
  companyId = company._id as mongoose.Types.ObjectId;
  const admin = await makeUser({ companyId, role: "administrator" });
  const client = await makeClient({ userId: admin._id, companyId, fullName: "Chunk client" });
  for (let p = 0; p < 25; p++) {
    const project = await makeProject({ companyId, createdBy: admin._id, clientId: client._id, number: `PRJ-D22-${p}`, status: "in_progress" });
    projectIds.push(project._id as mongoose.Types.ObjectId);
    for (let w = 0; w < 2; w++) {
      const item = await makeWorkItem({ companyId, projectId: project._id, order: w, description: `Item ${p}.${w}`, contractQuantity: 100, unitPriceExcludingTax: 1000 });
      // Entries spread over 90 days (some after asOf), with two entries at the same instant (the larger _id wins).
      for (let e = 0; e < 6; e++) {
        const recordedAt = new Date(asOf.getTime() - (75 - e * 16) * DAY);
        await makeProgressEntry({ companyId, projectId: project._id, workItemId: item._id, recordedBy: admin._id, inputValue: 1, cumulativeQuantity: 10 * (e + 1) + p, cumulativePercent: 10 * (e + 1), recordedAt });
      }
      const tie = new Date(asOf.getTime() - 11 * DAY); // same instant as entry e = 4 (50 + p): the larger _id wins
      await makeProgressEntry({ companyId, projectId: project._id, workItemId: item._id, recordedBy: admin._id, inputValue: 1, cumulativeQuantity: 70 + p, cumulativePercent: 70, recordedAt: tie, _id: new mongoose.Types.ObjectId("ffffffffffffffffffff" + String(p * 2 + w).padStart(4, "0")) });
    }
  }
}, 120_000);

afterAll(stopMongo);

const normalise = (map: Map<string, Array<{ at: Date; cumulativeQuantity: number }>>) =>
  Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, points]) => [id, points.map((point) => `${point.at.toISOString()}=${point.cumulativeQuantity}`).sort()]));

describe("M08-D22 chunked progress aggregate", () => {
  it("splits ≥ 20 projects into PROGRESS_CHUNKS disjoint parts covering every project; fewer stay whole", () => {
    const chunks = progressChunks(projectIds);
    expect(chunks).toHaveLength(PROGRESS_CHUNKS);
    expect(chunks.flat().map(String)).toEqual(projectIds.map(String));
    expect(progressChunks(projectIds.slice(0, 19))).toHaveLength(1);
    expect(progressChunks([])).toEqual([[]]);
  });

  it("gives exactly the single aggregate's points (4 parts and 3 parts vs 1)", async () => {
    const single = normalise(await loadProgress(companyId, projectIds, asOf, boundaries, 1));
    expect(Object.keys(single)).toHaveLength(50);
    expect(normalise(await loadProgress(companyId, projectIds, asOf, boundaries, 4))).toEqual(single);
    expect(normalise(await loadProgress(companyId, projectIds, asOf, boundaries, 3))).toEqual(single);
    // Per item (project p): buckets ≤ −60 d → (−75 d, 10 + p); (−60, −30] → (−43 d, 30 + p); (−30, −10] → the
    // −11 d tie won by the larger _id (70 + p, not 50 + p); the +5 d entry (after asOf) is ignored.
    for (const points of Object.values(single)) {
      expect(points).toHaveLength(3);
      const byAt = new Map(points.map((point) => [point.split("=")[0], Number(point.split("=")[1])]));
      const at = (days: number) => new Date(asOf.getTime() - days * DAY).toISOString();
      const base = byAt.get(at(75))! - 10;
      expect([byAt.get(at(75)), byAt.get(at(43)), byAt.get(at(11))]).toEqual([10 + base, 30 + base, 70 + base]);
    }
  });
});
