/**
 * M06/B5: shared setup of the project-media + timeline integration tests (real route handlers, session mocked in each
 * test file with vi.mock("@/utils/middlewares/useMe") like tests/integration/documents/versions.test.ts).
 * Two companies with the construction feature ON, every CRM role in Alpha, a project the field staff are on (team) and
 * one they are not on, a Beta project, and the committed image fixtures.
 */
import { readFileSync } from "fs";
import path from "path";

import mongoose from "mongoose";

import Company from "@/db/models/Company";
import WorkItem from "@/db/models/WorkItem";
import { makeClient, makeProject, makeUser } from "@/tests/setup/factories";

import { seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

export const FIXTURES = path.join(process.cwd(), "tests", "fixtures", "images");
export const fixture = (name: "sample.jpg" | "sample-gps.jpg" | "sample.heic") => readFileSync(path.join(FIXTURES, name));

export type MediaWorld = {
  A: Tenant;
  B: Tenant;
  manager: SessionUser;
  technician: SessionUser;
  standard: SessionUser;
  secretary: SessionUser;
  readOnly: SessionUser;
  /** A technician who is on no project. */
  outsider: SessionUser;
  /** Alpha project: supervisor = technician, team = standard user. */
  project: string;
  /** Alpha project without any field staff. */
  otherProject: string;
  /** Beta project. */
  betaProject: string;
};

export async function sessionFor(tenant: Tenant, role: string, name?: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as never, ...(name ? { name } : {}) });
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

export async function seedMediaWorld(label = "Media"): Promise<MediaWorld> {
  const A = await seedTenant(`Alpha ${label}`);
  const B = await seedTenant(`Beta ${label}`);
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  const manager = await sessionFor(A, "manager", "Mia Manager");
  const technician = A.technician;
  const standard = await sessionFor(A, "standard_user", "Sam Standard");
  const secretary = await sessionFor(A, "secretary");
  const readOnly = await sessionFor(A, "read_only");
  const outsider = await sessionFor(A, "technician", "Otto Outsider");
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  const project = await makeProject({
    companyId: A.companyId,
    createdBy: A.admin.id,
    clientId: clientA._id,
    number: "PRJ-M-1",
    name: "Façade Kirchberg",
    status: "in_progress",
    supervisorId: technician.id,
    teamUserIds: [standard.id],
  });
  const otherProject = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-M-2", name: "Other site", status: "in_progress" });
  const betaProject = await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", status: "in_progress" });
  return {
    A,
    B,
    manager,
    technician,
    standard,
    secretary,
    readOnly,
    outsider,
    project: String(project._id),
    otherProject: String(otherProject._id),
    betaProject: String(betaProject._id),
  };
}

export const oid = (value: string) => new mongoose.Types.ObjectId(value);

/** A ProjectMedia document as stored (lean), for assertions on fields the API never returns. */
export type StoredMedia = {
  _id: mongoose.Types.ObjectId;
  companyId: mongoose.Types.ObjectId;
  processingStatus: string;
  processingError: string | null;
  original: { storageKey: string; originalName: string | null; mimeType: string | null; sizeBytes: number | null; checksum: string | null; width: number | null; height: number | null };
  display: { storageKey: string | null };
  thumbnail: { storageKey: string | null; width: number | null; height: number | null };
  capturedAt: Date | null;
  createdAt: Date;
  location: { lat: number | null; lng: number | null; accuracyM: number | null };
  deletedAt: Date | null;
  deletedBy: mongoose.Types.ObjectId | null;
};

/** A plain work item of a project (M04 model), for workItemId links. */
export async function makeWorkItem(companyId: mongoose.Types.ObjectId, projectId: string, description = "Plastering ground floor"): Promise<string> {
  const row = await WorkItem.create({ companyId, projectId: oid(projectId), order: 1, description, unit: "m2", contractQuantity: 10 });
  return String(row._id);
}

/** Every string value at any depth (to prove a payload never carries a storage key). */
export function allStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => allStrings(item, out));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => allStrings(item, out));
  return out;
}

/** Every key at any depth (money-key scans). */
export function allKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => allKeys(item, out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      out.push(key);
      allKeys(item, out);
    }
  }
  return out;
}

/** Winning-plan stages of a find (no hint), to assert an index serves the sort (no SORT stage). */
export async function planStages(model: mongoose.Model<unknown>, filter: Record<string, unknown>, sort: Record<string, 1 | -1>, limit = 31, hint?: string): Promise<{ stages: string[]; indexes: string[] }> {
  const query = model.find(filter).sort(sort).limit(limit);
  const explained = (await (hint ? query.hint(hint) : query).explain("executionStats")) as unknown;
  const root = (Array.isArray(explained) ? explained[0] : explained) as Record<string, unknown>;
  const stages: string[] = [];
  const indexes: string[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    const record = node as Record<string, unknown>;
    if (typeof record.stage === "string") stages.push(record.stage);
    if (typeof record.indexName === "string") indexes.push(record.indexName);
    for (const [key, value] of Object.entries(record)) if (key !== "rejectedPlans") visit(value);
  };
  visit((root.queryPlanner as Record<string, unknown>)?.winningPlan);
  return { stages, indexes: [...new Set(indexes)] };
}
