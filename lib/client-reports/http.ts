/**
 * Client spec 21 Dec 2026 §3.3: shared gate of the client progress report routes (route files export only HTTP
 * handlers). Same permissions as the site journal (module "progress", construction feature): view → list / PDF,
 * create → generate / edit / send; the per-project frequency needs projects:edit. Field staff reach only their
 * projects (404 otherwise).
 */
import type { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { constructionProjectGate, type Granted } from "@/lib/construction/progress-amendment-http";
import type { ProjectAccessRow } from "@/lib/projects/access";
import { getClientIp } from "@/utils/api/request";

export type ClientReportGate = { ok: true; auth: Granted; project: ProjectAccessRow; actor: { userId: string; ipAddress: string | null } } | { ok: false; response: NextResponse };

export async function clientReportGate(request: NextRequest, projectId: string, action: "view" | "create" | "settings", options: { write?: boolean } = {}): Promise<ClientReportGate> {
  const auth =
    action === "settings"
      ? await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "construction" })
      : await authorizeCompanyRoute({ moduleKey: "progress", action, feature: "construction" });
  if (!auth.success) return { ok: false, response: auth.response };
  const gate = await constructionProjectGate(auth, projectId, options);
  if (!gate.ok) return gate;
  return { ok: true, auth, project: gate.project, actor: { userId: auth.user.id, ipAddress: getClientIp(request) } };
}

export function reportLocale(auth: Granted): "en" | "fr" {
  return auth.user.locale === "en" ? "en" : "fr";
}
