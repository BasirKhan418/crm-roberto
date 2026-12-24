/**
 * Client report 24 Dec 2026 P1-09 / P1-10 — recalculates the stock and the costs written before the fix. PROPOSAL: the
 * dry run (default) only lists what it would change; the client decides before anything is written.
 *
 * What was wrong in the data:
 *   - goods delivered on site by a supplier (« Livrer à : chantier ») were added to the DEPOT and reserved there;
 *   - what a site gave back to the depot (loading slip « retour ») was stored without its price, so its cost stayed on
 *     the project.
 * What it does, material by material (all or nothing for one material, in one transaction):
 *   - the receipts of site orders become « site_receipt » (the depot no longer counts them), their automatic
 *     reservation is released, the need of the site shows them as delivered on site;
 *   - the returns without a price get the price the project paid (last loads first) and their origin;
 *   - the stock of the material is recalculated from its movements.
 * What it NEVER does alone (listed under « byHand »): a material whose depot stock would become negative or smaller
 * than its reservations, or with goods used from the depot for the same site after the delivery (nobody but the
 * company knows where they really came from); orders without a place of delivery. Garages are left out (their orders
 * are delivered to the workshop). Invoices, expenses, orders and signed documents are never touched.
 *
 * Safety protocol (same as the other migrations): target host printed, production refused without
 * --i-know-this-is-production (human only), dry run by default, --apply needs --backup-path <existing path>, idempotent,
 * JSON report in exports/migrations, --rollback <report.json> undoes an apply (a material moved since is skipped).
 *
 *   npm run migrate:site-deliveries                                  # dry run
 *   npm run migrate:site-deliveries -- --apply --backup-path <dir>   # write
 *   npm run migrate:site-deliveries -- --rollback <report.json>      # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import type { MaterialRequirementStatus } from "@/lib/materials/constants";
import { deriveRequirementStatus } from "@/lib/materials/ledger-rules";
import { remainingLayers, takeFromLayers, type CostLayer } from "@/lib/materials/project-flow";
import { roundQty } from "@/lib/money";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "site-deliveries";
const LOADING_SLIP_KEY = /^loading-slip:/;
const RELEASE_KEY = `${MIGRATION_NAME}:release:`;

type ObjectIdT = mongoose.Types.ObjectId;
const oid = (value: string) => new mongoose.Types.ObjectId(value);

type Mode = "dry-run" | "apply" | "rollback";
type Stock = { onHand: number; reserved: number };
type NeedState = { id: string; reservedQty: number; siteQty: number; status: string };
type Change = {
  companyId: string;
  materialId: string;
  material: string;
  unit: string;
  before: Stock;
  after: Stock;
  /** Receipts turned into deliveries on site. */
  receipts: Array<{ id: string; projectId: string; quantity: number }>;
  releases: Array<{ requirementId: string; projectId: string; quantity: number }>;
  returns: Array<{ id: string; projectId: string; quantity: number; unitCost: number }>;
  needsBefore: NeedState[];
  needsAfter: NeedState[];
};
type ByHand = { companyId: string; materialId?: string; material?: string; purchaseOrder?: string; reason: string };
export type SiteDeliveriesReport = { migration: string; mode: Mode; dbHost: string; at: string; changes: Change[]; byHand: ByHand[]; message: string };

type MovementRow = {
  _id: ObjectIdT;
  type: string;
  quantity: number;
  projectId?: ObjectIdT | null;
  requirementId?: ObjectIdT | null;
  purchaseOrderId?: ObjectIdT | null;
  unitCostExclTax?: number | null;
  origin?: string | null;
  idempotencyKey?: string | null;
  fromReservedQty?: number;
  occurredAt: Date;
  performedBy: ObjectIdT;
};
type NeedRow = { _id: ObjectIdT; requiredQty: number; reservedQty?: number; orderedQty?: number; receivedQty?: number; consumedQty?: number; siteQty?: number; status: MaterialRequirementStatus };

/** The caches of a material from its movements (lib/materials/stock-ledger.ts recomputeStock). */
function replay(rows: readonly MovementRow[]): Stock {
  const sum = (types: string[], value: (row: MovementRow) => number = (row) => row.quantity) => rows.filter((row) => types.includes(row.type)).reduce((total, row) => total + value(row), 0);
  return {
    onHand: roundQty(sum(["receipt", "return", "adjustment"]) - sum(["consumption"])),
    reserved: roundQty(sum(["reservation"]) - sum(["release"]) - sum(["consumption"], (row) => row.fromReservedQty ?? 0)),
  };
}

