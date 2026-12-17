/**
 * Client report 17 Dec 2026 (R2): one-off backfill of TimeEntry.costRateSnapshot.
 *
 * Entries logged while the worker had no hourly cost rate kept `costRateSnapshot: null` and counted as 0 € of labour.
 * The readers now fall back to the worker's current `hourlyCostRate` (db/repository/time-entry-rate.ts); this script
 * writes that rate into the snapshots so the stored data says the same thing.
 *
 *   - only entries whose snapshot is null or missing, whose worker (same company) has a numeric hourlyCostRate;
 *   - idempotent: a second run finds nothing to change (the update re-checks `costRateSnapshot: null`);
 *   - DRY RUN by default (counts only); `--apply` is required to write;
 *   - refuses a production host unless --i-know-this-is-production (same guard as scripts/migrations).
 *
 *   npx tsx scripts/backfill-time-entry-cost-rate.ts            # dry run
 *   npx tsx scripts/backfill-time-entry-cost-rate.ts --apply    # write
 */
import dotenv from "dotenv";
import mongoose from "mongoose";

import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

const NAME = "backfill-time-entry-cost-rate";

export type BackfillResult = {
  apply: boolean;
  /** Entries without a snapshot. */
  scanned: number;
  /** Entries whose worker has a rate (updated with --apply, would be updated otherwise). */
  updated: number;
  /** Entries left as they are: the worker still has no hourly cost rate. */
  withoutRate: number;
  perUser: Array<{ companyId: string; userId: string; rate: number; entries: number }>;
};

type Group = { _id: { c: mongoose.Types.ObjectId; u: mongoose.Types.ObjectId }; count: number };

export async function runTimeEntryCostRateBackfill(options: { apply: boolean }): Promise<BackfillResult> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  const missing = { $or: [{ costRateSnapshot: null }, { costRateSnapshot: { $exists: false } }] };
  const groups = await db
    .collection("timeentries")
    .aggregate<Group>([{ $match: missing }, { $group: { _id: { c: "$companyId", u: "$userId" }, count: { $sum: 1 } } }])
    .toArray();

  const result: BackfillResult = { apply: options.apply, scanned: 0, updated: 0, withoutRate: 0, perUser: [] };
  for (const group of groups) {
    result.scanned += group.count;
    const user = await db
      .collection("users")
      .findOne<{ hourlyCostRate?: unknown }>({ _id: group._id.u, companyId: group._id.c }, { projection: { hourlyCostRate: 1 } });
    const rate = user?.hourlyCostRate;
    if (typeof rate !== "number" || !Number.isFinite(rate)) {
      result.withoutRate += group.count;
      continue;
    }
    let entries = group.count;
    if (options.apply) {
      const write = await db
        .collection("timeentries")
        .updateMany({ companyId: group._id.c, userId: group._id.u, ...missing }, { $set: { costRateSnapshot: rate } });
      entries = write.modifiedCount;
    }
    result.updated += entries;
    result.perUser.push({ companyId: String(group._id.c), userId: String(group._id.u), rate, entries });
  }
  return result;
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
  const argv = process.argv.slice(2);
  const uri = process.env.MONGO_URI || "";
  if (!uri) {
    console.error("MONGO_URI is not set in .env or .env.local");
    process.exit(1);
  }
  const apply = argv.includes("--apply");
  const host = dbHostOf(uri);
  console.log(`[${NAME}] target DB host: ${host} · mode: ${apply ? "apply" : "dry-run"}`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error(`[${NAME}] Refusing to run against a production host (${host}); pass --i-know-this-is-production after a backup.`);
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const result = await runTimeEntryCostRateBackfill({ apply });
    for (const row of result.perUser) {
      console.log(`  company ${row.companyId} · user ${row.userId} · ${row.rate} €/h · ${row.entries} entr${row.entries === 1 ? "y" : "ies"}`);
    }
    console.log(
      `[${NAME}] without snapshot: ${result.scanned} · ${apply ? "updated" : "would update"}: ${result.updated} · worker still without rate: ${result.withoutRate}`
    );
    if (!apply) console.log(`[${NAME}] Dry run: nothing was written. Re-run with --apply to write.`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error(`[${NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /backfill-time-entry-cost-rate\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
