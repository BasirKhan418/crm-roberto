/**
 * M08 (M08-D11): the golden dataset of M08 §5 in a DEDICATED company "Delta Chantiers" (construction on), seeded on
 * test servers right after scripts/seed-test.ts (tests/setup/test-server.ts). A separate company keeps the exact
 * golden numbers true on a single shared server where other specs create Alpha projects, and leaves the seed
 * contract counts of runSeed() (tests/integration/seed.test.ts) untouched.
 *
 * Frozen clock of the golden numbers: asOf = 2026-12-15T12:00:00Z (pass `asOf` to /api/construction/dashboard or to
 * the /construction page URL; honoured on test servers only). Money in cents. NEVER mutate these records in a spec.
 *
 * Ids are written under `m08` in tests/.seed-ids.json. Logins: <key>@delta.test / Test1234!.
 */
import { promises as fs } from "fs";

import mongoose from "mongoose";

import Amendment from "@/db/models/Amendment";
import Payment from "@/db/models/Payment";
import {
  makeAbsence,
  makeAmendment,
  makeAssignment,
  makeClient,
  makeCompany,
  makeMaterial,
  makeMaterialRequirement,
  makeProgressEntry,
  makeProject,
  makeProjectInvoice,
  makePurchaseOrder,
  makeSupplier,
  makeUser,
  makeWorkItem,
  seedObjectId,
  TEST_PASSWORD,
} from "@/tests/setup/factories";

export const M08_GOLDEN_AS_OF = "2026-12-15T12:00:00.000Z";

/** Users of the golden company: S1/S2 supervisors (managers), E1/E2 technicians, + one per role the tests need. */
const USER_DEFS = [
  { key: "administrator", role: "administrator", name: "Delta Administrator" },
  { key: "s1", role: "manager", name: "Serge Superviseur" },
  { key: "s2", role: "manager", name: "Sandra Seconde" },
  { key: "e1", role: "technician", name: "Emile Equipier" },
  { key: "e2", role: "technician", name: "Elena Equipiere" },
  { key: "secretary", role: "secretary", name: "Delta Secretary" },
  { key: "standard_user", role: "standard_user", name: "Delta Standard User" },
  { key: "read_only", role: "read_only", name: "Delta Read Only" },
] as const;
type UserKey = (typeof USER_DEFS)[number]["key"];

export type M08GoldenIds = {
  asOf: string;
  company: { id: string; name: string };
  users: Record<UserKey, { id: string; email: string; role: string; name: string }>;
  clients: { c1: string; c2: string; c3: string };
  projects: {
    p1: { id: string; number: string; name: string };
    p2: { id: string; number: string; name: string };
    p3: { id: string; number: string; name: string };
  };
  workItems: { w1: string; w2: string; w3: string; w4: string; w5: string; w6: string };
  amendments: { a1: string; a2: string };
  invoices: { advance: string; progress: string; creditNote: string; p3: string };
  requirement: string;
  purchaseOrder: { id: string; number: string; lineId: string };
  /** Alert ids of the golden response (testid cd-alert-material-<id>, cd-alert-delay-<projectId>). */
  alerts: { shortage: string; risk: string; delay: string };
};

const oid = (label: string) => seedObjectId(`m08:golden:${label}`);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const at = (value: string) => new Date(`${value}T10:00:00.000Z`);

