/**
 * Client spec 21 Dec 2026 §3.5 (CH5) — « bon de chargement » through the real route:
 *  - the site lead (technician on the project) loads 3 products → 3 consumption movements for the project, the depot
 *    stock goes down; « Retour au dépôt » brings back part → return movements, stock up again; « sur chantier » = net;
 *  - all-or-nothing: one line short of stock → 409 naming the product, no movement, no slip;
 *  - a return larger than what was taken → 409; duplicate product → 400;
 *  - field staff outside the project: 404; read-only: 403.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import LoadingSlip from "@/db/models/LoadingSlip";
import Material from "@/db/models/Material";
import StockMovement from "@/db/models/StockMovement";
import { makeMaterial } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { buildConstructionWorld, call, type ConstructionWorld } from "../construction/b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute, POST as createRoute } from "@/app/api/projects/[id]/loading-slips/route";

let W: ConstructionWorld;
let membrane: string;
let primer: string;
let roll: string;
const stockOf = async (id: string) => (await Material.findById(id).select("stockOnHand").lean<{ stockOnHand: number }>())!.stockOnHand;
const create = (body: Record<string, unknown>) => call(createRoute, "/x", "POST", body, { id: W.projectA });
const list = () => call(listRoute, "/x", "GET", undefined, { id: W.projectA });

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildConstructionWorld();
  membrane = String((await makeMaterial({ companyId: W.A.companyId, name: "Membrane EPDM", unit: "m²", stockOnHand: 500 }))._id);
  primer = String((await makeMaterial({ companyId: W.A.companyId, name: "Primaire bitume", unit: "L", stockOnHand: 40 }))._id);
  roll = String((await makeMaterial({ companyId: W.A.companyId, name: "Rouleau soudable", unit: "rouleau", stockOnHand: 30, extra: { packaging: { label: "palette", contentQty: 24 } } }))._id);
  session.user = W.technician;
});

describe("CH5 — loading slip", () => {
  it("out → stock down per line; return → stock up; on site = net", async () => {
    const out = await create({ direction: "out", lines: [{ materialId: membrane, quantity: 120 }, { materialId: primer, quantity: 10 }, { materialId: roll, quantity: 6 }], note: "Camionnette 2" });
    expect(out.status, out.text).toBe(201);
    expect(out.body.item).toMatchObject({ number: 1, direction: "out", note: "Camionnette 2" });
    expect(await stockOf(membrane)).toBe(380);
    expect(await stockOf(primer)).toBe(30);
    expect(await stockOf(roll)).toBe(24);
    const movements = await StockMovement.find({ projectId: new mongoose.Types.ObjectId(W.projectA) }).lean();
    expect(movements.map((movement) => movement.type)).toEqual(["consumption", "consumption", "consumption"]);

    const back = await create({ direction: "return", lines: [{ materialId: membrane, quantity: 20 }] });
    expect(back.status, back.text).toBe(201);
    expect(back.body.item.number).toBe(2);
    expect(await stockOf(membrane)).toBe(400);

    const listed = await list();
    expect(listed.body.items.map((slip: { number: number }) => slip.number)).toEqual([2, 1]);
    expect(listed.body.onSite).toEqual([
      { materialId: membrane, name: "Membrane EPDM", unit: "m²", quantity: 100 },
      { materialId: primer, name: "Primaire bitume", unit: "L", quantity: 10 },
      { materialId: roll, name: "Rouleau soudable", unit: "rouleau", quantity: 6 },
    ]);
    expect(JSON.stringify(listed.body)).not.toMatch(/price|cost/i);
  });

  it("packs: 1 palette of 24 → 24 units", async () => {
    await Material.updateOne({ _id: roll }, { $set: { stockOnHand: 72 } });
    const out = await create({ direction: "out", lines: [{ materialId: roll, quantity: 1, unitInput: "pack" }] });
    expect(out.status, out.text).toBe(201);
    expect(out.body.item.lines[0]).toMatchObject({ quantity: 24, unitInput: "pack", packCount: 1 });
    expect(await stockOf(roll)).toBe(48);
    const noPack = await create({ direction: "out", lines: [{ materialId: membrane, quantity: 1, unitInput: "pack" }] });
    expect(noPack.status).toBe(400);
  });

  it("all or nothing: one line short → 409 naming it, nothing recorded", async () => {
    const short = await create({ direction: "out", lines: [{ materialId: membrane, quantity: 10 }, { materialId: primer, quantity: 41 }] });
    expect(short.status).toBe(409);
    expect(short.text).toContain("Primaire bitume");
    expect(await stockOf(membrane)).toBe(500);
    expect(await StockMovement.countDocuments({})).toBe(0);
    expect(await LoadingSlip.countDocuments({})).toBe(0);
  });

  it("refusals: return too much, duplicate product, outsider, read-only", async () => {
    expect((await create({ direction: "return", lines: [{ materialId: membrane, quantity: 1 }] })).status).toBe(409);
    expect((await create({ direction: "out", lines: [{ materialId: membrane, quantity: 1 }, { materialId: membrane, quantity: 2 }] })).status).toBe(400);
    expect((await create({ direction: "out", lines: [] })).status).toBe(400);
    session.user = W.outsider;
    expect((await create({ direction: "out", lines: [{ materialId: membrane, quantity: 1 }] })).status).toBe(404);
    session.user = W.readOnly;
    expect((await create({ direction: "out", lines: [{ materialId: membrane, quantity: 1 }] })).status).toBe(403);
  });
});
