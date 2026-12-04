/**
 * M09/B1: idempotent catalogue seed (`npm run seed:catalogue`): every ModuleDefinition of lib/modules/catalogue.ts and
 * the starter / pro / business plans. Upsert by key; everything a Super Admin may edit (names, descriptions, prices,
 * visibility, isActive, trial days, quotas, plan modules and limits) is written with $setOnInsert only, so a re-run
 * never overwrites an admin's edit. The only field refreshed on every run is the technical `moduleKeys` mapping (the
 * role-matrix modules a catalogue module covers: code, not configuration). Prices stay null (Super Admin sets them;
 * M11 uses them). Never deletes anything.
 *
 * Usage: npm run seed:catalogue   (prints the target host; refuses a production host unless
 * --i-know-this-is-production, same rule as scripts/migrations/*).
 */
import dotenv from "dotenv";
import mongoose from "mongoose";

import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import { DEFAULT_PLANS, MODULE_CATALOGUE } from "@/lib/modules/catalogue";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export type SeedCatalogueResult = {
  modules: { inserted: number; matched: number };
  plans: { inserted: number; matched: number };
};

export async function seedModulesAndPlans(): Promise<SeedCatalogueResult> {
  const moduleOps = MODULE_CATALOGUE.map((row) => ({
    updateOne: {
      filter: { key: row.key },
      update: {
        $set: { moduleKeys: row.moduleKeys },
        $setOnInsert: {
          key: row.key,
          name: row.name,
          description: row.description,
          category: row.category,
          dependsOn: row.dependsOn,
          visibility: "public",
          allowedCompanyIds: [],
          isActive: true,
          sortOrder: row.sortOrder,
          prices: { monthlyCents: null, yearlyCents: null, currency: "EUR" },
          trialDays: 0,
          quota: { storageGb: null, voiceMinutes: null, videoMinutes: null, aiTranscriptionMinutes: null },
          stripeProductId: null,
          stripePriceIds: { monthly: null, yearly: null },
          priceHistory: [],
        },
      },
      upsert: true,
    },
  }));
  const planOps = DEFAULT_PLANS.map((plan) => ({
    updateOne: {
      filter: { key: plan.key },
      update: {
        $setOnInsert: {
          key: plan.key,
          name: plan.name,
          description: plan.description,
          includedModuleKeys: plan.includedModuleKeys,
          limits: plan.limits,
          prices: { monthlyCents: null, yearlyCents: null, currency: "EUR" },
          trialDays: plan.trialDays,
          visibility: "public",
          allowedCompanyIds: [],
          isActive: true,
          sortOrder: plan.sortOrder,
          highlight: plan.highlight,
          stripeProductId: null,
          stripePriceIds: { monthly: null, yearly: null },
          priceHistory: [],
        },
      },
      upsert: true,
    },
  }));
  const modules = await ModuleDefinition.bulkWrite(moduleOps, { ordered: true });
  const plans = await Plan.bulkWrite(planOps, { ordered: true });
  return {
    modules: { inserted: modules.upsertedCount, matched: modules.matchedCount },
    plans: { inserted: plans.upsertedCount, matched: plans.matchedCount },
  };
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
  const uri = process.env.MONGO_URI || "";
  if (!uri) {
    console.error("[seed-catalogue] MONGO_URI is not set");
    process.exit(1);
  }
  const argv = process.argv.slice(2);
  console.log(`[seed-catalogue] target DB host: ${dbHostOf(uri)}`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error("[seed-catalogue] Refusing to run against a production host. Pass --i-know-this-is-production (human only).");
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    console.log("[seed-catalogue]", JSON.stringify(await seedModulesAndPlans()));
  } finally {
    await mongoose.disconnect();
  }
}

const invokedDirectly = process.argv[1] && /seed-modules-and-plans\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main().catch((error) => {
    console.error("[seed-catalogue] failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
