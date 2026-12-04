/**
 * M07/T3 (agent B, Wave 3): the route × case cells Wave 1 left open (audit in the Wave 3 report), on records this
 * spec creates on Alpha (own quote → draft project with the technician on the team; own completion project; all
 * deleted afterwards where the API allows it). Never the seeded projects; Beta ids are only read (404 expected).
 * - progress history GET: 404 for Beta's project / Beta's work item / another project's work item / a section;
 * - removed work items (an accepted amendment removes the whole quantity) refuse progress: 409 single and batch,
 *   nothing saved; a batch entry naming Beta's work item → 400 on entries.<i>.workItemId;
 * - amendments: PATCH 400 field paths; 403 by role on cancel / reopen / pdf / DELETE; 404 unknown and Beta ids on
 *   PATCH / DELETE / send / cancel / reopen / pdf; pdf of a draft → 404 amendments.pdfNotAvailable;
 * - reopen happy path: an EXPIRED amendment (status set in the test DB, as the daily expiry pass does) → 410 on the
 *   link; reopen → draft with the SAME number; resend keeps the number and issues a new link; the old link is dead;
 * - credit note: 403 for every role without invoices:manage (nothing created);
 * - completion: send-remote 403 for roles without completion:manage; 400 / 404 cases.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { SIGNATURE_DATA_URL } from "../../fixtures/signatures/signature";
import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";
import { amendmentTokenFor, createOwnProject, deleteOwnProject, signaturePng, uniqueEmail, type OwnProject } from "./b34-fixtures";
import { ADD_LINE, amendmentOne, draftAmendment, sentAmendment, setOwnRecord } from "./m07-t3-helpers";
import { removeOwnProject } from "./m07-cleanup";

const PAST_DAY = `${new Date().getUTCFullYear() - 1}-11-15`;
const FUTURE_DAY = `${new Date().getUTCFullYear() + 1}-12-31`;

let own: OwnProject | null = null;
const progressUrl = (workItemId: string, projectId = own!.projectId) => `/api/projects/${projectId}/work-items/${workItemId}/progress`;
const amendments = () => `/api/projects/${own!.projectId}/amendments`;
const historyTotal = async (request: APIRequestContext, workItemId: string) => (await (await send(request, "GET", progressUrl(workItemId), as(alpha))).json()).pagination.total as number;

/** Projects this spec creates, soft-deleted at the end (m07-cleanup: the seeded /projects page 1 stays as it was). */
const ownProjects: string[] = [];

test.afterAll(async ({ request }) => {
  for (const id of ownProjects) await removeOwnProject(request, id);
});

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  own = await createOwnProject(request, "T3 route gaps");
});

test.afterAll(async ({ request }) => {
  await deleteOwnProject(request, own);
});

test("progress history GET: 404 for Beta's project, Beta's work item, another project's item, a section; standard user off the team → 404", async ({ request }) => {
  await expectStatus(await send(request, "GET", progressUrl(beta.m07.multiVatItems[0], beta.m07.multiVatProject), as(alpha)), 404, "__i18n__:projects.notFound");
  for (const workItemId of [beta.m07.multiVatItems[0], alpha.m07.multiVatItems[0], own!.section, UNKNOWN_ID, "nope"]) {
    await expectStatus(await send(request, "GET", progressUrl(workItemId), as(alpha)), 404, "__i18n__:progress.workItemNotFound");
  }
  await expectStatus(await send(request, "GET", progressUrl(own!.wi1), as(alpha, "standard_user")), 404, "__i18n__:projects.notFound");
  // Readers of the project may read the history (view for every CRM role on the team or with company-wide access).
  for (const role of ["technician", "secretary", "read_only", "manager"] as const) expect((await send(request, "GET", progressUrl(own!.wi1), as(alpha, role))).status(), role).toBe(200);
});

test("batch: Beta's project → 404; an entry naming Beta's work item → 400 entries.0.workItemId; nothing saved", async ({ request }) => {
  await expectStatus(
    await send(request, "POST", `/api/projects/${beta.m07.multiVatProject}/progress/batch`, as(alpha), { entries: [{ workItemId: beta.m07.multiVatItems[0], mode: "percent", value: 10 }] }),
    404,
    "__i18n__:projects.notFound"
  );
  const before = await historyTotal(request, own!.wi1);
  const response = await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, as(alpha, "technician"), {
    entries: [
      { workItemId: own!.wi1, mode: "percent", value: 10 },
      { workItemId: beta.m07.multiVatItems[0], mode: "percent", value: 10 },
    ],
  });
  const body = await expectValidationError(response, "entries.1.workItemId");
  expect(body.message).toBe("__i18n__:progress.workItemNotFound");
  expect(await historyTotal(request, own!.wi1)).toBe(before);
});