const layerOf = (row: MovementRow): CostLayer => ({ unitCost: typeof row.unitCostExclTax === "number" ? row.unitCostExclTax : null, quantity: row.quantity, at: new Date(row.occurredAt).getTime() });

/** The price each old return should carry: what the project paid for what it had loaded, last loads first. */
function pricedReturns(rows: readonly MovementRow[]): Array<{ id: string; projectId: string; quantity: number; unitCost: number }> {
  const priced: Array<{ id: string; projectId: string; quantity: number; unitCost: number }> = [];
  const projects = new Set(rows.filter((row) => row.type === "return" && row.projectId).map((row) => String(row.projectId)));
  for (const projectId of projects) {
    const own = rows.filter((row) => String(row.projectId ?? "") === projectId && LOADING_SLIP_KEY.test(row.idempotencyKey ?? ""));
    const done: CostLayer[] = [];
    for (const back of own.filter((row) => row.type === "return" && row.origin !== "site")) {
      const loads = own.filter((row) => row.type === "consumption" && row.occurredAt <= back.occurredAt).map(layerOf);
      if (typeof back.unitCostExclTax === "number") {
        done.push(layerOf(back));
        continue;
      }
      const taken = takeFromLayers(remainingLayers(loads, done), back.quantity);
      // Every part needs a known price: a load without one had no cost, so there is nothing to give back for it.
      const total = taken.reduce((sum, layer) => sum + layer.quantity * (layer.unitCost ?? 0), 0);
      if (total <= 0) continue;
      const unitCost = Math.round((total / back.quantity) * 10_000) / 10_000;
      done.push({ unitCost: null, quantity: back.quantity, at: new Date(back.occurredAt).getTime() });
      priced.push({ id: String(back._id), projectId, quantity: back.quantity, unitCost });
    }
  }
  return priced;
}

/** The change of one material, « byHand » when a person has to decide, null when there is nothing to do. */
async function planMaterial(companyId: ObjectIdT, material: { _id: ObjectIdT; name: string; unit?: string; stockOnHand?: number; stockReserved?: number }, siteOrders: ReadonlySet<string>): Promise<Change | { byHand: string } | null> {
  const rows = await StockMovement.find({ companyId, materialId: material._id }).sort({ occurredAt: 1, _id: 1 }).lean<MovementRow[]>();
  const receipts = rows.filter((row) => row.type === "receipt" && row.projectId && row.purchaseOrderId && siteOrders.has(String(row.purchaseOrderId)));
  const returns = pricedReturns(rows);
  if (receipts.length === 0 && returns.length === 0) return null;

  for (const receipt of receipts) {
    const usedAfter = rows.some((row) => row.type === "consumption" && String(row.projectId ?? "") === String(receipt.projectId) && row.occurredAt >= receipt.occurredAt && !LOADING_SLIP_KEY.test(row.idempotencyKey ?? ""));
    if (usedAfter) return { byHand: "used from the depot for the same site after the delivery on site: where the goods came from has to be checked" };
  }

  const needIds = [...new Set(receipts.map((row) => String(row.requirementId ?? "")).filter(Boolean))];
  const needs = needIds.length ? await MaterialRequirement.find({ _id: { $in: needIds.map(oid) }, companyId }).lean<NeedRow[]>() : [];
  const needById = new Map(needs.map((need) => [String(need._id), { ...need, reservedQty: need.reservedQty ?? 0, siteQty: need.siteQty ?? 0 }]));
  const releases: Change["releases"] = [];
  for (const receipt of receipts) {
    const need = receipt.requirementId ? needById.get(String(receipt.requirementId)) : undefined;
    if (!need || need.status === "cancelled") continue;
    const reserved = rows.find((row) => row.type === "reservation" && row.idempotencyKey === `${receipt.idempotencyKey ?? ""}:reserve`);
    const quantity = roundQty(Math.min(reserved?.quantity ?? 0, need.reservedQty));
    if (quantity > 0) {
      releases.push({ requirementId: String(need._id), projectId: String(receipt.projectId), quantity });
      need.reservedQty = roundQty(need.reservedQty - quantity);
    }
    need.siteQty = roundQty(need.siteQty + receipt.quantity);
  }
  const before = { onHand: material.stockOnHand ?? 0, reserved: material.stockReserved ?? 0 };
  const converted = new Set(receipts.map((row) => String(row._id)));
  const next = replay(rows.map((row) => (converted.has(String(row._id)) ? { ...row, type: "site_receipt" } : row)));
  const after = { onHand: next.onHand, reserved: roundQty(next.reserved - releases.reduce((sum, row) => sum + row.quantity, 0)) };
  if (receipts.length > 0 && after.onHand < 0) return { byHand: `the depot stock would become negative (${after.onHand})` };
  if (receipts.length > 0 && after.reserved > after.onHand) return { byHand: `the reservations (${after.reserved}) would exceed the depot stock (${after.onHand})` };

  return {
    companyId: String(companyId),
    materialId: String(material._id),
    material: material.name,
    unit: material.unit ?? "",
    before,
    after: receipts.length > 0 ? after : before,
    receipts: receipts.map((row) => ({ id: String(row._id), projectId: String(row.projectId), quantity: row.quantity })),
    releases,
    returns,
    needsBefore: needs.map((need) => ({ id: String(need._id), reservedQty: need.reservedQty ?? 0, siteQty: need.siteQty ?? 0, status: need.status })),
    needsAfter: [...needById.values()].map((need) => ({
      id: String(need._id),
      reservedQty: need.reservedQty,
      siteQty: need.siteQty,
      status: deriveRequirementStatus({ requiredQty: need.requiredQty, reservedQty: need.reservedQty, orderedQty: need.orderedQty ?? 0, receivedQty: need.receivedQty ?? 0, consumedQty: need.consumedQty ?? 0, siteQty: need.siteQty, status: need.status }),
    })),
  };
}

