import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Counter from "@/db/models/Counter";

type IdLike = string | mongoose.Types.ObjectId;

function toCompanyObjectId(companyId: IdLike): mongoose.Types.ObjectId {
  if (companyId instanceof mongoose.Types.ObjectId) return companyId;
  if (!mongoose.Types.ObjectId.isValid(companyId)) {
    throw new Error("Invalid companyId for counter");
  }
  return new mongoose.Types.ObjectId(companyId);
}

function assertKey(key: string): string {
  const trimmed = String(key || "").trim();
  if (!trimmed) throw new Error("Counter key is required");
  return trimmed;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: unknown })?.code === 11000;
}

/**
 * Atomically increments and returns the next value of a per-company sequence (first call → 1).
 * Safe under concurrency: a single findOneAndUpdate with $inc. Upsert races on the very first
 * allocation surface as a duplicate-key error and are retried once (the document then exists).
 */
export async function nextSequence(params: {
  companyId: IdLike;
  key: string;
  /** M07: allocate inside a transaction, so an aborted issue gives the number back (no gap in a legal series). */
  session?: mongoose.ClientSession | null;
}): Promise<number> {
  await ConnectDb();
  const filter = { companyId: toCompanyObjectId(params.companyId), key: assertKey(params.key) };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const doc = await Counter.findOneAndUpdate(
        filter,
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, ...(params.session ? { session: params.session } : {}) }
      ).lean<{ seq: number } | null>();
      if (!doc) throw new Error("Counter allocation failed");
      return doc.seq;
    } catch (error) {
      if (!isDuplicateKeyError(error) || attempt === 2) throw error;
    }
  }
  throw new Error("Counter allocation failed");
}

/** Current value of a sequence without consuming it (0 when it was never used). */
export async function peekSequence(params: { companyId: IdLike; key: string }): Promise<number> {
  await ConnectDb();
  const doc = await Counter.findOne({ companyId: toCompanyObjectId(params.companyId), key: assertKey(params.key) })
    .select("seq")
    .lean<{ seq?: number } | null>();
  return doc?.seq ?? 0;
}

/**
 * Raises a sequence to at least `value` ($max: never decreases). Used by migrations to seed
 * counters from existing numbers. Returns the resulting value.
 */
export async function ensureSequenceAtLeast(params: { companyId: IdLike; key: string; value: number }): Promise<number> {
  await ConnectDb();
  const value = Math.max(0, Math.floor(Number(params.value) || 0));
  const filter = { companyId: toCompanyObjectId(params.companyId), key: assertKey(params.key) };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const doc = await Counter.findOneAndUpdate(
        filter,
        { $max: { seq: value } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      ).lean<{ seq: number } | null>();
      return doc?.seq ?? value;
    } catch (error) {
      if (!isDuplicateKeyError(error) || attempt === 2) throw error;
    }
  }
  return value;
}
