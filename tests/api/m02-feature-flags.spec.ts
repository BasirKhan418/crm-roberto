/**
 * M02/T3: every M02 route answers 403 "Feature disabled" when the company's feature is off.
 * Uses Beta only (other API specs use Alpha) and restores the flags afterwards.
 */
import { expect, test } from "@playwright/test";

import { as, beta, send, setFeatureFlags } from "./helpers";

test.describe.configure({ mode: "serial" });

const CUSTOM_FIELD_CALLS: Array<[method: "GET" | "POST" | "PATCH" | "PUT", url: string]> = [
  ["GET", "/api/custom-fields?entity=client"],
  ["POST", "/api/custom-fields"],
  ["PATCH", `/api/custom-fields/${beta.customFields.siteCode}`],
  ["POST", `/api/custom-fields/${beta.customFields.siteCode}/archive`],
  ["POST", `/api/custom-fields/${beta.customFields.siteCode}/restore`],
  ["PUT", "/api/custom-fields/reorder"],
];

test.describe("customFields feature off", () => {
  test.beforeAll(async ({ request }) => {
    await setFeatureFlags(request, beta, { customFields: false });
  });
  test.afterAll(async ({ request }) => {
    await setFeatureFlags(request, beta, { customFields: true });
  });

  for (const [method, url] of CUSTOM_FIELD_CALLS) {
    test(`${method} ${url} → 403 Feature disabled`, async ({ request }) => {
      const response = await send(request, method, url, as(beta), {});
      expect(response.status()).toBe(403);
      expect((await response.json()).message).toBe("Feature disabled");
    });
  }
});

const WORKFLOW_CALLS: Array<[method: "GET" | "POST" | "PATCH", url: string]> = [
  ["GET", "/api/workflows?entity=quote"],
  ["POST", "/api/workflows"],
  ["GET", `/api/workflows/${beta.workflows.quote}`],
  ["PATCH", `/api/workflows/${beta.workflows.quote}`],
  ["POST", `/api/workflows/${beta.workflows.supplier}/activate`],
  ["POST", `/api/workflows/${beta.workflows.supplier}/deactivate`],
  ["POST", "/api/workflows/transition"],
  // M02/F6 (D47)
  ["GET", `/api/workflows/history?entity=quote&recordId=${beta.quotes.draft}`],
];

test.describe("workflows feature off", () => {
  test.beforeAll(async ({ request }) => {
    await setFeatureFlags(request, beta, { workflows: false });
  });
  test.afterAll(async ({ request }) => {
    await setFeatureFlags(request, beta, { workflows: true });
  });

  for (const [method, url] of WORKFLOW_CALLS) {
    test(`${method} ${url} → 403 Feature disabled`, async ({ request }) => {
      const body = url.endsWith("/transition") ? { entity: "quote", recordId: beta.quotes.draft, to: "approved", comment: "x" } : {};
      const response = await send(request, method, url, as(beta), body);
      expect(response.status()).toBe(403);
      expect((await response.json()).message).toBe("Feature disabled");
    });
  }
});

// Universal Planning (18 Dec 2026): planning, assignments and absences are open to every sector with businessCenter,
// construction or not. Reads only: Beta's seeded rows stay untouched.
const PLANNING_CALLS: Array<[method: "GET", url: string]> = [
  ["GET", "/api/planning?from=2026-12-01&to=2026-12-07&granularity=week"],
  ["GET", "/api/planning/board?from=2026-12-01&to=2026-12-07"],
  ["GET", `/api/projects/${beta.projects.inProgress}/assignments`],
  ["GET", "/api/absences"],
  ["GET", "/api/absences?scope=team"],
];

