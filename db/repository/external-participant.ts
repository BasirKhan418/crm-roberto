/**
 * M06/B6: external participants (customer, supplier, architect, subcontractor) of a project, invited by magic link.
 * - companyId always comes from the session (internal routes) or from the participant record (public routes).
 * - The raw token is generated here, hashed (SHA-256 hex) for storage and returned ONCE to the caller (create /
 *   renew) for the invitation email and the "copy link" button; it is never stored or listed.
 * - clientId / supplierId must belong to the company (legacy models: scopedFilter); another company's → 400.
 * - Responses never contain tokenHash.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import Project from "@/db/models/Project";
import Supplier from "@/db/models/Supplier";
import { recordAuditLog } from "@/db/repository/audit";
import { findContactByEmail } from "@/db/repository/contact";
import { emitActivityChanged } from "@/lib/activity-events";
import { LAST_SEEN_THROTTLE_MS } from "@/lib/chat/constants";
import {
  externalParticipantStatus,
  externalTokenExpiresAt,
  generateExternalToken,
  hashExternalToken,
  isExternalTokenShape,
  type ExternalParticipantStatus,
} from "@/lib/chat/token";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { resolvedFeatureFlagsOf } from "@/lib/modules/entitlements";
import { createI18nKey } from "@/lib/i18n/messages";
import type { ExternalParticipantRole } from "@/lib/media/constants";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import type { CreateParticipantInput, ParticipantListQuery, UpdateParticipantInput } from "@/validators/project-chat.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;

export type Failure = { success: false; status: number; message: string; field?: string };
export type Result<T> = { success: true; data: T } | Failure;

const oid = (value: IdLike) => (value instanceof mongoose.Types.ObjectId ? value : new mongoose.Types.ObjectId(String(value)));
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

export type ParticipantPermissions = { canPost: boolean; canUpload: boolean; canSeeSharedMedia: boolean };

export type ParticipantRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  role: ExternalParticipantRole;
  name: string;
  email: string;
  phone?: string | null;
  clientId?: ObjectIdT | null;
  supplierId?: ObjectIdT | null;
  tokenHash: string;
  tokenExpiresAt: Date;
  revokedAt?: Date | null;
  lastSeenAt?: Date | null;
  lastEmailedAt?: Date | null;
  permissions?: Partial<ParticipantPermissions> | null;
  invitedBy: ObjectIdT;
  createdAt?: Date;
  updatedAt?: Date;
};

export type ParticipantView = {
  _id: string;
  projectId: string;
  role: ExternalParticipantRole;
  name: string;
  email: string;
  phone: string | null;
  clientId: string | null;
  supplierId: string | null;
  permissions: ParticipantPermissions;
  status: ExternalParticipantStatus;
  tokenExpiresAt: string;
  revokedAt: string | null;
  lastSeenAt: string | null;
  invitedBy: string;
  createdAt: string | null;
  updatedAt: string | null;
};

export function participantPermissions(row: Pick<ParticipantRow, "permissions">): ParticipantPermissions {
  return {
    canPost: row.permissions?.canPost !== false,
    canUpload: row.permissions?.canUpload !== false,
    canSeeSharedMedia: row.permissions?.canSeeSharedMedia !== false,
  };
}

const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);

export function serializeParticipant(row: ParticipantRow, now: Date = new Date()): ParticipantView {
  return {
    _id: String(row._id),
    projectId: String(row.projectId),
    role: row.role,
    name: row.name,
    email: row.email,
    phone: row.phone ?? null,
    clientId: row.clientId ? String(row.clientId) : null,
    supplierId: row.supplierId ? String(row.supplierId) : null,
    permissions: participantPermissions(row),
    status: externalParticipantStatus(row, now),
    tokenExpiresAt: new Date(row.tokenExpiresAt).toISOString(),
    revokedAt: iso(row.revokedAt),
    lastSeenAt: iso(row.lastSeenAt),
    invitedBy: String(row.invitedBy),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

const PARTICIPANT_FIELDS = "_id companyId projectId role name email phone clientId supplierId tokenHash tokenExpiresAt revokedAt lastSeenAt lastEmailedAt permissions invitedBy createdAt updatedAt";

async function audit(params: { companyId: ObjectIdT; projectId: ObjectIdT; participantId: ObjectIdT; actorId: string; action: "created" | "updated" | "revoked"; oldValue?: unknown; newValue?: unknown; ipAddress?: string | null }) {
  // AuditLog has no participant entity type (enum owned elsewhere): the entry is filed on the project, fieldName
  // "externalParticipant:<id>" (M06/B6 decision, see the report).
  await recordAuditLog({
    entityType: "project",
    entityId: String(params.projectId),
    companyId: String(params.companyId),
    action: params.action,
    performedBy: params.actorId,
    fieldName: `externalParticipant:${String(params.participantId)}`,
    oldValue: params.oldValue ?? null,
    newValue: params.newValue ?? null,
    ipAddress: params.ipAddress ?? null,
  });
}

// ── internal API ─────────────────────────────────────────────────────────────

export async function listParticipants(params: { companyId: IdLike; projectId: IdLike; query: ParticipantListQuery }): Promise<{ items: ParticipantView[]; pagination: { page: number; limit: number; total: number; totalPages: number } }> {
  await ConnectDb();
  const filter = { companyId: oid(params.companyId), projectId: oid(params.projectId) };
  const { page, limit } = params.query;
  const [rows, total] = await Promise.all([
    ExternalParticipant.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).select(PARTICIPANT_FIELDS).lean<ParticipantRow[]>(),
    ExternalParticipant.countDocuments(filter),
  ]);
  const now = new Date();
  return { items: rows.map((row) => serializeParticipant(row, now)), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export async function findParticipant(params: { companyId: IdLike; projectId: IdLike; participantId: string }): Promise<ParticipantRow | null> {
  if (!isId(params.participantId)) return null;
  await ConnectDb();
  return ExternalParticipant.findOne({ _id: oid(params.participantId), companyId: oid(params.companyId), projectId: oid(params.projectId) })
    .select(PARTICIPANT_FIELDS)
    .lean<ParticipantRow | null>();
}

export async function createParticipant(params: {
  companyId: IdLike;
  projectId: IdLike;
  tenant: TenantScope;
  actorId: string;
  input: CreateParticipantInput;
  ipAddress?: string | null;
  now?: Date;
}): Promise<Result<{ participant: ParticipantRow; token: string }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const input = params.input;
  if (input.clientId && !(await Client.exists(scopedFilter(params.tenant, "user", { _id: oid(input.clientId) })))) {
    return fail(400, "projectChat.errors.invalidClient", "clientId");
  }
  if (input.supplierId && !(await Supplier.exists(scopedFilter(params.tenant, "user", { _id: oid(input.supplierId) })))) {
    return fail(400, "projectChat.errors.invalidSupplier", "supplierId");
  }
  // Client list 23 Dec 2026 §9: one person, one access per project; a lost or expired link is renewed, not doubled.
  if (await ExternalParticipant.exists({ companyId, projectId, email: input.email, revokedAt: null })) {
    return fail(409, "projectChat.errors.participantExists", "email");
  }
  // The person is already in the contacts: the access is linked to that record (only when there is no doubt which).
  const known = input.clientId || input.supplierId ? null : await findContactByEmail({ scope: params.tenant, email: input.email });
  const now = params.now ?? new Date();
  const token = generateExternalToken();
  const created = (
    await ExternalParticipant.create({
      companyId,
      projectId,
      role: input.role,
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      clientId: input.clientId ? oid(input.clientId) : (known?.clientId ?? null),
      supplierId: input.supplierId ? oid(input.supplierId) : (known?.supplierId ?? null),
      tokenHash: hashExternalToken(token),
      tokenExpiresAt: externalTokenExpiresAt(now),
      revokedAt: null,
      lastSeenAt: null,
      lastEmailedAt: null,
      permissions: participantPermissions({ permissions: input.permissions ?? null }),
      invitedBy: oid(params.actorId),
    })
  ).toObject() as ParticipantRow;
  await audit({
    companyId,
    projectId,
    participantId: created._id,
    actorId: params.actorId,
    action: "created",
    newValue: { role: created.role, name: created.name, email: created.email, permissions: participantPermissions(created) },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actorId, type: "created" });
  return { success: true, data: { participant: created, token } };
}

export async function updateParticipantPermissions(params: {
  companyId: IdLike;
  projectId: IdLike;
  participantId: string;
  actorId: string;
  input: UpdateParticipantInput;
  ipAddress?: string | null;
}): Promise<Result<ParticipantRow>> {
  const existing = await findParticipant(params);
  if (!existing) return fail(404, "projectChat.errors.participantNotFound");
  const before = participantPermissions(existing);
  const next = { ...before, ...Object.fromEntries(Object.entries(params.input.permissions).filter(([, value]) => typeof value === "boolean")) } as ParticipantPermissions;
  const updated = await ExternalParticipant.findOneAndUpdate(
    { _id: existing._id, companyId: existing.companyId },
    { $set: { "permissions.canPost": next.canPost, "permissions.canUpload": next.canUpload, "permissions.canSeeSharedMedia": next.canSeeSharedMedia } },
    { returnDocument: "after" }
  )
    .select(PARTICIPANT_FIELDS)
    .lean<ParticipantRow | null>();
  if (!updated) return fail(404, "projectChat.errors.participantNotFound");
  await audit({ companyId: existing.companyId, projectId: existing.projectId, participantId: existing._id, actorId: params.actorId, action: "updated", oldValue: before, newValue: next, ipAddress: params.ipAddress });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: updated };
}

/** Revokes the link at once (every public route answers 404 from now on). Already revoked → 409. */
export async function revokeParticipant(params: { companyId: IdLike; projectId: IdLike; participantId: string; actorId: string; ipAddress?: string | null; now?: Date }): Promise<Result<ParticipantRow>> {
  const existing = await findParticipant(params);
  if (!existing) return fail(404, "projectChat.errors.participantNotFound");
  const now = params.now ?? new Date();
  const updated = await ExternalParticipant.findOneAndUpdate({ _id: existing._id, companyId: existing.companyId, revokedAt: null }, { $set: { revokedAt: now } }, { returnDocument: "after" })
    .select(PARTICIPANT_FIELDS)
    .lean<ParticipantRow | null>();
  if (!updated) return fail(409, "projectChat.errors.participantAlreadyRevoked");
  await audit({ companyId: existing.companyId, projectId: existing.projectId, participantId: existing._id, actorId: params.actorId, action: "revoked", newValue: { revokedAt: now.toISOString() }, ipAddress: params.ipAddress });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: updated };
}

