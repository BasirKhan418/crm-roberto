/**
 * One account per email, several companies (run once, AFTER the release that contains db/models/Account.ts is live):
 *
 *   1. one Account per email, with the login its User row held (password hash, verification, lock-out). The app also
 *      does it by itself at the next sign-in, so nobody is signed out or has to choose a new password;
 *   2. drops the former indexes that allowed an email in one company only (users.email_1) and a browser in one
 *      membership only (push subscriptions), and builds the new ones. Until then, inviting an email that already
 *      belongs to another company is refused.
 *
 * No User row is changed. Dry run by default; --apply writes. Safe to run again.
 * Going back to an older release re-creates users.email_1 only while no email is in two companies.
 *
 *   npx tsx scripts/migrations/20261208-accounts.ts [--apply] [--i-know-this-is-production]
 */
import dotenv from "dotenv";
import mongoose from "mongoose";

import Account from "@/db/models/Account";
import PushSubscription from "@/db/models/PushSubscription";
import User from "@/db/models/User";
import { ensureAccount } from "@/db/repository/accounts";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "accounts";

const RELEASED_EMAIL = /@released\.robyhub\.invalid$/;

export type AccountsReport = { emails: number; accountsCreated: number; indexesDropped: string[]; notLowercase: string[] };

/** Unique indexes of the one-company-per-email model, found by their keys (names may differ between databases). */
async function formerIndexes(model: mongoose.Model<never>, key: string): Promise<string[]> {
  const indexes = await model.collection.indexes().catch((error: { codeName?: string }) => {
    if (error.codeName === "NamespaceNotFound") return [];
    throw error;
  });
  return indexes.filter((index) => index.unique && Object.keys(index.key).join() === key).map((index) => String(index.name));
}

export async function migrateAccounts(options: { apply: boolean }): Promise<AccountsReport> {
  const emails = (await User.distinct("email")).filter((email): email is string => typeof email === "string" && !RELEASED_EMAIL.test(email));
  const known = new Set((await Account.distinct("email")) as string[]);
  const missing = emails.filter((email) => !known.has(email));
  if (options.apply) for (const email of missing) await ensureAccount(email);

  const indexesDropped: string[] = [];
  for (const [model, key] of [[User, "email"], [PushSubscription, "endpoint"]] as const) {
    const former = await formerIndexes(model as unknown as mongoose.Model<never>, key);
    // The new index first: an email or a browser is never without its uniqueness rule.
    if (options.apply) await model.createIndexes();
    for (const name of former) {
      if (options.apply) await model.collection.dropIndex(name);
      indexesDropped.push(`${model.collection.collectionName}.${name}`);
    }
  }
  return { emails: emails.length, accountsCreated: missing.length, indexesDropped, notLowercase: emails.filter((email) => email !== email.trim().toLowerCase()) };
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
  const host = dbHostOf(uri);
  const apply = argv.includes("--apply");
  console.log(`[${MIGRATION_NAME}] target DB host: ${host} · mode: ${apply ? "apply" : "dry-run"}`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error(`[${MIGRATION_NAME}] Refusing to run against a production host (${host}) without --i-know-this-is-production.`);
    process.exit(1);
  }
  // A dry run must not build the new indexes either.
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  try {
    const report = await migrateAccounts({ apply });
    console.log(`  emails: ${report.emails} · accounts ${apply ? "created" : "to create"}: ${report.accountsCreated}`);
    console.log(`  indexes ${apply ? "dropped" : "to drop"}: ${report.indexesDropped.join(", ") || "none"}`);
    if (report.notLowercase.length) console.warn(`  ${report.notLowercase.length} email(s) not in lower case: these people cannot sign in until corrected.`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error(`[${MIGRATION_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /20261208-accounts\.ts$/.test(process.argv[1]);
if (invokedDirectly) void main();