// ── M03: businessCenter feature off (kept in this serial file: Beta's flags are toggled here only) ──
const BUSINESS_CENTER_CALLS: Array<[method: "GET" | "POST" | "PATCH" | "DELETE", url: string]> = [
  ["GET", "/api/projects"],
  ["POST", "/api/projects"],
  ["GET", `/api/projects/${beta.projects.draft}`],
  ["PATCH", `/api/projects/${beta.projects.draft}`],
  ["DELETE", `/api/projects/${beta.projects.draft}`],
  ["POST", `/api/projects/${beta.projects.draft}/status`],
  ["GET", `/api/projects/${beta.projects.inProgress}/summary`],
  ["POST", `/api/projects/${beta.projects.inProgress}/links`],
  ["DELETE", `/api/projects/${beta.projects.inProgress}/links`],
  ["GET", "/api/calendar?from=2026-12-01&to=2026-12-31"],
  ["POST", "/api/calendar"],
  ["PATCH", `/api/calendar/${beta.calendar.appointment}`],
  ["DELETE", `/api/calendar/${beta.calendar.appointment}`],
  ["GET", "/api/calendar/feed-token"],
  ["POST", "/api/calendar/feed-token"],
  ["DELETE", "/api/calendar/feed-token"],
  ["GET", "/api/tasks"],
  ["POST", "/api/tasks"],
  ["GET", "/api/tasks/supervision"],
  ["GET", "/api/tasks/assignees"],
  ["GET", `/api/tasks/${beta.tasks.overdue}`],
  ["PATCH", `/api/tasks/${beta.tasks.overdue}`],
  ["DELETE", `/api/tasks/${beta.tasks.overdue}`],
  ["POST", `/api/tasks/${beta.tasks.overdue}/status`],
  ["POST", `/api/tasks/${beta.tasks.overdue}/delegate`],
  ["POST", `/api/tasks/${beta.tasks.overdue}/comments`],
  ["PATCH", `/api/tasks/${beta.tasks.overdue}/comments/${beta.tasks.comment}`],
  ["DELETE", `/api/tasks/${beta.tasks.overdue}/comments/${beta.tasks.comment}`],
  ["GET", "/api/documents"],
  ["POST", "/api/documents"],
  ["POST", "/api/documents/upload-url"],
  ["GET", `/api/documents/${beta.documents.sitePlan}`],
  ["PATCH", `/api/documents/${beta.documents.sitePlan}`],
  ["DELETE", `/api/documents/${beta.documents.sitePlan}`],
  ["POST", `/api/documents/${beta.documents.sitePlan}/versions`],
  ["GET", `/api/documents/${beta.documents.sitePlan}/versions/${beta.documents.sitePlanV1}/download`],
  ["GET", `/api/projects/${beta.projects.inProgress}/decisions`],
  ["POST", `/api/projects/${beta.projects.inProgress}/decisions`],
  ["PATCH", `/api/projects/${beta.projects.inProgress}/decisions/${beta.decisions.recent}`],
  ["DELETE", `/api/projects/${beta.projects.inProgress}/decisions/${beta.decisions.recent}`],
  ["GET", `/api/share-links?resourceType=document_version&resourceId=${beta.documents.sitePlan}`],
  ["POST", "/api/share-links"],
  ["DELETE", `/api/share-links/${beta.share.active}`],
  ["POST", `/api/share-links/${beta.share.active}/email`],
  ["GET", "/api/time-entries"],
  ["POST", "/api/time-entries"],
  ["PATCH", `/api/time-entries/${beta.timeEntries.manager}`],
  ["DELETE", `/api/time-entries/${beta.timeEntries.manager}`],
  ["GET", `/api/projects/${beta.projects.inProgress}/profitability`],
  ["GET", "/api/profitability?groupBy=client"],
  ["PATCH", `/api/settings/users/${beta.users.technician!.id}/cost-rate`],
  ["GET", "/api/dashboard/today-tasks"],
  ["GET", "/api/dashboard/upcoming"],
  ["GET", `/api/clients/${beta.clients[2]}/projects`],
  // Universal Planning (18 Dec 2026): planning, assignments and absences follow businessCenter.
  ...PLANNING_CALLS,
  ["POST", `/api/projects/${beta.projects.inProgress}/assignments`],
  ["POST", "/api/absences"],
];