/**
 * New token + 90 more days; the old token stops working immediately (its hash is replaced). A revoked participant is
 * re-enabled by an explicit renew (the manager re-invites them). Returns the new raw token once.
 */
export async function renewParticipant(params: { companyId: IdLike; projectId: IdLike; participantId: string; actorId: string; ipAddress?: string | null; now?: Date }): Promise<Result<{ participant: ParticipantRow; token: string }>> {
  const existing = await findParticipant(params);
  if (!existing) return fail(404, "projectChat.errors.participantNotFound");
  const now = params.now ?? new Date();
  const token = generateExternalToken();
  const updated = await ExternalParticipant.findOneAndUpdate(
    { _id: existing._id, companyId: existing.companyId, tokenHash: existing.tokenHash },
    { $set: { tokenHash: hashExternalToken(token), tokenExpiresAt: externalTokenExpiresAt(now), revokedAt: null } },
    { returnDocument: "after" }
  )
    .select(PARTICIPANT_FIELDS)
    .lean<ParticipantRow | null>();
  // A concurrent renew replaced the hash first: this one must not hand out a token that is not stored.
  if (!updated) return fail(409, "projectChat.errors.participantChanged");
  await audit({
    companyId: existing.companyId,
    projectId: existing.projectId,
    participantId: existing._id,
    actorId: params.actorId,
    action: "updated",
    oldValue: { tokenExpiresAt: new Date(existing.tokenExpiresAt).toISOString(), revokedAt: iso(existing.revokedAt) },
    newValue: { tokenExpiresAt: new Date(updated.tokenExpiresAt).toISOString(), revokedAt: null, renewed: true },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: { participant: updated, token } };
}

// ── public API (company resolved ONLY from the participant record) ──────────

export type ExternalContext = {
  participant: ParticipantRow;
  company: { _id: ObjectIdT; name: string; ownerUserId: ObjectIdT | null; featureFlags: CompanyFeatureFlags };
  project: { _id: ObjectIdT; companyId: ObjectIdT; name: string; number: string; siteAddress?: { city?: string | null } | null; supervisorId?: ObjectIdT | null; teamUserIds?: ObjectIdT[] };
};

/**
 * Token → active participant + its company + project, or null (unknown / malformed / revoked / expired token,
 * suspended or deleted company, construction switched off, deleted project). Lookup by SHA-256 hash only.
 */
export async function resolveExternalToken(token: string, now: Date = new Date()): Promise<ExternalContext | null> {
  if (!isExternalTokenShape(token)) return null;
  await ConnectDb();
  const participant = await ExternalParticipant.findOne({ tokenHash: hashExternalToken(token) }).select(PARTICIPANT_FIELDS).lean<ParticipantRow | null>();
  if (!participant || externalParticipantStatus(participant, now) !== "active") return null;
  const company = await Company.findOne({ _id: participant.companyId })
    .select("name status deletedAt featureFlags ownerUserId")
    .lean<{ _id: ObjectIdT; name?: string; status?: string; deletedAt?: Date | null; featureFlags?: Partial<CompanyFeatureFlags>; ownerUserId?: ObjectIdT | null } | null>();
  if (!company || company.deletedAt || (company.status ?? "active") !== "active") return null;
  // M09-D12: construction from the entitlements (legacy flags when the company has no subscription).
  const resolved = await resolvedFeatureFlagsOf(company);
  if (!resolved || resolved.suspended) return null;
  const featureFlags = resolved.featureFlags;
  if (!featureFlags.construction) return null;
  const project = await Project.findOne({ _id: participant.projectId, companyId: participant.companyId, deletedAt: null })
    .select("_id companyId name number siteAddress.city supervisorId teamUserIds")
    .lean<ExternalContext["project"] | null>();
  if (!project) return null;
  return { participant, company: { _id: company._id, name: company.name ?? "", ownerUserId: company.ownerUserId ?? null, featureFlags }, project };
}

/** lastSeenAt is written at most once per 5 minutes (conditional update, no write when recent). */
export async function touchParticipantLastSeen(participant: Pick<ParticipantRow, "_id" | "companyId">, now: Date = new Date()): Promise<boolean> {
  const threshold = new Date(now.getTime() - LAST_SEEN_THROTTLE_MS);
  const result = await ExternalParticipant.updateOne(
    { _id: participant._id, companyId: participant.companyId, $or: [{ lastSeenAt: null }, { lastSeenAt: { $lte: threshold } }] },
    { $set: { lastSeenAt: now } }
  );
  return result.modifiedCount === 1;
}
