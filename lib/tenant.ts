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

/**
 * The tenant scope of a request or job: the company plus (only for the legacy transition
 * fallback) the ids of its members. Built by authorizeCompanyRoute/authorizeSelfRoute (`auth.tenant`)
 * or by loadTenantScope() in lib/company-scope.ts for public-token and background flows.
 */
export type TenantScope = {
  companyId: mongoose.Types.ObjectId;
  /** Company members; only used to match legacy records that have no companyId yet. */
  companyUserIds: mongoose.Types.ObjectId[];
};

/**
 * LEGACY_SCOPE_FALLBACK=true keeps legacy records without companyId (not yet migrated) visible to
 * their owner's company. Production keeps it "true" until the M01 migration report is verified;
 * M10 switches it to "false". Unset/any other value = strict companyId filtering.
 */
export function isLegacyScopeFallbackEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LEGACY_SCOPE_FALLBACK === "true";
}

/**
 * Company filter for legacy models (00-GROUND-RULES §3).
 * Strict: `{ companyId }`. Fallback (LEGACY_SCOPE_FALLBACK=true):
 * `{ $or: [{ companyId }, { companyId: null, [ownerField]: { $in: companyUserIds } }] }`.
 * When combining with other conditions that may contain `$or`, use scopedFilter().
 */
export function companyScopeFilter(params: {
  companyId: mongoose.Types.ObjectId;
  companyUserIds: mongoose.Types.ObjectId[];
  ownerField: string;
}): Record<string, unknown> {
  if (!isLegacyScopeFallbackEnabled()) {
    return { companyId: params.companyId };
  }
  return {
    $or: [
      { companyId: params.companyId },
      { companyId: null, [params.ownerField]: { $in: params.companyUserIds } },
    ],
  };
}

/**
 * companyScopeFilter(scope, ownerField) combined with `extra` conditions. If `extra` uses a key the
 * scope filter also uses (e.g. a search `$or`), both are wrapped in `$and` so neither overwrites
 * the other. Build `extra` completely BEFORE calling this.
 */
export function scopedFilter(
  scope: TenantScope,
  ownerField: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  const base = companyScopeFilter({ ...scope, ownerField });
  const collides = Object.keys(extra).some((key) => key in base);
  return collides ? { $and: [base, extra] } : { ...base, ...extra };
}