test.describe("businessCenter feature off", () => {
  test.beforeAll(async ({ request }) => {
    await setFeatureFlags(request, beta, { businessCenter: false });
  });
  test.afterAll(async ({ request }) => {
    await setFeatureFlags(request, beta, { businessCenter: true });
  });

  for (const [method, url] of BUSINESS_CENTER_CALLS) {
    test(`${method} ${url} → 403 Feature disabled`, async ({ request }) => {
      const response = await send(request, method, url, as(beta), {});
      expect(response.status()).toBe(403);
      expect((await response.json()).message).toBe("Feature disabled");
    });
  }

  test("GET /api/sidebar lists no Business Center entry", async ({ request }) => {
    for (const role of ["administrator", "technician"] as const) {
      const response = await send(request, "GET", "/api/sidebar", as(beta, role));
      expect(response.status()).toBe(200);
      expect(await response.json()).toEqual({ success: true, items: [] });
    }
  });

  test("project workflow transition/history → 403 Feature disabled (workflows stay on)", async ({ request }) => {
    const transition = await send(request, "POST", "/api/workflows/transition", as(beta), { entity: "project", recordId: beta.projects.draft, to: "x" });
    expect(transition.status()).toBe(403);
    const history = await send(request, "GET", `/api/workflows/history?entity=project&recordId=${beta.projects.draft}`, as(beta));
    expect(history.status()).toBe(403);
  });

  test("ICS feed of a company with the Business Center off → 404 (M03/B3)", async ({ request }) => {
    const response = await send(request, "GET", `/api/calendar/ics/${beta.calendar.feedToken}`);
    expect(response.status()).toBe(404);
  });

  test("public share link of a company with the Business Center off → 404 (M03/B5)", async ({ request }) => {
    expect((await send(request, "GET", `/api/share/${beta.share.activeToken}`)).status()).toBe(404);
    expect((await send(request, "GET", `/api/share/${beta.share.activeToken}/download`)).status()).toBe(404);
  });

  test("task workflow transition/history → 403 Feature disabled (M03/B2)", async ({ request }) => {
    const transition = await send(request, "POST", "/api/workflows/transition", as(beta), { entity: "task", recordId: beta.tasks.overdue, to: "x" });
    expect(transition.status()).toBe(403);
    const history = await send(request, "GET", `/api/workflows/history?entity=task&recordId=${beta.tasks.overdue}`, as(beta));
    expect(history.status()).toBe(403);
  });
});

