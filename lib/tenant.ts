import mongoose from "mongoose";

/**
 * Tenant helpers (00-GROUND-RULES.md §3). companyId always comes from the authenticated
 * session (or, for public-token / background flows, from the parent record), never from input.
 */

export class TenantContextError extends Error {
  readonly code = "TENANT_CONTEXT_MISSING" as const;

  constructor(message = "Company context missing") {
    super(message);
    this.name = "TenantContextError";
  }
}

type IdLike = string | mongoose.Types.ObjectId;

/** Converts a valid id to an ObjectId; returns null for null/undefined/invalid values. */
export function toObjectId(value: IdLike | null | undefined): mongoose.Types.ObjectId | null {
  if (!value) return null;
  if (value instanceof mongoose.Types.ObjectId) return value;
  const text = String(value);
  if (!/^[a-f0-9]{24}$/i.test(text)) return null;
  return new mongoose.Types.ObjectId(text);
}

/** Returns the companyId as an ObjectId, or throws TenantContextError when it is missing/invalid. */
export function requireCompanyObjectId(companyId: IdLike | null | undefined): mongoose.Types.ObjectId {
  const objectId = toObjectId(companyId);
  if (!objectId) {
    throw new TenantContextError();
  }
  return objectId;
}

export function isTenantContextError(error: unknown): error is TenantContextError {
  return error instanceof TenantContextError;
}
