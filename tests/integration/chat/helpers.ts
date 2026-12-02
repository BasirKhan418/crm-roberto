/**
 * M06/B6: shared setup of the project chat integration tests (real route handlers, mocked session through
 * `session.user`, in-memory Mongo replica set, local storage in a temp folder).
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";

import Company from "@/db/models/Company";
import { buildChatAttachmentKey } from "@/lib/chat/storage";
import { getStorageDriver } from "@/lib/storage/driver";
import { makeClient, makeCompany, makeExternalParticipant, makeProject, makeProjectThread, makeUser, setCompanyOwner } from "@/tests/setup/factories";

export type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null; locale?: "en" | "fr" };
export const session: { user: SessionUser | null } = { user: null };

type Role = "administrator" | "manager" | "standard_user" | "secretary" | "technician" | "read_only" | "external_accountant";

export type ChatTenant = {
  companyId: mongoose.Types.ObjectId;
  users: Record<Role, SessionUser> & { technicianOff: SessionUser };
  clientId: string;
  projectId: string;
  /** Another project of the same company (cross-project references). */
  otherProjectId: string;
};

export async function seedChatTenant(name: string, options: { featureFlags?: Record<string, boolean>; ownerLocale?: "en" | "fr" } = {}): Promise<ChatTenant> {
  const company = await makeCompany({ name, featureFlags: { construction: true, ...(options.featureFlags ?? {}) } });
  const companyId = company._id as mongoose.Types.ObjectId;
  const make = async (role: Role, label: string, locale: "en" | "fr" = "en") => {
    const user = await makeUser({ companyId, role, name: `${name} ${label}`, email: `${label}.${String(companyId).slice(-6)}@chat.test`, locale });
    return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(companyId) } satisfies SessionUser;
  };
  const [administrator, manager, standard_user, secretary, technician, read_only, external_accountant, technicianOff] = await Promise.all([
    make("administrator", "admin", options.ownerLocale ?? "en"),
    make("manager", "manager"),
    make("standard_user", "standard", "fr"),
    make("secretary", "secretary"),
    make("technician", "technician"),
    make("read_only", "readonly"),
    make("external_accountant", "accountant"),
    make("technician", "techoff"),
  ]);
  await setCompanyOwner(companyId, administrator.id);
  const client = await makeClient({ companyId, userId: manager.id, fullName: `${name} Client` });
  const project = await makeProject({ companyId, createdBy: manager.id, clientId: client._id, number: `PRJ-${name.slice(0, 3).toUpperCase()}-1`, name: `${name} Site`, status: "in_progress", teamUserIds: [technician.id, standard_user.id] });
  const otherProject = await makeProject({ companyId, createdBy: manager.id, clientId: client._id, number: `PRJ-${name.slice(0, 3).toUpperCase()}-2`, name: `${name} Other` });
  return {
    companyId,
    users: { administrator, manager, standard_user, secretary, technician, read_only, external_accountant, technicianOff },
    clientId: String(client._id),
    projectId: String(project._id),
    otherProjectId: String(otherProject._id),
  };
}

export async function setFlags(companyId: mongoose.Types.ObjectId, flags: Record<string, boolean>) {
  const set = Object.fromEntries(Object.entries(flags).map(([key, value]) => [`featureFlags.${key}`, value]));
  await Company.updateOne({ _id: companyId }, { $set: set });
}

export async function setQuotas(companyId: mongoose.Types.ObjectId, quotas: Partial<Record<"storageGb" | "voiceMinutesPerMonth" | "videoGbPerMonth" | "transcriptionMinutesPerMonth", number>>) {
  const set = Object.fromEntries(Object.entries(quotas).map(([key, value]) => [`quotas.${key}`, value]));
  await Company.updateOne({ _id: companyId }, { $set: set });
}

export async function thread(tenant: ChatTenant, visibility: "internal" | "external", extra: { memberUserIds?: string[]; externalParticipantIds?: unknown[]; title?: string; projectId?: string } = {}) {
  return makeProjectThread({
    companyId: tenant.companyId,
    projectId: extra.projectId ?? tenant.projectId,
    title: extra.title ?? `${visibility} thread`,
    visibility,
    createdBy: tenant.users.manager.id,
    memberUserIds: extra.memberUserIds,
    externalParticipantIds: extra.externalParticipantIds as string[] | undefined,
    lastMessageAt: new Date(),
  });
}

let tokenCounter = 0;
/** A participant with a fresh raw token (43 chars) on the tenant's project (or `projectId`). */
export async function participant(tenant: ChatTenant, extra: Partial<Parameters<typeof makeExternalParticipant>[0]> = {}) {
  tokenCounter += 1;
  const token = `chatToken${String(tokenCounter).padStart(6, "0")}${String(tenant.companyId).slice(-8)}`.padEnd(43, "x");
  const row = await makeExternalParticipant({
    companyId: tenant.companyId,
    projectId: tenant.projectId,
    invitedBy: tenant.users.manager.id,
    token,
    name: `Client Contact ${tokenCounter}`,
    email: `contact${tokenCounter}@client.test`,
    ...extra,
  });
  return { row, token, id: String(row._id) };
}

/** Stores bytes under a chat key of the thread (what the browser PUT to the presigned URL does). */
export async function uploadChat(tenant: ChatTenant, threadId: unknown, fileName: string, body: Buffer, contentType: string): Promise<string> {
  const key = buildChatAttachmentKey({ companyId: tenant.companyId, threadId, fileName });
  await getStorageDriver().putObject({ key, body, contentType });
  return key;
}

export function request(url: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export const ctxOf = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

export async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { item?: Record<string, unknown>; items?: Array<Record<string, unknown>>; pagination?: Record<string, unknown> };
}