test("a work item removed by an accepted amendment refuses progress: 409 single and in a batch (all-or-nothing)", async ({ request }) => {
  const { token } = await sentAmendment(request, own!.projectId, [{ action: "remove", workItemId: own!.wi2, quantityDelta: -8 }], "T3 remove 1.2");
  const accepted = await send(request, "POST", `/api/public/amendment/${token}/accept`, {}, { signerName: "Client T3", signatureDataUrl: await signaturePng() });
  expect(accepted.status(), await accepted.text()).toBe(200);
  const items = (await (await send(request, "GET", `/api/projects/${own!.projectId}/work-items`, as(alpha, "manager"))).json()).items as Array<{ _id: string; status: string; contractQuantity: number }>;
  expect(items.find((item) => item._id === own!.wi2)).toMatchObject({ status: "removed", contractQuantity: 0 });

  await expectStatus(await send(request, "POST", progressUrl(own!.wi2), as(alpha, "technician"), { mode: "percent", value: 10 }), 409, "__i18n__:progress.workItemRemoved");
  const before = await historyTotal(request, own!.wi1);
  const batch = await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, as(alpha, "technician"), {
    entries: [
      { workItemId: own!.wi1, mode: "percent", value: 20 },
      { workItemId: own!.wi2, mode: "quantity", value: 1 },
    ],
  });
  expect(batch.status(), await batch.text()).toBe(409);
  expect((await batch.json()).message).toBe("__i18n__:progress.workItemRemoved");
  expect(await historyTotal(request, own!.wi1)).toBe(before);
  // A new amendment cannot modify the removed item either (FinanceError WORKITEM_REMOVED → 409, finance-http.ts).
  const total = (await (await send(request, "GET", amendments(), as(alpha))).json()).pagination.total as number;
  await expectStatus(await send(request, "POST", amendments(), as(alpha, "manager"), { title: "x", lines: [{ action: "modify_quantity", workItemId: own!.wi2, quantityDelta: 1 }] }), 409, "__i18n__:amendments.workItemRemoved");
  expect((await (await send(request, "GET", amendments(), as(alpha))).json()).pagination.total).toBe(total);
});

test("amendments: PATCH 400 field paths; 403 by role on cancel / reopen / pdf / DELETE; 404 unknown and Beta ids on every amendment route", async ({ request }) => {
  const created = await draftAmendment(request, own!.projectId, [ADD_LINE], "T3 roles");
  const url = `${amendments()}/${created._id}`;
  await expectValidationError(await send(request, "PATCH", url, as(alpha, "manager"), { title: "" }), "title");
  await expectValidationError(await send(request, "PATCH", url, as(alpha, "manager"), { lines: [{ action: "explode", quantityDelta: 1 }] }), "lines.0.action");
  await expectValidationError(await send(request, "PATCH", url, as(alpha, "manager"), { lines: [{ ...ADD_LINE, vatRate: 250 }] }), "lines.0.vatRate");
  await expectValidationError(await send(request, "PATCH", url, as(alpha, "manager"), { reportMediaIds: [beta.media.before] }), "reportMediaIds");

  // amendments: technician create only, secretary / read_only view only, standard_user nothing.
  for (const role of ["technician", "secretary", "read_only", "standard_user"] as const) {
    await expectStatus(await send(request, "POST", `${url}/cancel`, as(alpha, role), {}), 403);
    await expectStatus(await send(request, "POST", `${url}/reopen`, as(alpha, role), {}), 403);
    await expectStatus(await send(request, "POST", `${url}/send`, as(alpha, role), { recipients: ["x@customer.test"] }), 403);
    await expectStatus(await send(request, "DELETE", url, as(alpha, role)), 403);
  }
  await expectStatus(await send(request, "GET", `${url}/pdf`, as(alpha, "standard_user")), 403);
  // A draft has no PDF yet.
  await expectStatus(await send(request, "GET", `${url}/pdf`, as(alpha, "manager")), 404, "__i18n__:amendments.pdfNotAvailable");
  await expectStatus(await send(request, "GET", `${url}/pdf?version=signed`, as(alpha, "manager")), 404, "__i18n__:amendments.pdfNotAvailable");

  for (const id of [UNKNOWN_ID, "nope", beta.m07.sentAmendment, beta.m07.reportedAmendment, alpha.m07.reportedAmendment]) {
    const other = `${amendments()}/${id}`;
    const label = `amendment ${id}`;
    await expectStatus(await send(request, "PATCH", other, as(alpha, "manager"), { title: "Cross" }), 404, "__i18n__:amendments.notFound");
    await expectStatus(await send(request, "DELETE", other, as(alpha, "manager")), 404, "__i18n__:amendments.notFound");
    await expectStatus(await send(request, "POST", `${other}/send`, as(alpha, "manager"), { recipients: ["x@customer.test"] }), 404, "__i18n__:amendments.notFound");
    await expectStatus(await send(request, "POST", `${other}/cancel`, as(alpha, "manager"), {}), 404, "__i18n__:amendments.notFound");
    await expectStatus(await send(request, "POST", `${other}/reopen`, as(alpha, "manager"), {}), 404, "__i18n__:amendments.notFound");
    const pdf = await send(request, "GET", `${other}/pdf`, as(alpha, "manager"));
    expect(pdf.status(), label).toBe(404);
  }
  // The draft itself is unchanged by all of the above.
  expect(amendmentOne.parse(await (await send(request, "GET", url, as(alpha, "manager"))).json()).item).toMatchObject({ status: "draft", title: created.title, number: null });
  // reopen is only for expired amendments.
  await expectStatus(await send(request, "POST", `${url}/reopen`, as(alpha, "manager"), {}), 409, "__i18n__:amendments.invalidTransition");
});