export async function seedM08Golden(): Promise<M08GoldenIds> {
  const companyId = oid("company");
  const adminId = oid("user:administrator");
  await makeCompany({
    _id: companyId,
    name: "Delta Chantiers",
    slug: "delta-chantiers",
    status: "active",
    ownerUserId: adminId,
    featureFlags: { expenses: true, tickets: true, financialDashboard: true, accountantPortal: true, exports: true, advancedRoles: true, construction: true },
  });

  const users = {} as M08GoldenIds["users"];
  for (const def of USER_DEFS) {
    const email = `${def.key.replace("_", "-")}@delta.test`;
    const user = await makeUser({ _id: oid(`user:${def.key}`), companyId, role: def.role, email, name: def.name, password: TEST_PASSWORD });
    users[def.key] = { id: String(user._id), email, role: def.role, name: def.name };
  }
  const admin = users.administrator.id;
  const S1 = users.s1.id;
  const S2 = users.s2.id;
  const E1 = users.e1.id;
  const E2 = users.e2.id;

  const c1 = await makeClient({ _id: oid("client:c1"), userId: admin, companyId, fullName: "Copropriété Les Tilleuls", email: "tilleuls@client.test" });
  const c2 = await makeClient({ _id: oid("client:c2"), userId: admin, companyId, fullName: "Kirchberg Offices SARL", email: "kirchberg@client.test" });
  const c3 = await makeClient({ _id: oid("client:c3"), userId: admin, companyId, fullName: "Famille Weber", email: "weber@client.test" });

  // ── P1 Résidence Les Tilleuls: active, 1 Nov → 31 Dec, behind schedule ─────────────────────────────
  const p1 = await makeProject({
    _id: oid("project:p1"),
    companyId,
    createdBy: admin,
    clientId: c1._id,
    number: "PRJ-2026-801",
    name: "Résidence Les Tilleuls",
    status: "in_progress",
    supervisorId: S1,
    teamUserIds: [E1, E2],
    startDate: day("2026-11-01"),
    endDate: day("2026-12-31"),
  });
  const a1Id = oid("amendment:a1");
  const w1 = await makeWorkItem({ _id: oid("wi:w1"), companyId, projectId: p1._id, order: 1, number: "1", description: "Étanchéité toiture", unit: "m²", contractQuantity: 100, unitPriceExcludingTax: 4000, completedQuantity: 50, invoicedQuantity: 25, status: "in_progress" });
  const w2 = await makeWorkItem({ _id: oid("wi:w2"), companyId, projectId: p1._id, order: 2, number: "2", description: "Relevés", unit: "u", contractQuantity: 10, unitPriceExcludingTax: 30000, completedQuantity: 10, completedPercent: 100, invoicedQuantity: 5, status: "done" });
  const w3 = await makeWorkItem({ _id: oid("wi:w3"), companyId, projectId: p1._id, order: 3, number: "3", description: "Installation chantier", unit: "forfait", contractQuantity: 1, unitPriceExcludingTax: 100000 });
  const w4 = await makeWorkItem({ _id: oid("wi:w4"), companyId, projectId: p1._id, order: 4, number: "AVN-1.1", description: "Travaux supplémentaires (avenant A1)", unit: "u", contractQuantity: 1, unitPriceExcludingTax: 100000, source: "amendment", sourceAmendmentId: a1Id, completedQuantity: 0.5, completedPercent: 50, status: "in_progress" });

  await makeProgressEntry({ companyId, projectId: p1._id, workItemId: w1._id, recordedBy: E1, mode: "quantity", inputValue: 20, cumulativeQuantity: 20, cumulativePercent: 20, recordedAt: at("2026-11-12") });
  await makeProgressEntry({ companyId, projectId: p1._id, workItemId: w1._id, recordedBy: E1, mode: "quantity", inputValue: 50, cumulativeQuantity: 50, cumulativePercent: 50, previousCumulativeQuantity: 20, recordedAt: at("2026-11-26") });
  await makeProgressEntry({ companyId, projectId: p1._id, workItemId: w2._id, recordedBy: E2, mode: "percent", inputValue: 100, cumulativeQuantity: 10, cumulativePercent: 100, recordedAt: at("2026-12-02") });
  await makeProgressEntry({ companyId, projectId: p1._id, workItemId: w4._id, recordedBy: E1, mode: "percent", inputValue: 50, cumulativeQuantity: 0.5, cumulativePercent: 50, recordedAt: at("2026-12-08") });

  const line = (workItemId: mongoose.Types.ObjectId, description: string) => ({ workItemId, description, vatRate: 17 });
  await makeAmendment({
    _id: a1Id,
    companyId,
    projectId: p1._id,
    createdBy: S1,
    number: "AVN-2026-801",
    title: "Travaux supplémentaires",
    status: "accepted",
    lines: [{ action: "add", ...line(w4._id, "Travaux supplémentaires"), quantityDelta: 1, unitPriceExclTax: 100000, totalExclTax: 100000, vatAmount: 17000, totalInclTax: 117000 }],
    totals: { netExclTax: 100000, vat: 17000, netInclTax: 117000 },
  });
  await Amendment.updateOne(
    { _id: a1Id, companyId },
    { $set: { "signing.decision": "accepted", "signing.signedAt": at("2026-12-01"), "signing.signerName": "Copropriété Les Tilleuls", appliedAt: at("2026-12-01") } }
  );
  const a2 = await makeAmendment({
    _id: oid("amendment:a2"),
    companyId,
    projectId: p1._id,
    createdBy: S1,
    number: "AVN-2026-802",
    title: "Option refusée",
    status: "refused",
    lines: [{ action: "add", description: "Option refusée", quantityDelta: 1, unitPriceExclTax: 70000, vatRate: 17, totalExclTax: 70000, vatAmount: 11900, totalInclTax: 81900 }],
    totals: { netExclTax: 70000, vat: 11900, netInclTax: 81900 },
  });

  const advance = await makeProjectInvoice({
    _id: oid("invoice:advance"),
    userId: admin,
    companyId,
    projectId: p1._id,
    client: c1,
    invoiceKind: "advance",
    invoiceNumber: "FAC-2026-801",
    sequence: 801,
    date: at("2026-11-05"),
    totalExcludingTax: 200000,
    totalVat: 34000,
    status: "paid",
  });
  const progress = await makeProjectInvoice({
    _id: oid("invoice:progress"),
    userId: admin,
    companyId,
    projectId: p1._id,
    client: c1,
    invoiceKind: "progress",
    invoiceNumber: "FAC-2026-802",
    sequence: 802,
    date: at("2026-12-05"),
    totalExcludingTax: 250000,
    totalVat: 42500,
    status: "partial_paid",
    progressLines: [
      { workItemId: w1._id, number: "1", description: "Étanchéité toiture", unit: "m²", contractQuantity: 100, unitPriceExclTax: 4000, vatRate: 17, previousQuantity: 0, cumulativeQuantity: 25, thisQuantity: 25, cumulativePercent: 25, thisAmountExclTax: 100000 },
      { workItemId: w2._id, number: "2", description: "Relevés", unit: "u", contractQuantity: 10, unitPriceExclTax: 30000, vatRate: 17, previousQuantity: 0, cumulativeQuantity: 5, thisQuantity: 5, cumulativePercent: 50, thisAmountExclTax: 150000 },
    ],
  });
  const creditNote = await makeProjectInvoice({
    _id: oid("invoice:credit"),
    userId: admin,
    companyId,
    projectId: p1._id,
    client: c1,
    invoiceKind: "credit_note",
    invoiceNumber: "AV-2026-801",
    date: at("2026-12-10"),
    totalExcludingTax: 20000,
    totalVat: 3400,
    creditNoteOfInvoiceId: progress._id,
    creditNoteReason: "Remise commerciale",
  });
  const payment = async (label: string, invoiceId: mongoose.Types.ObjectId, amount: number, paidAt: Date) =>
    Payment.create({
      _id: oid(`payment:${label}`),
      userId: new mongoose.Types.ObjectId(admin),
      companyId,
      invoiceId,
      stripePaymentId: `manual_m08_${label}`,
      amount,
      currency: "eur",
      type: "deposit",
      status: "succeeded",
      method: "bank_transfer",
      source: "manual",
      paidAt,
    });
  await payment("p1-advance", advance._id, 234000, at("2026-11-20"));
  await payment("p1-progress", progress._id, 66000, at("2026-12-12"));

  for (const userId of [S1, E1, E2]) {
    await makeAssignment({ companyId, projectId: p1._id, userId, createdBy: S1, startDate: "2026-11-01", endDate: "2026-12-31", role: userId === S1 ? "supervisor" : "worker" });
  }
  await makeAbsence({ companyId, userId: E2, createdBy: E2, type: "holiday", status: "approved", startDate: "2026-12-14", endDate: "2026-12-16", reviewedBy: admin });

  // ── P2 Bureau Kirchberg: planned, starts 10 Jan 2027 (26 days after asOf), material shortage + delivery risk ──
  const p2 = await makeProject({
    _id: oid("project:p2"),
    companyId,
    createdBy: admin,
    clientId: c2._id,
    number: "PRJ-2026-802",
    name: "Bureau Kirchberg",
    status: "planned",
    supervisorId: S2,
    startDate: day("2027-01-10"),
    endDate: day("2027-02-28"),
  });
  const w5 = await makeWorkItem({ _id: oid("wi:w5"), companyId, projectId: p2._id, order: 1, number: "1", description: "Aménagement plateau", unit: "forfait", contractQuantity: 1, unitPriceExcludingTax: 1200000 });
  await makeAssignment({ companyId, projectId: p2._id, userId: S2, createdBy: S2, startDate: "2026-12-01", endDate: "2027-02-28", role: "supervisor" });
  const supplier = await makeSupplier({ _id: oid("supplier"), userId: admin, companyId, fullName: "Matériaux du Nord" });
  const membrane = await makeMaterial({ _id: oid("material:membrane"), companyId, name: "Membrane EPDM", unit: "m²", purchasePriceExclTax: 1250, createdBy: admin });
  const requirement = await makeMaterialRequirement({
    _id: oid("requirement:m1"),
    companyId,
    projectId: p2._id,
    materialId: membrane._id,
    requiredQty: 40,
    reservedQty: 10,
    orderedQty: 30,
    status: "ordered",
    neededBy: day("2027-01-08"),
    createdBy: S2,
  });
  const lineId = oid("po:line");
  const po = await makePurchaseOrder({
    _id: oid("po"),
    companyId,
    number: "BC-2026-801",
    supplierId: supplier._id,
    requestedBy: S2,
    status: "sent",
    projectId: p2._id,
    expectedDeliveryDate: day("2027-01-12"),
    lines: [{ _id: lineId, materialId: membrane._id, requirementId: requirement._id, quantity: 30, unitPriceExclTax: 12.5, description: "Membrane EPDM", unit: "m²" }],
  });

  // ── P3 Maison Weber: completed, fully invoiced and paid (excluded by the default status filter) ──
  const p3 = await makeProject({
    _id: oid("project:p3"),
    companyId,
    createdBy: admin,
    clientId: c3._id,
    number: "PRJ-2026-803",
    name: "Maison Weber",
    status: "completed",
    supervisorId: S1,
    startDate: day("2026-08-01"),
    endDate: day("2026-10-31"),
  });
  const w6 = await makeWorkItem({ _id: oid("wi:w6"), companyId, projectId: p3._id, order: 1, number: "1", description: "Rénovation complète", unit: "forfait", contractQuantity: 1, unitPriceExcludingTax: 500000, completedQuantity: 1, completedPercent: 100, invoicedQuantity: 1, status: "done" });
  await makeProgressEntry({ companyId, projectId: p3._id, workItemId: w6._id, recordedBy: S1, mode: "percent", inputValue: 100, cumulativeQuantity: 1, cumulativePercent: 100, recordedAt: at("2026-09-30") });
  const p3Invoice = await makeProjectInvoice({
    _id: oid("invoice:p3"),
    userId: admin,
    companyId,
    projectId: p3._id,
    client: c3,
    invoiceKind: "standard",
    invoiceNumber: "FAC-2026-803",
    sequence: 803,
    date: at("2026-10-01"),
    totalExcludingTax: 500000,
    totalVat: 85000,
    status: "paid",
  });
  await payment("p3", p3Invoice._id, 585000, at("2026-10-15"));

  return {
    asOf: M08_GOLDEN_AS_OF,
    company: { id: String(companyId), name: "Delta Chantiers" },
    users,
    clients: { c1: String(c1._id), c2: String(c2._id), c3: String(c3._id) },
    projects: {
      p1: { id: String(p1._id), number: "PRJ-2026-801", name: "Résidence Les Tilleuls" },
      p2: { id: String(p2._id), number: "PRJ-2026-802", name: "Bureau Kirchberg" },
      p3: { id: String(p3._id), number: "PRJ-2026-803", name: "Maison Weber" },
    },
    workItems: { w1: String(w1._id), w2: String(w2._id), w3: String(w3._id), w4: String(w4._id), w5: String(w5._id), w6: String(w6._id) },
    amendments: { a1: String(a1Id), a2: String(a2._id) },
    invoices: { advance: String(advance._id), progress: String(progress._id), creditNote: String(creditNote._id), p3: String(p3Invoice._id) },
    requirement: String(requirement._id),
    purchaseOrder: { id: String(po._id), number: "BC-2026-801", lineId: String(lineId) },
    alerts: { shortage: `shortage:${String(requirement._id)}`, risk: `risk:${String(po._id)}:${String(lineId)}`, delay: `delay:${String(p1._id)}` },
  };
}

/** Seeds the golden company and adds its ids under `m08` to an existing seed-ids file (written by runSeed()). */
export async function runM08GoldenSeed(seedIdsPath: string): Promise<M08GoldenIds> {
  const ids = await seedM08Golden();
  const current = JSON.parse(await fs.readFile(seedIdsPath, "utf8")) as Record<string, unknown>;
  await fs.writeFile(seedIdsPath, `${JSON.stringify({ ...current, m08: ids }, null, 2)}\n`);
  return ids;
}
