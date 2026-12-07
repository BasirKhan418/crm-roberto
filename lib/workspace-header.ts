/**
 * Every write sent by a CRM / portal page names the company the page was opened in. The session cookie is shared by all
 * the tabs: after a switch in one tab, a form still open in another would otherwise save into the wrong company.
 * Absent (API clients, older pages) = no check.
 */
import { headers } from "next/headers";

import { WORKSPACE_HEADER } from "@/lib/workspace-client";

/** True when the request was made by a page of another company than the session's. */
export async function isOtherWorkspace(companyId: string | null): Promise<boolean> {
  try {
    const expected = (await headers()).get(WORKSPACE_HEADER);
    return Boolean(expected && companyId && expected !== companyId);
  } catch {
    return false; // outside a request (scripts, tests)
  }
}