test("reopen: expired → 410 on the link; reopen → draft with the same number; resend keeps the number, issues a new link, the old link is dead", async ({ request }) => {
  const { id, number, token } = await sentAmendment(request, own!.projectId, [ADD_LINE], "T3 reopen");
  // The daily expiry pass sets status "expired" once validUntil has passed (tests/integration/construction/b4-amendments.test.ts).
  await setOwnRecord("amendments", id, { status: "expired", "signing.tokenExpiresAt": new Date(Date.now() - 60_000) });
  const expired = await send(request, "GET", `/api/public/amendment/${token}`);
  expect(expired.status()).toBe(410);
  expect(await expired.json()).toMatchObject({ error: "expired", message: "__i18n__:amendments.public.expired" });
  await expectStatus(await send(request, "POST", `/api/public/amendment/${token}/accept`, {}, { signerName: "Late", signatureDataUrl: await signaturePng() }), 410);
  const view = amendmentOne.parse(await (await send(request, "GET", `${amendments()}/${id}`, as(alpha, "manager"))).json()).item;
  expect(view).toMatchObject({ status: "expired", number });
  expect(view.allowedActions).toContain("reopen");

  await expectStatus(await send(request, "POST", `${amendments()}/${id}/reopen`, as(alpha, "technician"), {}), 403);
  const reopened = await send(request, "POST", `${amendments()}/${id}/reopen`, as(alpha, "manager"), { status: "accepted", number: "AVN-1999-999" });
  expect(reopened.status(), await reopened.text()).toBe(200);
  const draft = amendmentOne.parse(await reopened.json()).item;
  expect(draft).toMatchObject({ status: "draft", number, appliedAt: null, signing: { decision: null } });
  expect(draft.allowedActions).toContain("send");
  await expectStatus(await send(request, "POST", `${amendments()}/${id}/reopen`, as(alpha, "manager"), {}), 409, "__i18n__:amendments.invalidTransition");
  // While it is a draft again, the old link is not usable.
  expect((await send(request, "GET", `/api/public/amendment/${token}`)).status()).toBe(410);

  const recipient = uniqueEmail("t3-resend");
  const resent = await send(request, "POST", `${amendments()}/${id}/send`, as(alpha, "manager"), { recipients: [recipient] });
  expect(resent.status(), await resent.text()).toBe(200);
  expect(amendmentOne.parse(await resent.json()).item).toMatchObject({ status: "sent", number });
  const fresh = await amendmentTokenFor(request, recipient);
  expect(fresh).not.toBe(token);
  const open = await send(request, "GET", `/api/public/amendment/${fresh}`);
  expect(open.status(), await open.text()).toBe(200);
  expect((await open.json()).amendment).toMatchObject({ number, status: "sent" });
  // The previous token's hash was replaced: unknown.
  expect((await send(request, "GET", `/api/public/amendment/${token}`)).status()).toBe(404);
  expect((await send(request, "POST", `/api/public/amendment/${token}/refuse`, {}, { reason: "old link" })).status()).toBe(404);
  // Clean up: cancel it.
  expect((await send(request, "POST", `${amendments()}/${id}/cancel`, as(alpha, "manager"), {})).status()).toBe(200);
});

