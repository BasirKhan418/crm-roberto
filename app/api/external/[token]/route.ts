import { NextRequest } from "next/server";

import { participantPermissions } from "@/db/repository/external-participant";
import { listExternalThreads } from "@/db/repository/project-thread";
import { externalGuard, externalJson } from "@/lib/chat/http";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * GET /api/external/[token] (public-token, NO session; the company comes only from the participant record):
 * { company: { name }, project: { name, city }, participant: { name, role, permissions }, threads[] } — only external,
 * non-archived threads that list the participant. Invalid / expired / revoked link → neutral 404; 60 req/min/token.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token } = await params;
    const guard = await externalGuard(request, token);
    if (!guard.ok) return guard.response;
    const { participant, company, project } = guard.ctx;
    const threads = await listExternalThreads({ companyId: participant.companyId, projectId: participant.projectId, participantId: participant._id });
    return externalJson({
      success: true,
      item: {
        company: { name: company.name },
        project: { name: project.name, city: project.siteAddress?.city ?? null },
        participant: { name: participant.name, role: participant.role, permissions: participantPermissions(participant), tokenExpiresAt: new Date(participant.tokenExpiresAt).toISOString() },
        threads,
      },
    });
  } catch (error) {
    return internalError("GET /api/external/[token]", error);
  }
}
