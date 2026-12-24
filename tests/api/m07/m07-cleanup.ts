/**
 * M07 (lead request after CI 47252183109): M07 specs must leave the SEEDED lists' first pages as they found them,
 * because CI runs api + security + e2e + a11y against ONE server. Seeded rows checked by existing specs:
 *  - /projects (20 per page, updatedAt desc): every project an M07 spec creates is soft-deleted at the end
 *    (DELETE /api/projects/[id]; every M07 project is created as a draft, and a draft can be deleted even with issued
 *    invoices — canDeleteProject() looks at the status only). A non-draft project is cancelled first.
 *  - /quotes (number desc, DEV-<this year>-…; the quote number year cannot be backdated): the own quote is deleted
 *    as soon as the project exists (or at the end when the spec still reads it).
 * Only Alpha records the calling spec created are touched. Statuses 404 (already gone) are accepted.
 */
import { expect, type APIRequestContext } from "@playwright/test";

import mongoose from "mongoose";

import { alpha, as, send } from "../helpers";
import { withTestDb } from "../test-db";

/** Deletes an own quote (after create-project nothing of the project reads it back). */
export async function removeOwnQuote(request: APIRequestContext, quoteId: string | null | undefined): Promise<void> {
  if (!quoteId) return;
  const response = await send(request, "DELETE", `/api/quotes/${quoteId}`, as(alpha));
  // Client report 24 Dec 2026 P2-08: an accepted quote, or one with a project, cannot be deleted by anybody. The spec's
  // own quote is then taken out of the test database directly, so the seeded lists stay as they were.
  if (response.status() === 409 && ((await response.json()) as { code?: string }).code === "quote_locked") {
    await withTestDb((db) => db.collection("quotes").deleteOne({ _id: new mongoose.Types.ObjectId(quoteId), companyId: new mongoose.Types.ObjectId(alpha.id) }));
    return;
  }
  expect([200, 404], `delete own quote ${quoteId}: ${await response.text()}`).toContain(response.status());
}

/** Soft-deletes an own project (draft or cancelled; any other status is cancelled first). */
export async function removeOwnProject(request: APIRequestContext, projectId: string | null | undefined): Promise<void> {
  if (!projectId) return;
  let response = await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha));
  if (response.status() === 409) {
    const cancelled = await send(request, "POST", `/api/projects/${projectId}/status`, as(alpha), { to: "cancelled" });
    expect([200, 404], `cancel own project ${projectId}: ${await cancelled.text()}`).toContain(cancelled.status());
    response = await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha));
  }
  expect([200, 404], `delete own project ${projectId}: ${await response.text()}`).toContain(response.status());
}
