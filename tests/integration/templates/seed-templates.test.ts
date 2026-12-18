/**
 * M09/B6 (T2): scripts/seed-industry-templates.ts — the templates are inserted published at version 1, each one
 * validates against the M02 schemas (stored document → validator), a re-run changes nothing (except the upsert's updatedAt, like seed:catalogue), a Super Admin's edits
 * survive a re-run, and the public listing exposes key / name / description / icon only (index-backed query).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import IndustryTemplate from "@/db/models/IndustryTemplate";
import { listPublicTemplates } from "@/db/repository/industry-templates";
import { industryTemplateSchema, templateDocumentToInput } from "@/lib/templates/validate-template";
import { seedIndustryTemplates } from "@/scripts/seed-industry-templates";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { createCustomFieldSchema } from "@/validators/custom-field.schema";
import { createWorkflowSchema } from "@/validators/workflow.schema";

const KEYS = ["construction", "retail", "graphic_design", "it_services", "cleaning", "professional_services", "electrician", "plumber", "painter", "garage", "carpenter", "gardener", "architecture"];

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
});

describe("seedIndustryTemplates", () => {
  it("inserts the published templates; every stored field and workflow passes the M02 schemas", async () => {
    expect(await seedIndustryTemplates()).toEqual({ inserted: KEYS.length, updated: 0, matched: 0 });
    const docs = await IndustryTemplate.find().sort({ sortOrder: 1 }).lean<Array<Record<string, unknown>>>();
    expect(docs.map((doc) => doc.key)).toEqual(KEYS);
    for (const doc of docs) {
      expect(doc).toMatchObject({ isPublished: true, version: 1 });
      const input = templateDocumentToInput(doc);
      expect(industryTemplateSchema.safeParse(input).success, String(doc.key)).toBe(true);
      for (const field of doc.customFields as unknown[]) expect(createCustomFieldSchema.safeParse(field).success, `${doc.key} field`).toBe(true);
      for (const workflow of doc.workflows as Array<Record<string, unknown>>) {
        expect(workflow).not.toHaveProperty("isActive");
        expect(createWorkflowSchema.safeParse(workflow).success, `${doc.key} workflow`).toBe(true);
      }
      expect((doc.name as { en: string; fr: string }).fr).toBeTruthy();
    }
  });

  it("is idempotent and keeps a Super Admin's edits on a re-run", async () => {
    await seedIndustryTemplates();
    const before = JSON.stringify(await IndustryTemplate.find().sort({ key: 1 }).select("-updatedAt").lean());
    expect(await seedIndustryTemplates()).toEqual({ inserted: 0, updated: 0, matched: KEYS.length });
    expect(JSON.stringify(await IndustryTemplate.find().sort({ key: 1 }).select("-updatedAt").lean())).toBe(before);

    await IndustryTemplate.updateOne({ key: "construction" }, { $set: { "name.fr": "Rénovation", "terminology.project": { en: "Site", fr: "Rénovation" }, isPublished: false, version: 3 } });
    await IndustryTemplate.deleteOne({ key: "retail" });
    expect(await seedIndustryTemplates()).toEqual({ inserted: 1, updated: 0, matched: KEYS.length - 1 });
    const construction = await IndustryTemplate.findOne({ key: "construction" }).lean<Record<string, unknown>>();
    expect(construction).toMatchObject({ name: { fr: "Rénovation" }, isPublished: false, version: 3 });
    expect((construction!.terminology as Record<string, unknown>).project).toEqual({ en: "Site", fr: "Rénovation" });
  });

  it("public listing: published only, key / name / description / icon only, by sortOrder, index-backed", async () => {
    await seedIndustryTemplates();
    await IndustryTemplate.updateOne({ key: "it_services" }, { $set: { isPublished: false } });
    const items = await listPublicTemplates();
    expect(items.map((item) => item.key)).toEqual(KEYS.filter((key) => key !== "it_services"));
    for (const item of items) expect(Object.keys(item).sort()).toEqual(["description", "icon", "key", "name"]);
    expect(items[0]).toEqual({
      key: "construction",
      name: { en: "Construction & waterproofing", fr: "Construction & étanchéité" },
      description: { en: "Job sites, work orders, permits and waterproofing systems.", fr: "Chantiers, ordres de travail, permis et systèmes d'étanchéité." },
      icon: "HardHat",
    });
    const plan = await expectIndexUsed(IndustryTemplate, { isPublished: true }, { sortOrder: 1 });
    expect(plan.stages).not.toContain("SORT");
  });
});