async function transaction(work: (session: mongoose.ClientSession) => Promise<void>) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

async function applyChange(change: Change): Promise<void> {
  const companyId = oid(change.companyId);
  const materialId = oid(change.materialId);
  await transaction(async (session) => {
    // Nothing moved since the plan was made.
    const locked = await Material.updateOne(
      { _id: materialId, companyId, stockOnHand: change.before.onHand, stockReserved: change.before.reserved },
      { $set: { stockOnHand: change.after.onHand, stockReserved: change.after.reserved } },
      { session },
    );
    if (locked.matchedCount !== 1) throw new Error(`stock of ${change.material} changed during the run`);
    // The ledger is append-only for the application; this correction goes through the collection on purpose.
    for (const row of change.receipts) await StockMovement.collection.updateOne({ _id: oid(row.id), companyId, type: "receipt" }, { $set: { type: "site_receipt" } }, { session });
    for (const row of change.returns) await StockMovement.collection.updateOne({ _id: oid(row.id), companyId, type: "return", unitCostExclTax: null }, { $set: { unitCostExclTax: row.unitCost, origin: "depot" } }, { session });
    const author = change.receipts.length ? await StockMovement.findOne({ _id: oid(change.receipts[0].id), companyId }).select("performedBy").session(session).lean<{ performedBy: ObjectIdT } | null>() : null;
    for (const [index, row] of change.releases.entries()) {
      await StockMovement.create(
        [{ companyId, materialId, type: "release", quantity: row.quantity, projectId: oid(row.projectId), requirementId: oid(row.requirementId), note: "Recalcul du 24/12/2026 : livré sur le chantier", performedBy: author!.performedBy, idempotencyKey: `${RELEASE_KEY}${change.materialId}:${index}` }],
        { session },
      );
    }
    for (const need of change.needsAfter) await MaterialRequirement.updateOne({ _id: oid(need.id), companyId }, { $set: { reservedQty: need.reservedQty, siteQty: need.siteQty, status: need.status } }, { session });
  });
}

async function undoChange(change: Change): Promise<boolean> {
  const companyId = oid(change.companyId);
  const materialId = oid(change.materialId);
  let undone = false;
  await transaction(async (session) => {
    const restored = await Material.updateOne(
      { _id: materialId, companyId, stockOnHand: change.after.onHand, stockReserved: change.after.reserved },
      { $set: { stockOnHand: change.before.onHand, stockReserved: change.before.reserved } },
      { session },
    );
    undone = restored.matchedCount === 1;
    if (!undone) return;
    for (const row of change.receipts) await StockMovement.collection.updateOne({ _id: oid(row.id), companyId, type: "site_receipt" }, { $set: { type: "receipt" } }, { session });
    for (const row of change.returns) await StockMovement.collection.updateOne({ _id: oid(row.id), companyId, type: "return" }, { $set: { unitCostExclTax: null, origin: null } }, { session });
    await StockMovement.collection.deleteMany({ companyId, materialId, idempotencyKey: { $regex: `^${RELEASE_KEY}${change.materialId}:` } }, { session });
    for (const need of change.needsBefore) await MaterialRequirement.updateOne({ _id: oid(need.id), companyId }, { $set: { reservedQty: need.reservedQty, siteQty: need.siteQty, status: need.status } }, { session });
  });
  return undone;
}

