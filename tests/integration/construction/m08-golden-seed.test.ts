/**
 * M08-D11: the golden company seeded for the API / E2E / a11y suites matches M08 §5 through the M07 loader
 * (loadProjectFinanceInputs → computeProjectFinancials, the Billing tab's numbers) and is idempotent-safe to read.
 * The seed contract counts of runSeed() are unchanged (the golden company is seeded by a separate function).
 */
import { promises as fs } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import User from "@/db/models/User";
import { getProjectFinancials, loadProjectFinanceInputs } from "@/db/repository/project-billing";
import { loadTenantScope } from "@/lib/company-scope";
import { runM08GoldenSeed, type M08GoldenIds } from "@/scripts/seed-m08-golden";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

let ids: M08GoldenIds;
let idsFile: string;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  idsFile = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "m08-golden-")), "seed-ids.json");
  await fs.writeFile(idsFile, JSON.stringify({ password: "x", companies: {} }));
  ids = await runM08GoldenSeed(idsFile);
});

afterAll(async () => {
  await stopMongo();
});

async function financials(projectId: string) {
  const companyId = new mongoose.Types.ObjectId(ids.company.id);
  const tenant = await loadTenantScope(companyId);
  return getProjectFinancials(await loadProjectFinanceInputs({ companyId, tenant, projectId: new mongoose.Types.ObjectId(projectId) }));
}

describe("M08 golden seed (Delta Chantiers)", () => {
  it("writes the ids under `m08` next to the existing ids", async () => {
    const written = JSON.parse(await fs.readFile(idsFile, "utf8"));
    expect(written.password).toBe("x");
    expect(written.m08.company.id).toBe(ids.company.id);
    expect(written.m08.asOf).toBe("2026-12-15T12:00:00.000Z");
  });

  it("creates an active company with construction on and one user per needed role", async () => {
    const company = await Company.findOne({ _id: ids.company.id }).lean<{ status: string; featureFlags: Record<string, boolean> }>();
    expect(company?.status).toBe("active");
    expect(company?.featureFlags.construction).toBe(true);
    const users = await User.find({ companyId: ids.company.id }).select("role email").lean<Array<{ role: string; email: string }>>();
    expect(users.map((user) => user.role).sort()).toEqual(["administrator", "manager", "manager", "read_only", "secretary", "standard_user", "technician", "technician"]);
    expect(users.every((user) => user.email.endsWith("@delta.test"))).toBe(true);
  });

  it("P1 through the M07 engine: CT 9,000, W 5,500, I 4,300, INV_TTC 5,031, PAID 3,000, OUT 2,031", async () => {
    expect(await financials(ids.projects.p1.id)).toMatchObject({ CT: 900000, W: 550000, I: 430000, INV_TTC: 503100, PAID: 300000, OUT: 203100, A: 100000 });
  });

  it("P2: CT 12,000, nothing completed; P3: 5,000 completed, invoiced and paid 5,850 TTC", async () => {
    expect(await financials(ids.projects.p2.id)).toMatchObject({ CT: 1200000, W: 0, I: 0 });
    expect(await financials(ids.projects.p3.id)).toMatchObject({ CT: 500000, W: 500000, I: 500000, PAID: 585000, OUT: 0 });
  });

  it("statuses and dates of §5", async () => {
    const rows = await Project.find({ companyId: ids.company.id }).select("name status startDate endDate").lean<Array<{ name: string; status: string; startDate: Date; endDate: Date }>>();
    const byName = Object.fromEntries(rows.map((row) => [row.name, [row.status, row.startDate.toISOString().slice(0, 10), row.endDate.toISOString().slice(0, 10)]]));
    expect(byName).toEqual({
      "Résidence Les Tilleuls": ["in_progress", "2026-11-01", "2026-12-31"],
      "Bureau Kirchberg": ["planned", "2027-01-10", "2027-02-28"],
      "Maison Weber": ["completed", "2026-08-01", "2026-10-31"],
    });
  });
});
