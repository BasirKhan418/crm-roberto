/**
 * M10/B4: registry completeness of lib/exports/tenant-collections.ts. Imports EVERY file of db/models, then scans
 * mongoose.modelNames() for a `companyId` path: each such model must be exported (TENANT_COLLECTIONS) or excluded
 * with a reason (TENANT_COLLECTION_EXCLUSIONS). A new tenant model without a decision fails this test.
 */
import { readdirSync } from "node:fs";
import path from "node:path";

import mongoose from "mongoose";
import { beforeAll, describe, expect, it } from "vitest";

import {
  COMPANY_COLLECTION,
  registeredTenantModelNames,
  TENANT_COLLECTION_EXCLUSIONS,
  TENANT_COLLECTIONS,
} from "@/lib/exports/tenant-collections";

const MODELS_DIR = path.join(process.cwd(), "db", "models");

beforeAll(async () => {
  for (const file of readdirSync(MODELS_DIR)) {
    if (file.endsWith(".ts")) await import(path.join(MODELS_DIR, file));
  }
});

function modelsWithCompanyId(): string[] {
  return mongoose
    .modelNames()
    .filter((name) => Boolean(mongoose.model(name).schema.path("companyId")))
    .sort();
}

describe("tenant collection registry", () => {
  it("loads every model file of db/models (sanity: the scan is not empty)", () => {
    expect(mongoose.modelNames().length).toBeGreaterThanOrEqual(60);
    expect(modelsWithCompanyId().length).toBeGreaterThanOrEqual(55);
  });

  it("lists every model with a companyId path (exported or excluded with a reason)", () => {
    const registered = registeredTenantModelNames();
    const missing = modelsWithCompanyId().filter((name) => !registered.has(name));
    expect(missing, `add these models to TENANT_COLLECTIONS or TENANT_COLLECTION_EXCLUSIONS: ${missing.join(", ")}`).toEqual([]);
  });

  it("lists only real tenant models (each registered name exists and has a companyId path)", () => {
    const withCompanyId = new Set(modelsWithCompanyId());
    for (const name of registeredTenantModelNames()) expect(withCompanyId.has(name), name).toBe(true);
  });

  it("has no duplicate model or collection and no model both exported and excluded", () => {
    const names = TENANT_COLLECTIONS.map((item) => item.modelName);
    const collections = TENANT_COLLECTIONS.map((item) => item.model.collection.collectionName);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(collections).size).toBe(collections.length);
    for (const name of Object.keys(TENANT_COLLECTION_EXCLUSIONS)) expect(names).not.toContain(name);
    expect(collections).not.toContain(COMPANY_COLLECTION.model.collection.collectionName);
  });

  it("gives a reason for every exclusion and excludes the export bookkeeping itself", () => {
    expect(TENANT_COLLECTION_EXCLUSIONS.CompanyExport).toBeTruthy();
    for (const reason of Object.values(TENANT_COLLECTION_EXCLUSIONS)) expect(reason.trim().length).toBeGreaterThan(20);
  });

  it("exports the legacy models, the users and the M02–M09 models", () => {
    const names = new Set(TENANT_COLLECTIONS.map((item) => item.modelName));
    for (const name of ["Client", "Supplier", "Catalogue", "Note", "Quote", "QuoteSequence", "QuoteSignature", "Invoice", "Payment", "ReminderLog", "ReminderSettings", "CompanyProfile", "StripeConnect", "Interaction", "ClientAttachment", "ActivityLog", "Notification", "User", "Project", "WorkItem", "Amendment", "CompletionReport", "PurchaseOrder", "CompanySubscription", "CompanySettings"]) {
      expect(names.has(name), name).toBe(true);
    }
    expect(COMPANY_COLLECTION.modelName).toBe("Company");
  });

  it("drops user secrets and push subscription endpoints / keys", () => {
    const user = TENANT_COLLECTIONS.find((item) => item.modelName === "User");
    expect(user?.omitFields).toEqual(expect.arrayContaining(["password", "invitationTokenHash", "calendarFeedTokenHash"]));
    const push = TENANT_COLLECTIONS.find((item) => item.modelName === "PushSubscription");
    expect(push?.omitFields).toEqual(expect.arrayContaining(["endpoint", "keys"]));
  });
});
