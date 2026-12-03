/**
 * M07/B6: shared setup of the completion-report integration tests (real route handlers, mocked session through
 * `session.user`, in-memory Mongo replica set, local storage in a temp folder, memory email outbox).
 */
import { readFileSync } from "fs";
import path from "path";

import mongoose from "mongoose";
import { NextRequest } from "next/server";

import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import { getStorageDriver } from "@/lib/storage/driver";
import {
  makeAmendment,
  makeClient,
  makeCompany,
  makeCompanyProfile,
  makeProject,
  makeProjectMedia,
  makeUser,
  makeWorkItem,
  setCompanyOwner,
} from "@/tests/setup/factories";

export type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null; locale?: "en" | "fr" };
export const session: { user: SessionUser | null } = { user: null };

type Role = "administrator" | "manager" | "standard_user" | "secretary" | "technician" | "read_only";

export type CompletionTenant = {
  companyId: mongoose.Types.ObjectId;
  users: Record<Role, SessionUser> & { technicianOff: SessionUser; supervisor: SessionUser };
  clientId: string;
  clientEmail: string;
  projectId: string;
  otherProjectId: string;
  workItemIds: string[];
  amendmentId: string;
  media: { before: string[]; during: string[]; after: string[]; otherProject: string; video: string };
};

const SAMPLE_JPEG = readFileSync(path.join(process.cwd(), "tests", "fixtures", "images", "sample.jpg"));

export async function seedCompletionTenant(name: string, options: { photos?: { before: number; during: number; after: number } } = {}): Promise<CompletionTenant> {
  const company = await makeCompany({ name, featureFlags: { construction: true, businessCenter: true } });
  const companyId = company._id as mongoose.Types.ObjectId;
  const suffix = String(companyId).slice(-6);
  const make = async (role: Role, label: string, locale: "en" | "fr" = "en") => {
    const user = await makeUser({ companyId, role, name: `${name} ${label}`, email: `${label}.${suffix}@completion.test`, locale });
    return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(companyId), locale } satisfies SessionUser;
  };
  const [administrator, manager, standard_user, secretary, technician, read_only, technicianOff, supervisor] = await Promise.all([
    make("administrator", "admin"),
    make("manager", "manager"),
    make("standard_user", "standard", "fr"),
    make("secretary", "secretary"),
    make("technician", "technician"),
    make("read_only", "readonly"),
    make("technician", "techoff"),
    make("technician", "supervisor"),
  ]);
  await setCompanyOwner(companyId, administrator.id);
  await makeCompanyProfile({ ownerUserId: administrator.id, companyId, companyName: `${name} Construction SA` });
  const clientEmail = `client.${suffix}@customer.test`;
  const client = await makeClient({ companyId, userId: manager.id, fullName: `${name} Client`, email: clientEmail });
  const project = await makeProject({
    companyId,
    createdBy: manager.id,
    clientId: client._id,
    number: `PRJ-${name.slice(0, 3).toUpperCase()}-1`,
    name: `${name} Site`,
    status: "in_progress",
    supervisorId: supervisor.id,
    teamUserIds: [technician.id],
  });
  const otherProject = await makeProject({ companyId, createdBy: manager.id, clientId: client._id, number: `PRJ-${name.slice(0, 3).toUpperCase()}-2`, name: `${name} Other` });

  const items = [
    await makeWorkItem({ companyId, projectId: project._id, order: 1, kind: "section", description: "Gros œuvre", number: "1" }),
    await makeWorkItem({ companyId, projectId: project._id, order: 2, description: "Chape béton", number: "1.1", unit: "m²", contractQuantity: 100, unitPriceExcludingTax: 10000, vatRate: 17, completedQuantity: 100, completedPercent: 100 }),
    await makeWorkItem({ companyId, projectId: project._id, order: 3, description: "Peinture", number: "1.2", unit: "m²", contractQuantity: 50, unitPriceExcludingTax: 2000, vatRate: 17, completedQuantity: 25, completedPercent: 50 }),
    await makeWorkItem({ companyId, projectId: project._id, order: 4, description: "Removed line", number: "1.3", unit: "u", contractQuantity: 0, status: "removed" }),
  ];
  const amendment = await makeAmendment({ companyId, projectId: project._id, createdBy: manager.id, title: "Extra sockets", status: "accepted", number: "AVN-2026-001", totals: { netExclTax: 120000, vat: 20400, netInclTax: 140400 } });
  await makeAmendment({ companyId, projectId: project._id, createdBy: manager.id, title: "Refused extra", status: "refused", number: "AVN-2026-002", totals: { netExclTax: 5000, vat: 850, netInclTax: 5850 } });

  const counts = options.photos ?? { before: 8, during: 2, after: 3 };
  const media: CompletionTenant["media"] = { before: [], during: [], after: [], otherProject: "", video: "" };
  let minute = 0;
  for (const phase of ["before", "during", "after"] as const) {
    for (let index = 0; index < counts[phase]; index += 1) {
      minute += 1;
      const id = new mongoose.Types.ObjectId();
      const displayKey = `companies/${String(companyId)}/media/${String(project._id)}/${String(id)}/display.jpg`;
      await getStorageDriver().putObject({ key: displayKey, body: SAMPLE_JPEG, contentType: "image/jpeg" });
      await makeProjectMedia({ _id: id, companyId, projectId: project._id, uploadedBy: technician.id, phase, title: `${phase}-${index + 1}`, display: { storageKey: displayKey }, capturedAt: new Date(Date.UTC(2026, 10, 1, 8, minute)) });
      media[phase].push(String(id));
    }
  }
  media.otherProject = String((await makeProjectMedia({ companyId, projectId: otherProject._id, uploadedBy: technician.id, phase: "after", capturedAt: new Date() }))._id);
  media.video = String((await makeProjectMedia({ companyId, projectId: project._id, uploadedBy: technician.id, kind: "video", phase: "after", capturedAt: new Date() }))._id);

  return {
    companyId,
    users: { administrator, manager, standard_user, secretary, technician, read_only, technicianOff, supervisor },
    clientId: String(client._id),
    clientEmail,
    projectId: String(project._id),
    otherProjectId: String(otherProject._id),
    workItemIds: items.map((item) => String(item._id)),
    amendmentId: String(amendment._id),
    media,
  };
}

export async function setFlags(companyId: mongoose.Types.ObjectId, flags: Record<string, boolean>) {
  const set = Object.fromEntries(Object.entries(flags).map(([key, value]) => [`featureFlags.${key}`, value]));
  await Company.updateOne({ _id: companyId }, { $set: set });
}

export async function setBilling(companyId: mongoose.Types.ObjectId, billing: Record<string, unknown>) {
  const set = Object.fromEntries(Object.entries(billing).map(([key, value]) => [`billing.${key}`, value]));
  await CompanySettings.updateOne({ companyId }, { $set: set }, { upsert: true });
}

export function request(url: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), "user-agent": "Vitest/B6", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export const ctxOf = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

export async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { item?: Record<string, unknown> & { [key: string]: unknown }; items?: Array<Record<string, unknown>>; message?: string };
}

export async function readStored(key: string): Promise<Buffer> {
  const stream = await getStorageDriver().getObjectStream(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

export function deepKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => deepKeys(item, out));
  else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) out.push(key, ...deepKeys(child));
  return out;
}
