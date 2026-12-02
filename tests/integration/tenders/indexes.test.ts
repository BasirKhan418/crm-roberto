/**
 * M04/T2: the M04 hot queries, built exactly as the repositories build them, are served by their
 * {companyId,…} indexes (no COLLSCAN): the tender list (default sort and every filter), the duplicate-upload
 * lookup, and the project work-item list (db/repository/work-item.ts listProjectWorkItems).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import TenderDocument from "@/db/models/TenderDocument";
import WorkItem from "@/db/models/WorkItem";
import { makeCompany, makeTender, makeUser } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type Ids = { companyId: mongoose.Types.ObjectId; clientId: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId };
const companies: Ids[] = [];
const STATUSES = ["review", "validated", "failed"] as const;
const LIST_SORT = { createdAt: -1, _id: -1 } as const;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  await Promise.all([TenderDocument.init(), WorkItem.init()]);
  for (const name of ["Index A", "Index B"]) {
    const company = await makeCompany({ name, featureFlags: { construction: true } });
    const user = await makeUser({ companyId: company._id, role: "administrator" });
    const ids: Ids = {
      companyId: company._id as mongoose.Types.ObjectId,
      clientId: new mongoose.Types.ObjectId(),
      projectId: new mongoose.Types.ObjectId(),
    };
    companies.push(ids);
    for (let i = 0; i < 30; i += 1) {
      await makeTender({
        companyId: ids.companyId,
        createdBy: user._id,
        title: `${name} tender ${i}`,
        original: { storageKey: `k/${name}/${i}`, fileName: `t${i}.csv`, mimeType: "text/csv", sizeBytes: 10, sha256: `${name}-${i}`.padEnd(64, "0") },
        sourceType: "csv",
        status: STATUSES[i % STATUSES.length],
        clientId: i % 2 === 0 ? ids.clientId : null,
        projectId: i % 5 === 0 ? ids.projectId : null,
      });
    }
    await WorkItem.insertMany(
      Array.from({ length: 60 }, (_, order) => ({
        companyId: ids.companyId,
        projectId: order < 40 ? ids.projectId : new mongoose.Types.ObjectId(),
        order,
        description: `Work ${order}`,
      }))
    );
  }
}, 120_000);

afterAll(async () => {
  await stopMongo();
});

describe("tender list (listTenders)", () => {
  const base = () => ({ companyId: companies[0].companyId, deletedAt: null });

  // M04-D37: the page is read in index order, so the winning plan has no blocking SORT stage.
  it("default list (createdAt desc, _id desc) uses {companyId, createdAt, _id} without an in-memory sort", async () => {
    const { indexes, stages } = await expectIndexUsed(TenderDocument, base(), LIST_SORT);
    expect(indexes).toContain("companyId_1_createdAt_-1__id_-1");
    expect(stages).not.toContain("SORT");
  });

  it("status filter uses {companyId, status, createdAt, _id} without an in-memory sort", async () => {
    const { indexes, stages } = await expectIndexUsed(TenderDocument, { ...base(), status: "review" }, LIST_SORT);
    expect(indexes).toContain("companyId_1_status_1_createdAt_-1__id_-1");
    expect(stages).not.toContain("SORT");
  });

  it("client filter uses {companyId, clientId, createdAt, _id} without an in-memory sort", async () => {
    const { indexes, stages } = await expectIndexUsed(TenderDocument, { ...base(), clientId: companies[0].clientId }, LIST_SORT);
    expect(indexes).toContain("companyId_1_clientId_1_createdAt_-1__id_-1");
    expect(stages).not.toContain("SORT");
  });

  it("project filter uses a companyId index", async () => {
    const { indexes } = await expectIndexUsed(TenderDocument, { ...base(), projectId: companies[0].projectId }, LIST_SORT);
    expect(indexes.some((name) => name.startsWith("companyId_1")), indexes.join(", ")).toBe(true);
  });

  it("search keeps the company prefix (regex on title / file name, no COLLSCAN)", async () => {
    const pattern = /tender 1/i;
    const { indexes } = await expectIndexUsed(TenderDocument, { ...base(), $or: [{ title: pattern }, { "original.fileName": pattern }] }, LIST_SORT);
    expect(indexes.some((name) => name.startsWith("companyId_1")), indexes.join(", ")).toBe(true);
  });

  it("duplicate upload lookup uses {companyId, original.sha256}", async () => {
    const { indexes } = await expectIndexUsed(
      TenderDocument,
      { companyId: companies[0].companyId, "original.sha256": "Index A-3".padEnd(64, "0"), deletedAt: null },
      {},
      1
    );
    expect(indexes).toContain("companyId_1_original.sha256_1");
  });
});

describe("work-item list (listProjectWorkItems)", () => {
  it("a project's work items in order use {companyId, projectId, order}", async () => {
    const filter = { companyId: companies[0].companyId, projectId: companies[0].projectId, deletedAt: null };
    const { indexes, stages } = await expectIndexUsed(WorkItem, filter, { order: 1, _id: 1 }, 600);
    expect(indexes).toContain("companyId_1_projectId_1_order_1");
    expect(await WorkItem.countDocuments(filter)).toBe(40);
    expect(stages).not.toContain("COLLSCAN");
  });
});
