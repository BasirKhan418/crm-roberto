/**
 * M03 (M03-D12): registers the Business Center counters of GET /api/projects/[id]/summary
 * (registerProjectSummaryCount in db/repository/project.ts). Side-effect module imported by the summary
 * route, so the project repository never imports the task / calendar / document repositories (no cycles).
 *   openTasks: B2 · upcomingEvents: B3 · documents: B4 (the summary adds the linked ClientAttachments to it)
 */
import { countUpcomingProjectEvents } from "@/db/repository/calendar";
import { countProjectDocuments } from "@/db/repository/document";
import { registerProjectSummaryCount } from "@/db/repository/project";
import { countOpenProjectTasks, countProjectTasks } from "@/db/repository/task";

registerProjectSummaryCount("openTasks", countOpenProjectTasks);
registerProjectSummaryCount("tasks", countProjectTasks);
registerProjectSummaryCount("upcomingEvents", countUpcomingProjectEvents);
registerProjectSummaryCount("documents", countProjectDocuments);

export const PROJECT_SUMMARY_COUNTS_REGISTERED = true;
