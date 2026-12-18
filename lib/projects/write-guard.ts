/**
 * Client report 18 Dec 2026 I4: server side of the one project write guard (the rule itself is the pure
 * assertProjectWritable of lib/projects/status.ts). A cancelled or closed project is read-only in every tab, so every
 * route and repository that writes something belonging to a project calls one of these:
 *  - projectReadOnlyResponse(project, action): for a gate that already holds the project row → the 409 response or null;
 *  - projectReadOnlyFailure(project, action): the same as a repository failure ({ success: false, status: 409, … });
 *  - projectWriteRefusal(companyId, projectId, action) / projectWriteFailure(...): load the status first (routes and
 *    repositories that only know the id). An unknown, deleted or foreign project is NOT refused here: the caller's own
 *    404 answers it.
 * The body always carries code "project_read_only" so the UI can tell it from a validation error.
 */
import mongoose from "mongoose";
import { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";
import { createI18nKey } from "@/lib/i18n/messages";
import { assertProjectWritable, PROJECT_READ_ONLY_CODE, type ProjectWriteAction } from "@/lib/projects/status";

type IdLike = string | mongoose.Types.ObjectId | null | undefined;
type StatusRow = { status?: string | null } | null | undefined;

export type ProjectReadOnlyFailure = { success: false; status: 409; message: string; code: typeof PROJECT_READ_ONLY_CODE; field?: string };

const isId = (value: unknown): value is string | mongoose.Types.ObjectId =>
  value instanceof mongoose.Types.ObjectId || (typeof value === "string" && /^[a-f\d]{24}$/i.test(value));

/** Repository shape of the refusal, or null when the write is allowed. */
export function projectReadOnlyFailure(project: StatusRow, action: ProjectWriteAction = "write", field?: string): ProjectReadOnlyFailure | null {
  const check = assertProjectWritable(project, action);
  if (check.ok) return null;
  return { success: false, status: 409, message: createI18nKey(check.messageKey), code: check.code, ...(field ? { field } : {}) };
}

/** HTTP shape of the refusal (409 { success: false, code: "project_read_only", message }), or null when allowed. */
export function projectReadOnlyResponse(project: StatusRow, action: ProjectWriteAction = "write"): NextResponse | null {
  const failure = projectReadOnlyFailure(project, action);
  return failure ? NextResponse.json({ success: false, code: failure.code, message: failure.message }, { status: 409 }) : null;
}

/** Status of a live project of the company (null: unknown / deleted / another company's / not an id). */
export async function loadProjectStatus(companyId: IdLike, projectId: IdLike): Promise<{ status: string | null } | null> {
  if (!isId(companyId) || !isId(projectId)) return null;
  await ConnectDb();
  const row = await Project.findOne({ _id: new mongoose.Types.ObjectId(String(projectId)), companyId: new mongoose.Types.ObjectId(String(companyId)), deletedAt: null })
    .select("status")
    .lean<{ status?: string | null } | null>();
  return row ? { status: row.status ?? null } : null;
}

/** Loads the project's status, then projectReadOnlyFailure(). */
export async function projectWriteFailure(companyId: IdLike, projectId: IdLike, action: ProjectWriteAction = "write", field?: string): Promise<ProjectReadOnlyFailure | null> {
  if (!projectId) return null;
  return projectReadOnlyFailure(await loadProjectStatus(companyId, projectId), action, field);
}

/** Loads the project's status, then projectReadOnlyResponse(). */
export async function projectWriteRefusal(companyId: IdLike, projectId: IdLike, action: ProjectWriteAction = "write"): Promise<NextResponse | null> {
  if (!projectId) return null;
  return projectReadOnlyResponse(await loadProjectStatus(companyId, projectId), action);
}
