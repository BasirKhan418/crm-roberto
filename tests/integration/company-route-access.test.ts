/**
 * M01/B4: lib/company-route-access.ts authorizeCompanyRoute / authorizeSelfRoute.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import RoleMatrix from "@/db/models/RoleMatrix";
import { authorizeCompanyRoute, authorizeSelfRoute } from "@/lib/company-route-access";
import { makeCompany, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null; message?: string } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: session.message ?? "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

async function bodyOf(result: { success: false; response: Response }) {
  return { status: result.response.status, body: (await result.response.json()) as { success: boolean; message: string } };
}

let activeCompany: mongoose.Types.ObjectId;
let admin: SessionUser;
let readOnly: SessionUser;

async function sessionFor(companyId: mongoose.Types.ObjectId, role: "administrator" | "read_only" | "manager") {
  const user = await makeUser({ companyId, role });
  return { id: String(user._id), name: user.name, email: user.email, role, companyId: String(companyId) };
}

beforeAll(async () => {
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  session.user = null;
  session.message = undefined;
  const company = await makeCompany({ name: "Access Co" });
  activeCompany = company._id;
  admin = await sessionFor(activeCompany, "administrator");
  readOnly = await sessionFor(activeCompany, "read_only");
  await setCompanyOwner(activeCompany, admin.id);
});

describe("authorizeCompanyRoute", () => {
  it("returns 401 without a session", async () => {
    const result = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(await bodyOf(result)).toEqual({ status: 401, body: { success: false, message: "Unauthorized" } });
  });

  it("returns 400 when the session has no company", async () => {
    session.user = { ...admin, companyId: null };
    const result = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (result.success) throw new Error("expected failure");
    expect(await bodyOf(result)).toEqual({ status: 400, body: { success: false, message: "Company context missing" } });
  });

  it("returns 404 when the company was deleted", async () => {
    await Company.updateOne({ _id: activeCompany }, { $set: { deletedAt: new Date() } });
    session.user = admin;
    const result = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (result.success) throw new Error("expected failure");
    expect((await bodyOf(result)).status).toBe(404);
  });

  it("returns 403 'Company suspended' for a suspended company", async () => {
    await Company.updateOne({ _id: activeCompany }, { $set: { status: "suspended" } });
    session.user = admin;
    const result = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (result.success) throw new Error("expected failure");
    expect(await bodyOf(result)).toEqual({ status: 403, body: { success: false, message: "Company suspended" } });
  });

  it("returns 403 'Feature disabled' when the requested feature is off", async () => {
    await Company.updateOne({ _id: activeCompany }, { $set: { "featureFlags.expenses": false } });
    session.user = admin;
    const result = await authorizeCompanyRoute({ moduleKey: "expenses", action: "view", feature: "expenses" });
    if (result.success) throw new Error("expected failure");
    expect(await bodyOf(result)).toEqual({ status: 403, body: { success: false, message: "Feature disabled" } });
  });

  it("returns 403 when the role matrix denies the action (defaults)", async () => {
    session.user = readOnly;
    const result = await authorizeCompanyRoute({ moduleKey: "clients", action: "create" });
    if (result.success) throw new Error("expected failure");
    expect(await bodyOf(result)).toEqual({ status: 403, body: { success: false, message: "Forbidden" } });
  });

  it("applies the company's role-matrix override when advancedRoles is on", async () => {
    await Company.updateOne({ _id: activeCompany }, { $set: { "featureFlags.advancedRoles": true } });
    await RoleMatrix.create({
      companyId: activeCompany,
      role: "read_only",
      moduleKey: "clients",
      permissions: { canView: true, canCreate: true, canEdit: false, canDelete: false, canExport: false, canManage: false },
      updatedBy: new mongoose.Types.ObjectId(admin.id),
    });
    session.user = readOnly;
    const result = await authorizeCompanyRoute({ moduleKey: "clients", action: "create" });
    expect(result.success).toBe(true);
  });

  it("succeeds with the session's company context and keeps legacy fields", async () => {
    session.user = admin;
    const result = await authorizeCompanyRoute({ moduleKey: "clients", action: "view", feature: "exports" });
    if (!result.success) throw new Error("expected success");
    expect(result.companyId).toBe(String(activeCompany));
    expect(String(result.companyObjectId)).toBe(String(activeCompany));
    expect(result.company).toMatchObject({ id: String(activeCompany), name: "Access Co", status: "active" });
    expect(result.company.featureFlags.expenses).toBe(true);
    expect(result.permissions.canView).toBe(true);
    expect(result.user.id).toBe(admin.id);
    expect(result.companyUserIds.map(String).sort()).toEqual([admin.id, readOnly.id].sort());
    expect(result.scope("user")).toEqual({ user: { $in: result.companyUserIds } });
  });

  it("loads the company once per call (feature flags reused for the role matrix)", async () => {
    session.user = admin;
    const findOne = vi.spyOn(Company, "findOne");
    const findById = vi.spyOn(Company, "findById");
    const result = await authorizeCompanyRoute({ moduleKey: "clients", action: "view", feature: "exports" });
    expect(result.success).toBe(true);
    expect(findOne.mock.calls.length + findById.mock.calls.length).toBe(1);
    findOne.mockRestore();
    findById.mockRestore();
  });
});

describe("authorizeSelfRoute", () => {
  it("allows every role of an active company without a module permission", async () => {
    session.user = readOnly;
    const result = await authorizeSelfRoute();
    if (!result.success) throw new Error("expected success");
    expect(result.companyId).toBe(String(activeCompany));
  });

  it("returns 401 without a session and 403 for a suspended company", async () => {
    const anonymous = await authorizeSelfRoute();
    if (anonymous.success) throw new Error("expected failure");
    expect((await bodyOf(anonymous)).status).toBe(401);

    await Company.updateOne({ _id: activeCompany }, { $set: { status: "suspended" } });
    session.user = readOnly;
    const suspended = await authorizeSelfRoute();
    if (suspended.success) throw new Error("expected failure");
    expect(await bodyOf(suspended)).toEqual({ status: 403, body: { success: false, message: "Company suspended" } });
  });
});