export async function runSiteDeliveriesMigration(options: { mode: Mode; backupPath?: string | null; rollbackReportPath?: string | null; dbHost: string; reportDir?: string }): Promise<{ report: SiteDeliveriesReport; reportPath: string }> {
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  await fs.mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const report: SiteDeliveriesReport = { migration: MIGRATION_NAME, mode: options.mode, dbHost: options.dbHost, at: new Date().toISOString(), changes: [], byHand: [], message: "" };
  const save = () => fs.writeFile(reportPath, JSON.stringify(report, null, 2));

  if (options.mode === "rollback") {
    const previous = JSON.parse(await fs.readFile(options.rollbackReportPath as string, "utf8")) as SiteDeliveriesReport;
    for (const change of previous.changes) {
      if (await undoChange(change)) report.changes.push(change);
      else report.byHand.push({ companyId: change.companyId, materialId: change.materialId, material: change.material, reason: "moved since the apply: not undone" });
    }
    report.message = `Rolled back ${report.changes.length} material(s); ${report.byHand.length} moved since and left as they are.`;
    await save();
    return { report, reportPath };
  }
  if (options.mode === "apply" && (!options.backupPath || !existsSync(options.backupPath))) throw new Error("--apply requires --backup-path <existing path> (run npm run export:mongodb-json first)");

  const companies = await Company.find({ deletedAt: null }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
  for (const company of companies) {
    if (await usesVehiclesCompany(company._id)) continue;
    const orders = await PurchaseOrder.find({ companyId: company._id, projectId: { $ne: null }, deletedAt: null, "lines.receivedQty": { $gt: 0 } })
      .select("_id number deliveryTarget")
      .lean<Array<{ _id: ObjectIdT; number: string; deliveryTarget?: string | null }>>();
    for (const order of orders) if (!order.deliveryTarget) report.byHand.push({ companyId: String(company._id), purchaseOrder: order.number, reason: "order for a site without a place of delivery: counted as received at the depot" });
    const siteOrders = new Set(orders.filter((order) => order.deliveryTarget === "project").map((order) => String(order._id)));
    const materialIds = await StockMovement.distinct("materialId", { companyId: company._id, $or: [{ type: "receipt", purchaseOrderId: { $in: [...siteOrders].map(oid) } }, { type: "return", unitCostExclTax: null, idempotencyKey: LOADING_SLIP_KEY }] });
    const materials = await Material.find({ _id: { $in: materialIds }, companyId: company._id }).select("_id name unit stockOnHand stockReserved").lean<Array<{ _id: ObjectIdT; name: string; unit?: string; stockOnHand?: number; stockReserved?: number }>>();
    for (const material of materials) {
      const plan = await planMaterial(company._id, material, siteOrders);
      if (!plan) continue;
      if ("byHand" in plan) {
        report.byHand.push({ companyId: String(company._id), materialId: String(material._id), material: material.name, reason: plan.byHand });
        continue;
      }
      if (options.mode === "apply") {
        await applyChange(plan);
        report.changes.push(plan);
        await save(); // the report always holds what was written, even if a later material fails
      } else report.changes.push(plan);
    }
  }
  report.message = `${options.mode === "apply" ? "Recalculated" : "Dry run: would recalculate"} ${report.changes.length} material(s); ${report.byHand.length} case(s) to decide by hand.${options.mode === "apply" ? "" : " Nothing written."}`;
  await save();
  return { report, reportPath };
}

function argValue(argv: string[], flag: string): string | null {
  const index = argv.indexOf(flag);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : null;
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
  const rollbackReportPath = argValue(argv, "--rollback");
  const mode: Mode = rollbackReportPath ? "rollback" : argv.includes("--apply") ? "apply" : "dry-run";
  console.log(`[${MIGRATION_NAME}] target DB host: ${host} · mode: ${mode}`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error(`[${MIGRATION_NAME}] Refusing to run against a production host (${host}). Pass --i-know-this-is-production (human only).`);
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const { report, reportPath } = await runSiteDeliveriesMigration({ mode, backupPath: argValue(argv, "--backup-path"), rollbackReportPath, dbHost: host });
    for (const change of report.changes) {
      console.log(`  ${change.material}: depot ${change.before.onHand} → ${change.after.onHand} ${change.unit}, reserved ${change.before.reserved} → ${change.after.reserved}; ${change.receipts.length} delivery(ies) on site, ${change.returns.length} return(s) priced`);
    }
    for (const row of report.byHand) console.log(`  BY HAND ${row.material ?? row.purchaseOrder}: ${row.reason}`);
    console.log(`[${MIGRATION_NAME}] ${report.message}`);
    console.log(`[${MIGRATION_NAME}] report: ${path.relative(process.cwd(), reportPath)}`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error(`[${MIGRATION_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

if (process.argv[1] && /20261224-site-deliveries/.test(process.argv[1])) void main();