// ── M04: construction feature off (Beta's default: never toggled, so nothing to restore) ──
const CONSTRUCTION_CALLS: Array<["GET" | "POST" | "PUT" | "PATCH" | "DELETE", string]> = [
  ["GET", "/api/tenders"],
  ["POST", "/api/tenders"],
  ["POST", "/api/tenders/upload-presign"],
  ["GET", `/api/tenders/${beta.tenders.review}`],
  ["DELETE", `/api/tenders/${beta.tenders.review}`],
  ["GET", `/api/tenders/${beta.tenders.review}/status`],
  ["GET", `/api/tenders/${beta.tenders.review}/original`],
  ["POST", `/api/tenders/${beta.tenders.review}/retry`],
  ["PATCH", `/api/tenders/${beta.tenders.review}/rows`],
  ["POST", `/api/tenders/${beta.tenders.review}/reset-row`],
  ["POST", `/api/tenders/${beta.tenders.review}/validate`],
  ["POST", `/api/quotes/${beta.quoteProject.quote}/create-project`],
  ["GET", `/api/projects/${beta.quoteProject.project}/work-items`],
  ["PATCH", `/api/work-items/${beta.quoteProject.workItems[1]}`],
  // M05/B1 – B2: planning and absences left this list (Universal Planning spec, 18 Dec 2026): they belong to
  // businessCenter for every sector, see PLANNING_CALLS below.
  // M05/B3
  ["GET", "/api/checklists/templates"],
  ["POST", "/api/checklists/templates"],
  ["PATCH", `/api/checklists/templates/${beta.checklists.template}`],
  ["DELETE", `/api/checklists/templates/${beta.checklists.template}`],
  ["POST", "/api/checklists/upload-presign"],
  ["GET", `/api/checklists/${beta.checklists.today}`],
  ["PATCH", `/api/checklists/${beta.checklists.today}/items/default-helmets`],
  ["GET", `/api/checklists/${beta.checklists.today}/items/default-helmets/photo`],
  ["POST", `/api/checklists/${beta.checklists.today}/complete`],
  ["GET", `/api/projects/${beta.projects.inProgress}/checklists`],
  ["POST", `/api/projects/${beta.projects.inProgress}/checklists`],
  // M05/B5
  ["GET", "/api/reminder-rules"],
  ["PUT", "/api/reminder-rules"],
  ["GET", `/api/projects/${beta.projects.inProgress}/reminder-rules`],
  ["PUT", `/api/projects/${beta.projects.inProgress}/reminder-rules`],
  // M06/B3
  ["GET", "/api/materials"],
  ["POST", "/api/materials"],
  ["GET", `/api/materials/${beta.materials.cement}`],
  ["PATCH", `/api/materials/${beta.materials.cement}`],
  ["DELETE", `/api/materials/${beta.materials.cement}`],
  ["GET", `/api/materials/${beta.materials.cement}/movements`],
  ["POST", `/api/materials/${beta.materials.cement}/adjust`],
  ["POST", `/api/materials/${beta.materials.cement}/receive`],
  ["GET", `/api/projects/${beta.projects.inProgress}/material-requirements`],
  ["POST", `/api/projects/${beta.projects.inProgress}/material-requirements`],
  ["POST", `/api/projects/${beta.projects.inProgress}/material-requirements/from-work-items`],
  ["PATCH", `/api/projects/${beta.projects.inProgress}/material-requirements/${beta.requirements.stocked}`],
  ["DELETE", `/api/projects/${beta.projects.inProgress}/material-requirements/${beta.requirements.stocked}`],
  ["POST", `/api/projects/${beta.projects.inProgress}/material-requirements/${beta.requirements.stocked}/reserve`],
  ["POST", `/api/projects/${beta.projects.inProgress}/material-requirements/${beta.requirements.stocked}/release`],
  ["POST", `/api/projects/${beta.projects.inProgress}/material-requirements/${beta.requirements.stocked}/consume`],
  ["GET", `/api/projects/${beta.projects.inProgress}/materials/overview`],
  // end M06/B3
  // M06/B4
  ["GET", "/api/purchase-orders"],
  ["POST", "/api/purchase-orders"],
  ["POST", "/api/purchase-orders/from-shortages"],
  ["GET", "/api/purchase-orders/delivery-preview"],
  ["GET", `/api/purchase-orders/${beta.purchaseOrders.draft}`],
  ["PATCH", `/api/purchase-orders/${beta.purchaseOrders.draft}`],
  ["DELETE", `/api/purchase-orders/${beta.purchaseOrders.draft}`],
  ["POST", `/api/purchase-orders/${beta.purchaseOrders.draft}/submit`],
  ["POST", `/api/purchase-orders/${beta.purchaseOrders.draft}/approve`],
  ["POST", `/api/purchase-orders/${beta.purchaseOrders.draft}/reject`],
  ["POST", `/api/purchase-orders/${beta.purchaseOrders.draft}/cancel`],
  ["POST", `/api/purchase-orders/${beta.purchaseOrders.draft}/send`],
  ["GET", `/api/purchase-orders/${beta.purchaseOrders.draft}/pdf`],
  ["POST", `/api/purchase-orders/${beta.purchaseOrders.draft}/receipts`],
  ["POST", `/api/purchase-orders/${beta.purchaseOrders.draft}/close-short`],
  // Client spec 21 Dec 2026 §5.5: goods receipt (mobile), its photo / signature, the orders awaiting delivery.
  ["POST", `/api/purchase-orders/${beta.purchaseOrders.draft}/goods-receipt`],
  ["GET", `/api/purchase-orders/${beta.purchaseOrders.draft}/receipts/${beta.purchaseOrders.draft}/photo`],
  ["GET", `/api/purchase-orders/${beta.purchaseOrders.draft}/receipts/${beta.purchaseOrders.draft}/signature`],
  ["GET", "/api/purchase-orders/open-for-receipt"],
  // end M06/B4
  // M06/B5
  ["GET", `/api/projects/${beta.projects.inProgress}/media`],
  ["POST", `/api/projects/${beta.projects.inProgress}/media`],
  ["POST", `/api/projects/${beta.projects.inProgress}/media/presign`],
  ["GET", `/api/projects/${beta.projects.inProgress}/media/${beta.media.before}`],
  ["PATCH", `/api/projects/${beta.projects.inProgress}/media/${beta.media.before}`],
  ["DELETE", `/api/projects/${beta.projects.inProgress}/media/${beta.media.before}`],
  ["GET", `/api/projects/${beta.projects.inProgress}/media/${beta.media.before}/file?variant=thumb`],
  ["POST", `/api/projects/${beta.projects.inProgress}/media/${beta.media.before}/reprocess`],
  ["GET", `/api/projects/${beta.projects.inProgress}/timeline`],
  // end M06/B5
  // M06/B6
  ["GET", `/api/projects/${beta.projects.inProgress}/threads`],
  ["POST", `/api/projects/${beta.projects.inProgress}/threads`],
  ["GET", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}`],
  ["PATCH", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}`],
  ["GET", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}/messages`],
  ["POST", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}/messages`],
  ["PATCH", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}/messages/${beta.chat.internalMessage}`],
  ["DELETE", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}/messages/${beta.chat.internalMessage}`],
  ["GET", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}/messages/${beta.chat.internalMessage}/attachments/0`],
  ["POST", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}/read`],
  ["POST", `/api/projects/${beta.projects.inProgress}/threads/${beta.chat.internalThread}/upload-presign`],
  ["GET", `/api/projects/${beta.projects.inProgress}/external-participants`],
  ["POST", `/api/projects/${beta.projects.inProgress}/external-participants`],
  ["PATCH", `/api/projects/${beta.projects.inProgress}/external-participants/${beta.chat.participant}`],
  ["POST", `/api/projects/${beta.projects.inProgress}/external-participants/${beta.chat.participant}/revoke`],
  ["POST", `/api/projects/${beta.projects.inProgress}/external-participants/${beta.chat.participant}/renew`],
  // end M06/B6
  // M07/B3
  ["GET", `/api/projects/${beta.m07.multiVatProject}/work-items/${beta.m07.multiVatItems[0]}/progress`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/work-items/${beta.m07.multiVatItems[0]}/progress`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/progress/batch`],
  ["GET", `/api/projects/${beta.m07.multiVatProject}/progress/summary`],
  // end M07/B3
  // M07/B4
  ["GET", `/api/projects/${beta.m07.multiVatProject}/amendments`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/amendments`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/amendments/report`],
  ["GET", `/api/projects/${beta.m07.multiVatProject}/amendments/${beta.m07.reportedAmendment}`],
  ["PATCH", `/api/projects/${beta.m07.multiVatProject}/amendments/${beta.m07.reportedAmendment}`],
  ["DELETE", `/api/projects/${beta.m07.multiVatProject}/amendments/${beta.m07.reportedAmendment}`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/amendments/${beta.m07.reportedAmendment}/send`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/amendments/${beta.m07.reportedAmendment}/cancel`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/amendments/${beta.m07.reportedAmendment}/reopen`],
  ["GET", `/api/projects/${beta.m07.multiVatProject}/amendments/${beta.m07.reportedAmendment}/pdf`],
  // end M07/B4
  // M07/B5: project billing (the credit-note route is not feature-gated: invoices are not, M07-D16)
  ["GET", `/api/projects/${beta.m07.multiVatProject}/billing/summary`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/billing/preview`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/billing/issue`],
  ["GET", `/api/projects/${beta.m07.multiVatProject}/billing/schedule`],
  ["PUT", `/api/projects/${beta.m07.multiVatProject}/billing/schedule`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/billing/schedule/${beta.m07.scheduleEntries[0]}/skip`],
  // end M07/B5
  // M07/B6: Beta has construction OFF → every completion route answers 403 before any lookup (any id).
  ["GET", `/api/projects/${beta.projects.inProgress}/completion-reports`],
  ["POST", `/api/projects/${beta.projects.inProgress}/completion-reports`],
  ["GET", `/api/projects/${beta.m07.multiVatProject}/completion-reports/${beta.m07.completionReport}`],
  ["PATCH", `/api/projects/${beta.m07.multiVatProject}/completion-reports/${beta.m07.completionReport}`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/completion-reports/${beta.m07.completionReport}/sign-onsite`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/completion-reports/${beta.m07.completionReport}/send-remote`],
  ["POST", `/api/projects/${beta.m07.multiVatProject}/completion-reports/${beta.m07.completionReport}/new-version`],
  ["GET", `/api/projects/${beta.m07.multiVatProject}/completion-reports/${beta.m07.completionReport}/pdf`],
  ["PATCH", `/api/projects/${beta.m07.multiVatProject}/completion-reports/${beta.m07.completionReport}/reservations/${beta.m07.completionReservation}/resolve`],
  // end M07/B6
  // M08/B3: the construction dashboard answers 403 "Feature disabled" before any query parsing.
  ["GET", "/api/construction/dashboard"],
  // end M08/B3
];

test.describe("construction feature off (Beta): planning and absences stay open", () => {
  for (const [method, url] of PLANNING_CALLS) {
    test(`${method} ${url} → 200 without the construction module`, async ({ request }) => {
      const response = await send(request, method, url, as(beta), {});
      expect(response.status(), await response.text()).toBe(200);
    });
  }
});

test.describe("construction feature off (Beta)", () => {
  for (const [method, url] of CONSTRUCTION_CALLS) {
    test(`${method} ${url} → 403 Feature disabled`, async ({ request }) => {
      const response = await send(request, method, url, as(beta), {});
      expect(response.status()).toBe(403);
      expect((await response.json()).message).toBe("Feature disabled");
    });
  }
});