test("credit note: 403 for every role without invoices:manage; nothing created", async ({ request }) => {
  const issued = await send(request, "POST", `/api/projects/${own!.projectId}/billing/issue`, as(alpha), { kind: "advance", mode: "percent", value: 10, date: PAST_DAY, dueDate: FUTURE_DAY });
  expect(issued.status(), await issued.text()).toBe(201);
  const invoiceId = (await issued.json()).item._id as string;
  for (const role of ["technician", "secretary", "read_only", "standard_user"] as const) {
    await expectStatus(await send(request, "POST", `/api/invoices/${invoiceId}/credit-note`, as(alpha, role), { amountExclTax: 100, reason: "Role check" }), 403);
  }
  const summary = (await (await send(request, "GET", `/api/projects/${own!.projectId}/billing/summary`, as(alpha))).json()).item as { creditNotes: unknown[]; invoices: Array<{ id: string; credited: number }> };
  expect(summary.creditNotes).toEqual([]);
  expect(summary.invoices.find((row) => row.id === invoiceId)?.credited).toBe(0);
  // The manager may (invoices:manage): 201.
  const credit = await send(request, "POST", `/api/invoices/${invoiceId}/credit-note`, as(alpha, "manager"), { amountExclTax: 100, reason: "Manager credit" });
  expect(credit.status(), await credit.text()).toBe(201);
  expect((await credit.json()).item.invoiceNumber).toMatch(/^AV-\d{4}-\d{3,}$/);
});

test.describe("completion", () => {
  let projectId = "";
  let reportId = "";
  const base = () => `/api/projects/${projectId}/completion-reports`;
  const statusCompletion = z.object({ success: z.literal(true), item: z.object({ status: z.string(), sentTo: z.array(z.string()) }).passthrough() }).strict();

  test.beforeAll(async ({ request }) => {
    const project = await send(request, "POST", "/api/projects", as(alpha), { name: "T3 completion gaps", clientId: alpha.clients[0], supervisorId: alpha.users.technician!.id });
    expect(project.status(), await project.text()).toBe(201);
    projectId = String((await project.json()).item._id);
    ownProjects.push(projectId);
    const created = await send(request, "POST", base(), as(alpha, "manager"), { summary: "T3" });
    expect(created.status(), await created.text()).toBe(201);
    reportId = String((await created.json()).item._id);
  });

  test("send-remote: 403 without completion:manage; 400 bodies; 404 unknown / Beta report ids; then 200 and a draft-only PATCH → 409", async ({ request }) => {
    const url = `${base()}/${reportId}/send-remote`;
    for (const role of ["technician", "secretary", "read_only"] as const) await expectStatus(await send(request, "POST", url, as(alpha, role), { recipients: ["x@client.test"] }), 403);
    await expectValidationError(await send(request, "POST", url, as(alpha, "manager"), { recipients: [] }), "recipients");
    await expectValidationError(await send(request, "POST", url, as(alpha, "manager"), { recipients: Array.from({ length: 11 }, (_, i) => `r${i}@client.test`) }), "recipients");
    for (const id of [UNKNOWN_ID, beta.m07.completionReport, alpha.m07.completionReport]) {
      await expectStatus(await send(request, "POST", `${base()}/${id}/send-remote`, as(alpha, "manager"), { recipients: ["x@client.test"] }), 404, "__i18n__:completion.notFound");
      await expectStatus(await send(request, "POST", `${base()}/${id}/sign-onsite`, as(alpha, "manager"), { signerName: "x", signatureDataUrl: SIGNATURE_DATA_URL }), 404, "__i18n__:completion.notFound");
      await expectStatus(await send(request, "POST", `${base()}/${id}/new-version`, as(alpha, "manager")), 404, "__i18n__:completion.notFound");
    }
    await expectStatus(await send(request, "GET", `/api/projects/${beta.m07.multiVatProject}/completion-reports/${beta.m07.completionReport}`, as(alpha)), 404, "__i18n__:projects.notFound");

    const sent = await send(request, "POST", url, as(alpha, "manager"), { recipients: ["t3-gaps@client.test"], status: "signed", sentTo: ["evil@x.test"] });
    expect(sent.status(), await sent.text()).toBe(200);
    expect(statusCompletion.parse({ success: true, item: (await sent.json()).item }).item).toMatchObject({ status: "sent", sentTo: ["t3-gaps@client.test"] });
    await expectStatus(await send(request, "PATCH", `${base()}/${reportId}`, as(alpha, "manager"), { summary: "frozen" }), 409, "__i18n__:completion.invalidTransition");
    // A sent report has no signed PDF yet.
    await expectStatus(await send(request, "GET", `${base()}/${reportId}/pdf`, as(alpha, "manager")), 409, "__i18n__:completion.notSigned");
  });
});
