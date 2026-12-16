/**
 * Site journal: repository (upsert by day, company scope, references, validated reports locked, unlock, delete rules,
 * audit) on a real replica set, plus the routes' permission / project gates and the PDF.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import AuditLog from "@/db/models/AuditLog";
import ProjectDailyReport from "@/db/models/ProjectDailyReport";
import {
  deleteDailyReport,
  getDailyReport,
  listDailyReports,
  unlockDailyReport,
  upsertDailyReport,
  validateDailyReport,
  type DailyReportActor,
} from "@/db/repository/daily-report";
import { addDays, businessToday } from "@/lib/calendar/view";
import { makeProjectMedia } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { upsertDailyReportSchema } from "@/validators/daily-report.schema";

import type { SessionUser } from "../custom-fields/helpers";
import {
  buildConstructionWorld,
  call,
  type ConstructionWorld,
} from "../construction/b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user
      ? { success: true, message: "ok", user: session.user }
      : { success: false, message: "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute } from "@/app/api/projects/[id]/daily-reports/route";
import {
  DELETE as deleteRoute,
  GET as dayRoute,
  PUT as putRoute,
} from "@/app/api/projects/[id]/daily-reports/[date]/route";
import { POST as unlockRoute } from "@/app/api/projects/[id]/daily-reports/[date]/unlock/route";
import { POST as validateRoute } from "@/app/api/projects/[id]/daily-reports/[date]/validate/route";
import { GET as dayPdfRoute } from "@/app/api/projects/[id]/daily-reports/[date]/pdf/route";
import { GET as rangePdfRoute } from "@/app/api/projects/[id]/daily-reports/pdf/route";

let W: ConstructionWorld;
const today = businessToday();
const yesterday = addDays(today, -1);
const input = (body: Record<string, unknown> = {}) =>
  upsertDailyReportSchema.parse(body);
const actorOf = (user: SessionUser, canManage = false): DailyReportActor => ({
  userId: user.id,
  canManage,
});

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildConstructionWorld();
  session.user = W.manager;
});

describe("repository", () => {
  it("upserts by day: the second save updates the same report (author kept, staff names snapshotted)", async () => {
    const tech = actorOf(W.technician);
    const first = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: yesterday,
      input: input({
        weather: { condition: "rain", temperatureMin: 3, temperatureMax: 8 },
        staffUserIds: [W.technician.id],
        subcontractors: [{ name: "Elec SA", headcount: 2 }],
        problems: "Livraison en retard",
      }),
      actor: tech,
    });
    expect(first.success && first.data.created).toBe(true);
    const second = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: yesterday,
      input: input({
        weather: { condition: "sunny" },
        workDone: "Coffrage",
        workItemIds: [W.wi1],
      }),
      actor: actorOf(W.manager),
    });
    expect(second.success).toBe(true);
    if (!second.success || !first.success) return;
    expect(second.data.created).toBe(false);
    expect(second.data.report._id).toBe(first.data.report._id);
    expect(second.data.report.author?._id).toBe(W.technician.id);
    expect(second.data.report.updatedBy?._id).toBe(W.manager.id);
    expect(second.data.report.workItems.map((item) => item._id)).toEqual([
      W.wi1,
    ]);
    expect(first.data.report.staff).toEqual([
      { userId: W.technician.id, name: W.technician.name },
    ]);
    expect(first.data.report.staffCount).toEqual({
      company: 1,
      subcontractors: 2,
      total: 3,
    });
    expect(first.data.report.hasProblems).toBe(true);
    expect(await ProjectDailyReport.countDocuments({})).toBe(1);
    expect(
      await AuditLog.countDocuments({
        entityType: "dailyReport",
        entityId: first.data.report._id,
        action: { $in: ["created", "updated"] },
      }),
    ).toBe(2);
  });

  it("refuses a future day and foreign references", async () => {
    const actor = actorOf(W.manager);
    const future = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: addDays(today, 1),
      input: input(),
      actor,
    });
    expect(future).toMatchObject({
      success: false,
      status: 400,
      field: "date",
    });
    const staff = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: today,
      input: input({ staffUserIds: [W.B.admin.id] }),
      actor,
    });
    expect(staff).toMatchObject({
      success: false,
      status: 400,
      field: "staffUserIds",
    });
    const item = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: today,
      input: input({ workItemIds: [W.wiB] }),
      actor,
    });
    expect(item).toMatchObject({
      success: false,
      status: 400,
      field: "workItemIds",
    });
    const otherMedia = await makeProjectMedia({
      companyId: W.A.companyId,
      projectId: W.otherProjectA,
      uploadedBy: W.manager.id,
    });
    const media = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: today,
      input: input({ mediaIds: [String(otherMedia._id)] }),
      actor,
    });
    expect(media).toMatchObject({
      success: false,
      status: 400,
      field: "mediaIds",
    });
    const ownMedia = await makeProjectMedia({
      companyId: W.A.companyId,
      projectId: W.projectA,
      uploadedBy: W.manager.id,
    });
    const ok = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: today,
      input: input({ mediaIds: [String(ownMedia._id)] }),
      actor,
    });
    expect(ok.success).toBe(true);
    const detail = await getDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: today,
      actor,
    });
    expect(detail?.photos.map((photo) => photo._id)).toEqual([
      String(ownMedia._id),
    ]);
  });

  it("is company scoped: another company never reads or writes the report", async () => {
    const created = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: today,
      input: input({ workDone: "A" }),
      actor: actorOf(W.manager),
    });
    expect(created.success).toBe(true);
    expect(
      await getDailyReport({
        companyId: W.B.companyId,
        projectId: W.projectA,
        day: today,
        actor: actorOf(W.B.admin, true),
      }),
    ).toBeNull();
    const list = await listDailyReports({
      companyId: W.B.companyId,
      projectId: W.projectA,
      from: today,
      to: today,
      actor: actorOf(W.B.admin, true),
    });
    expect(list.success && list.data).toEqual([]);
    const write = await upsertDailyReport({
      companyId: W.B.companyId,
      projectId: W.projectA,
      day: today,
      input: input(),
      actor: actorOf(W.B.admin, true),
    });
    expect(write).toMatchObject({ success: false, status: 404 });
    expect(
      await deleteDailyReport({
        companyId: W.B.companyId,
        projectId: W.projectA,
        day: today,
        actor: actorOf(W.B.admin, true),
      }),
    ).toMatchObject({ success: false, status: 404 });
    expect(
      await validateDailyReport({
        companyId: W.B.companyId,
        projectId: W.projectA,
        day: today,
        actor: actorOf(W.B.admin, true),
      }),
    ).toMatchObject({ success: false, status: 404 });
  });

  it("locks validated reports; only a manager unlocks; then it is editable again", async () => {
    const tech = actorOf(W.technician);
    await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: yesterday,
      input: input({ workDone: "v1" }),
      actor: tech,
    });
    const validated = await validateDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: yesterday,
      actor: tech,
    });
    expect(validated.success && validated.data).toMatchObject({
      status: "validated",
      validatedBy: { _id: W.technician.id },
      can: { edit: false, delete: false, unlock: false },
    });
    // Échanges › Historique: the report written and validated show in the project's history with their day.
    const history = await AuditLog.find({ entityType: "project", entityId: String(W.projectA), fieldName: /^dailyReport\./ })
      .sort({ performedAt: 1 })
      .lean<Array<{ fieldName: string; newValue: unknown }>>();
    expect(history.map((entry) => [entry.fieldName, entry.newValue])).toEqual([
      ["dailyReport.created", yesterday],
      ["dailyReport.validated", yesterday],
    ]);
    expect(
      await validateDailyReport({
        companyId: W.A.companyId,
        projectId: W.projectA,
        day: yesterday,
        actor: tech,
      }),
    ).toMatchObject({ status: 409 });
    expect(
      await upsertDailyReport({
        companyId: W.A.companyId,
        projectId: W.projectA,
        day: yesterday,
        input: input({ workDone: "v2" }),
        actor: actorOf(W.manager, true),
      }),
    ).toMatchObject({ success: false, status: 409 });
    expect(
      await deleteDailyReport({
        companyId: W.A.companyId,
        projectId: W.projectA,
        day: yesterday,
        actor: actorOf(W.manager, true),
      }),
    ).toMatchObject({ success: false, status: 409 });
    expect(
      (await ProjectDailyReport.findOne({}).lean<{ workDone: string }>())
        ?.workDone,
    ).toBe("v1");
    expect(
      await unlockDailyReport({
        companyId: W.A.companyId,
        projectId: W.projectA,
        day: yesterday,
        actor: tech,
      }),
    ).toMatchObject({ success: false, status: 403 });
    const unlocked = await unlockDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: yesterday,
      actor: actorOf(W.manager, true),
    });
    expect(unlocked.success && unlocked.data).toMatchObject({
      status: "draft",
      validatedAt: null,
      unlockedBy: { _id: W.manager.id },
    });
    expect(
      await unlockDailyReport({
        companyId: W.A.companyId,
        projectId: W.projectA,
        day: yesterday,
        actor: actorOf(W.manager, true),
      }),
    ).toMatchObject({ status: 409 });
    const edited = await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: yesterday,
      input: input({ workDone: "v2" }),
      actor: tech,
    });
    expect(edited.success && edited.data.report.workDone).toBe("v2");
    expect(
      await AuditLog.countDocuments({
        entityType: "dailyReport",
        action: { $in: ["validated", "status_changed"] },
      }),
    ).toBe(2);
  });

  it("deletes drafts only, by their author or a manager", async () => {
    await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: today,
      input: input(),
      actor: actorOf(W.technician),
    });
    expect(
      await deleteDailyReport({
        companyId: W.A.companyId,
        projectId: W.projectA,
        day: today,
        actor: actorOf(W.standard),
      }),
    ).toMatchObject({ success: false, status: 403 });
    expect(
      (
        await deleteDailyReport({
          companyId: W.A.companyId,
          projectId: W.projectA,
          day: today,
          actor: actorOf(W.technician),
        })
      ).success,
    ).toBe(true);
    expect(
      await deleteDailyReport({
        companyId: W.A.companyId,
        projectId: W.projectA,
        day: today,
        actor: actorOf(W.technician),
      }),
    ).toMatchObject({ status: 404 });
    await upsertDailyReport({
      companyId: W.A.companyId,
      projectId: W.projectA,
      day: today,
      input: input(),
      actor: actorOf(W.technician),
    });
    expect(
      (
        await deleteDailyReport({
          companyId: W.A.companyId,
          projectId: W.projectA,
          day: today,
          actor: actorOf(W.manager, true),
        })
      ).success,
    ).toBe(true);
    expect(
      await AuditLog.countDocuments({
        entityType: "dailyReport",
        action: "deleted",
      }),
    ).toBe(2);
  });

  it("lists a range newest first and refuses ranges over 92 days", async () => {
    for (const day of [addDays(today, -3), yesterday, today])
      await upsertDailyReport({
        companyId: W.A.companyId,
        projectId: W.projectA,
        day,
        input: input(),
        actor: actorOf(W.manager),
      });
    const list = await listDailyReports({
      companyId: W.A.companyId,
      projectId: W.projectA,
      from: addDays(today, -2),
      to: today,
      actor: actorOf(W.manager),
    });
    expect(list.success && list.data.map((item) => item.date)).toEqual([
      today,
      yesterday,
    ]);
    expect(
      await listDailyReports({
        companyId: W.A.companyId,
        projectId: W.projectA,
        from: addDays(today, -200),
        to: today,
        actor: actorOf(W.manager),
      }),
    ).toMatchObject({ status: 400 });
  });
});

describe("routes", () => {
  const url = (suffix = "") =>
    `/api/projects/${W.projectA}/daily-reports${suffix}`;
  it("permissions: technician on the team writes, read-only reads only, outsider 404, unlock needs manage", async () => {
    session.user = W.technician;
    const put = await call(
      putRoute,
      url(`/${today}`),
      "PUT",
      { weather: { condition: "cloudy" }, workDone: "Dalle" },
      { id: W.projectA, date: today },
    );
    expect(put.status, put.text).toBe(201);
    expect(
      (
        await call(
          putRoute,
          url(`/${today}`),
          "PUT",
          { workDone: "Dalle 2" },
          { id: W.projectA, date: today },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          validateRoute,
          url(`/${today}/validate`),
          "POST",
          undefined,
          { id: W.projectA, date: today },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(unlockRoute, url(`/${today}/unlock`), "POST", undefined, {
          id: W.projectA,
          date: today,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          putRoute,
          url(`/${today}`),
          "PUT",
          { workDone: "x" },
          { id: W.projectA, date: today },
        )
      ).status,
    ).toBe(409);

    session.user = W.readOnly;
    expect(
      (
        await call(dayRoute, url(`/${today}`), "GET", undefined, {
          id: W.projectA,
          date: today,
        })
      ).body.item.workDone,
    ).toBe("Dalle 2");
    expect(
      (
        await call(
          putRoute,
          url(`/${today}`),
          "PUT",
          {},
          { id: W.projectA, date: today },
        )
      ).status,
    ).toBe(403);
    const list = await call(
      listRoute,
      url(`?month=${today.slice(0, 7)}`),
      "GET",
      undefined,
      { id: W.projectA },
    );
    expect(list.body.items).toHaveLength(1);

    session.user = W.outsider;
    expect(
      (
        await call(dayRoute, url(`/${today}`), "GET", undefined, {
          id: W.projectA,
          date: today,
        })
      ).status,
    ).toBe(404);

    session.user = W.manager;
    expect(
      (
        await call(unlockRoute, url(`/${today}/unlock`), "POST", undefined, {
          id: W.projectA,
          date: today,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(deleteRoute, url(`/${today}`), "DELETE", undefined, {
          id: W.projectA,
          date: today,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(dayRoute, url("/2026-02-30"), "GET", undefined, {
          id: W.projectA,
          date: "2026-02-30",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          putRoute,
          url(`/${today}`),
          "PUT",
          { weather: { condition: "tornado" } },
          { id: W.projectA, date: today },
        )
      ).status,
    ).toBe(400);
  });

  it("renders the PDF of a day and of a range", async () => {
    session.user = W.manager;
    await call(
      putRoute,
      url(`/${yesterday}`),
      "PUT",
      {
        weather: { condition: "rain", temperatureMin: 2, temperatureMax: 6 },
        weatherStoppage: { stopped: true, hours: 3 },
        staffUserIds: [W.technician.id],
        subcontractors: [{ name: "Elec SA", headcount: 2 }],
        problems: "Pluie",
      },
      { id: W.projectA, date: yesterday },
    );
    await call(
      putRoute,
      url(`/${today}`),
      "PUT",
      { workDone: "Coffrage" },
      { id: W.projectA, date: today },
    );
    const handler = dayPdfRoute as unknown as (
      req: never,
      ctx: never,
    ) => Promise<Response>;
    const { request } = await import("../custom-fields/helpers");
    const day = await handler(
      request(url(`/${yesterday}/pdf`)) as never,
      { params: Promise.resolve({ id: W.projectA, date: yesterday }) } as never,
    );
    expect(day.status).toBe(200);
    expect(day.headers.get("content-type")).toBe("application/pdf");
    expect(
      Buffer.from(await day.arrayBuffer())
        .subarray(0, 4)
        .toString(),
    ).toBe("%PDF");
    const range = await (
      rangePdfRoute as unknown as (req: never, ctx: never) => Promise<Response>
    )(
      request(url(`/pdf?from=${yesterday}&to=${today}`)) as never,
      { params: Promise.resolve({ id: W.projectA }) } as never,
    );
    expect(range.status).toBe(200);
    expect(range.headers.get("content-disposition")).toContain(
      `${yesterday}_${today}`,
    );
    const empty = await call(
      rangePdfRoute,
      url(`/pdf?from=2020-01-01&to=2020-01-31`),
      "GET",
      undefined,
      { id: W.projectA },
    );
    expect(empty.status).toBe(404);
    expect(
      await AuditLog.countDocuments({
        entityType: "dailyReport",
        action: "exported",
      }),
    ).toBe(3);
  });
});
