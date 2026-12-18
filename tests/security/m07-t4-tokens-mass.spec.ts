/**
 * M07/T4 (Wave 3): public tokens, limits and mass assignment — the cells the m07-b4/b5/b6 security specs
 * leave open (audit in the Wave 3 report). Records are this spec's own (Alpha: own quote → draft project, own
 * completion project); Beta's shared sentAmendmentToken is never used here.
 * - amendment link: validity passed (signing.tokenExpiresAt in the past, still "sent") → 410 "expired" on GET, accept
 *   and refuse, nothing applied; reuse after a REFUSAL → 409 on accept and refuse;
 * - completion link: a sent report superseded by a new version → 410 on every method; a re-send rotates the token (the
 *   previous one is unknown → 404); per-IP limit on public POSTs (30 / minute) → 429 with Retry-After, GETs are not
 *   IP-limited;
 * - token confusion: an amendment token on the completion routes and a completion token on the amendment routes → 404;
 * - on-site signature limits (PNG data URL only, ≤ 300 KB decoded, not blank, string) → 400, the report stays a draft;
 * - mass assignment: invoicedQuantity / completedQuantity / status / companyId / recordedBy in progress bodies
 *   (single + batch), invoiceKind / progressLines / advanceRecovery / creditNoteOfInvoiceId / creditedAmountExclTax /
 *   projectId / invoiceNumber / status / totals on a standard invoice (POST + PATCH), lines / totals / status in a
 *   public acceptance → ignored (stored values verified).
 * The expiry states need a clock: the records are moved into the past in the TEST database (own records only).
 */
import { randomBytes, randomInt } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import sharp from "sharp";

import { BLANK_SIGNATURE_DATA_URL, SIGNATURE_DATA_URL } from "../fixtures/signatures/signature";
import { alpha, as, beta, expectStatus, send, UNKNOWN_ID } from "../api/helpers";
import { createOwnProject, deleteOwnProject, signaturePng, type OwnProject } from "../api/m07/b34-fixtures";
import { ADD_LINE, sentAmendment, setOwnRecord } from "../api/m07/m07-t3-helpers";
import { removeOwnProject } from "../api/m07/m07-cleanup";

let own: OwnProject | null = null;
let completionProject = "";

const amendment = (token: string, rest = "") => `/api/public/amendment/${token}${rest}`;
const completion = (token: string, rest = "") => `/api/public/completion/${token}${rest}`;
const reports = () => `/api/projects/${completionProject}/completion-reports`;

/** Projects this spec creates, soft-deleted at the end (m07-cleanup: the seeded /projects page 1 stays as it was). */
const ownProjects: string[] = [];

test.afterAll(async ({ request }) => {
  for (const id of ownProjects) await removeOwnProject(request, id);
});

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  own = await createOwnProject(request, "T4 tokens");
  const project = await send(request, "POST", "/api/projects", as(alpha), { name: "T4 completion tokens", clientId: alpha.clients[0], supervisorId: alpha.users.technician!.id });
  expect(project.status(), await project.text()).toBe(201);
  completionProject = String((await project.json()).item._id);
  ownProjects.push(completionProject);
});

test.afterAll(async ({ request }) => {
  await deleteOwnProject(request, own);
});

/** Sends (or re-sends) this spec's completion report (one version chain per project), creating it on first use. */
let completionReport = "";
async function sentReport(request: APIRequestContext, recipient = `t4-${randomBytes(4).toString("hex")}@client.test`) {
  if (!completionReport) {
    const created = await send(request, "POST", reports(), as(alpha, "manager"), { summary: "T4" });
    expect(created.status(), await created.text()).toBe(201);
    completionReport = String((await created.json()).item._id);
  }
  const sent = await send(request, "POST", `${reports()}/${completionReport}/send-remote`, as(alpha, "manager"), { recipients: [recipient] });
  expect(sent.status(), await sent.text()).toBe(200);
  return { reportId: completionReport, token: String((await sent.json()).link).split("/completion/")[1] };
}

test("amendment link past its validity (still 'sent') → 410 expired on GET / accept / refuse; nothing applied", async ({ request }) => {
  const { id, token } = await sentAmendment(request, own!.projectId, [ADD_LINE], "T4 validity passed");
  await setOwnRecord("amendments", id, { "signing.tokenExpiresAt": new Date(Date.now() - 60_000) });
  for (const [method, url, body] of [
    ["GET", amendment(token), undefined],
    ["POST", amendment(token, "/accept"), { signerName: "Late", signatureDataUrl: await signaturePng() }],
    ["POST", amendment(token, "/refuse"), { reason: "Late" }],
  ] as const) {
    const response = await send(request, method, url, {}, body);
    expect(response.status(), url).toBe(410);
    expect(await response.json(), url).toMatchObject({ success: false, error: "expired", message: "__i18n__:amendments.public.expired" });
  }
  const item = (await (await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${id}`, as(alpha, "manager"))).json()).item;
  expect(item).toMatchObject({ status: "sent", appliedAt: null, signing: { decision: null } });
  // No amendment-born work item (numbered A<seq>.<n>) and the contract quantities are the quote's.
  const items = (await (await send(request, "GET", `/api/projects/${own!.projectId}/work-items`, as(alpha, "manager"))).json()).items as Array<{ _id: string; number: string | null; contractQuantity: number }>;
  expect(items.filter((row) => String(row.number).startsWith("A"))).toEqual([]);
  expect(items.find((row) => row._id === own!.wi1)?.contractQuantity).toBe(100);
});

test("amendment link reuse after a refusal → 409 already_decided on accept and refuse; GET shows the refusal", async ({ request }) => {
  const { id, token } = await sentAmendment(request, own!.projectId, [ADD_LINE], "T4 refuse reuse");
  expect((await send(request, "POST", amendment(token, "/refuse"), {}, { reason: "Trop cher" })).status()).toBe(200);
  for (const [path, body] of [
    ["/accept", { signerName: "Changed mind", signatureDataUrl: await signaturePng() }],
    ["/refuse", { reason: "Again" }],
  ] as const) {
    const again = await send(request, "POST", amendment(token, path), {}, body);
    expect(again.status(), path).toBe(409);
    expect(await again.json(), path).toMatchObject({ error: "already_decided", message: "__i18n__:amendments.public.alreadyDecided" });
  }
  expect((await (await send(request, "GET", amendment(token))).json()).state).toBe("refused");
  const item = (await (await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${id}`, as(alpha, "manager"))).json()).item;
  expect(item).toMatchObject({ status: "refused", appliedAt: null, signing: { decision: "refused", refusalReason: "Trop cher" } });
});

test("public acceptance ignores lines / totals / status in the body: the stored amendment is applied", async ({ request }) => {
  const { id, token } = await sentAmendment(request, own!.projectId, [{ ...ADD_LINE, description: "T4 mass accept", quantityDelta: 3 }], "T4 accept mass assignment");
  const accepted = await send(request, "POST", amendment(token, "/accept"), {}, {
    signerName: "Client",
    signatureDataUrl: await signaturePng(),
    lines: [{ action: "add", description: "Injected", quantityDelta: 999, unitPriceExclTax: 1, vatRate: 0 }],
    totals: { netExclTax: 1, vat: 0, netInclTax: 1 },
    status: "refused",
    companyId: beta.id,
    projectId: beta.m07.multiVatProject,
  });
  expect(accepted.status(), await accepted.text()).toBe(200);
  const item = (await (await send(request, "GET", `/api/projects/${own!.projectId}/amendments/${id}`, as(alpha, "manager"))).json()).item;
  expect(item).toMatchObject({ status: "accepted", projectId: own!.projectId, totals: { netExclTax: 30_000, vat: 5_100, netInclTax: 35_100 } });
  const items = (await (await send(request, "GET", `/api/projects/${own!.projectId}/work-items`, as(alpha, "manager"))).json()).items as Array<{ description?: string; name?: string; contractQuantity: number }>;
  const text = JSON.stringify(items);
  expect(text).not.toContain("Injected");
  expect(items.some((row) => row.contractQuantity === 999)).toBe(false);
  expect(items.some((row) => (row.description ?? row.name) === "T4 mass accept" && row.contractQuantity === 3)).toBe(true);
});

test("token confusion: an amendment token on the completion routes and a completion token on the amendment routes → 404", async ({ request }) => {
  const { token: amendmentToken } = await sentAmendment(request, own!.projectId, [ADD_LINE], "T4 confusion");
  const { token: completionToken } = await sentReport(request);
  for (const [method, url, body] of [
    ["GET", completion(amendmentToken), undefined],
    ["GET", completion(amendmentToken, "/preview"), undefined],
    ["POST", completion(amendmentToken, "/sign"), { signerName: "X", signatureDataUrl: SIGNATURE_DATA_URL }],
    ["POST", completion(amendmentToken, "/refuse"), { reason: "X" }],
    ["GET", amendment(completionToken), undefined],
    ["POST", amendment(completionToken, "/accept"), { signerName: "X", signatureDataUrl: SIGNATURE_DATA_URL }],
    ["POST", amendment(completionToken, "/refuse"), { reason: "X" }],
  ] as const) {
    expect((await send(request, method, url, {}, body)).status(), url).toBe(404);
  }
  // Both links still work for their own document.
  expect((await send(request, "GET", amendment(amendmentToken))).status()).toBe(200);
  expect((await send(request, "GET", completion(completionToken))).status()).toBe(200);
});

test("completion: a re-send rotates the token (the previous one → 404); a new version closes the sent one (410 on every method)", async ({ request }) => {
  const first = await sentReport(request);
  const second = await sentReport(request);
  expect(second.reportId).toBe(first.reportId);
  expect(second.token).not.toBe(first.token);
  expect((await send(request, "GET", completion(first.token))).status()).toBe(404);
  expect((await send(request, "GET", completion(second.token))).status()).toBe(200);

  const next = await send(request, "POST", `${reports()}/${second.reportId}/new-version`, as(alpha, "manager"));
  expect(next.status(), await next.text()).toBe(201);
  const previous = (await (await send(request, "GET", `${reports()}/${second.reportId}`, as(alpha))).json()).item;
  expect(previous.status).toBe("superseded");
  for (const [method, url, body] of [
    ["GET", completion(second.token), undefined],
    ["GET", completion(second.token, "/preview"), undefined],
    ["POST", completion(second.token, "/sign"), { signerName: "Too late", signatureDataUrl: SIGNATURE_DATA_URL }],
    ["POST", completion(second.token, "/refuse"), { reason: "Too late" }],
  ] as const) {
    const response = await send(request, method, url, {}, body);
    expect(response.status(), url).toBe(410);
    expect((await response.json()).message, url).toBe("__i18n__:completion.public.expired");
  }
  expect((await (await send(request, "GET", `${reports()}/${second.reportId}`, as(alpha))).json()).item.status).toBe("superseded");
});

test("completion: public POSTs are limited per IP (30 / minute → 429 with Retry-After); GETs are not IP-limited", async ({ request }) => {
  const ip = `198.51.100.${randomInt(1, 254)}`;
  const headers = { "x-forwarded-for": ip };
  const statuses: number[] = [];
  for (let index = 0; index < 30; index += 1) {
    const token = randomBytes(32).toString("base64url");
    statuses.push((await send(request, "POST", completion(token, index % 2 ? "/sign" : "/refuse"), headers, { reason: "x", signerName: "x", signatureDataUrl: SIGNATURE_DATA_URL })).status());
  }
  expect(statuses).toEqual(Array(30).fill(404));
  const limited = await send(request, "POST", completion(randomBytes(32).toString("base64url"), "/refuse"), headers, { reason: "x" });
  expect(limited.status()).toBe(429);
  expect(Number(limited.headers()["retry-after"])).toBeGreaterThan(0);
  // GETs from the same address: each new token is only limited per token.
  for (let index = 0; index < 5; index += 1) expect((await send(request, "GET", completion(randomBytes(32).toString("base64url")), headers)).status()).toBe(404);
  // Another address is not affected.
  expect((await send(request, "POST", completion(randomBytes(32).toString("base64url"), "/refuse"), { "x-forwarded-for": `203.0.113.${randomInt(1, 254)}` }, { reason: "x" })).status()).toBe(404);
});

test("on-site signature limits: oversize, JPEG, SVG, javascript:, non-string, blank → 400; the report stays a draft", async ({ request }) => {
  const project = await send(request, "POST", "/api/projects", as(alpha), { name: "T4 onsite limits", clientId: alpha.clients[0], supervisorId: alpha.users.technician!.id });
  expect(project.status(), await project.text()).toBe(201);
  const projectId = String((await project.json()).item._id);
  ownProjects.push(projectId);
  const created = await send(request, "POST", `/api/projects/${projectId}/completion-reports`, as(alpha, "manager"), {});
  expect(created.status(), await created.text()).toBe(201);
  const reportId = String((await created.json()).item._id);
  const url = `/api/projects/${projectId}/completion-reports/${reportId}/sign-onsite`;
  const noise = await sharp(randomBytes(320 * 320 * 3), { raw: { width: 320, height: 320, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  expect(noise.length).toBeGreaterThan(300 * 1024);
  const jpeg = `data:image/jpeg;base64,${(await sharp({ create: { width: 20, height: 20, channels: 3, background: "red" } }).jpeg().toBuffer()).toString("base64")}`;
  const cases: unknown[] = [
    `data:image/png;base64,${noise.toString("base64")}`,
    `data:image/png;base64,iVBORw0KGgo${"A".repeat(460_000)}`,
    jpeg,
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    "javascript:alert(1)",
    12345,
    { evil: true },
    BLANK_SIGNATURE_DATA_URL,
    `data:image/png;base64,${Buffer.from("not a png at all").toString("base64")}`,
  ];
  for (const signatureDataUrl of cases) {
    const response = await send(request, "POST", url, as(alpha, "technician"), { signerName: "Limits", signatureDataUrl });
    expect(response.status(), String(signatureDataUrl).slice(0, 30)).toBe(400);
  }
  const report = (await (await send(request, "GET", `/api/projects/${projectId}/completion-reports/${reportId}`, as(alpha))).json()).item;
  expect(report).toMatchObject({ status: "draft", pdfSha256: null, signature: { method: null, signerName: null } });
});

test("progress mass assignment: invoicedQuantity / completedQuantity / status / companyId / recordedBy ignored (single and batch)", async ({ request }) => {
  const url = `/api/projects/${own!.projectId}/work-items/${own!.wi1}/progress`;
  const single = await send(request, "POST", url, as(alpha, "technician"), {
    mode: "percent",
    value: 10,
    invoicedQuantity: 100,
    completedQuantity: 100,
    completedPercent: 100,
    status: "done",
    companyId: beta.id,
    projectId: beta.m07.multiVatProject,
    workItemId: own!.wi2,
    recordedBy: alpha.users.manager!.id,
    isCorrection: true,
    overrun: true,
  });
  expect(single.status(), await single.text()).toBe(201);
  const body = (await single.json()) as { entry: Record<string, unknown>; workItem: Record<string, unknown> };
  expect(body.entry).toMatchObject({ projectId: own!.projectId, workItemId: own!.wi1, cumulativePercent: 10, recordedBy: { _id: alpha.users.technician!.id }, overrun: false });
  expect(body.workItem).toMatchObject({ _id: own!.wi1, invoicedQuantity: 0, completedQuantity: 10, status: "in_progress" });

  const batch = await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, as(alpha, "technician"), {
    entries: [{ workItemId: own!.wi1, mode: "percent", value: 15, invoicedQuantity: 50, companyId: beta.id, status: "done" }],
    companyId: beta.id,
    recordedBy: alpha.users.manager!.id,
  });
  expect(batch.status(), await batch.text()).toBe(201);
  const batchBody = (await batch.json()) as { entries: Array<Record<string, unknown>>; workItems: Array<Record<string, unknown>> };
  expect(batchBody.entries[0]).toMatchObject({ recordedBy: { _id: alpha.users.technician!.id }, cumulativePercent: 15 });
  expect(batchBody.workItems[0]).toMatchObject({ invoicedQuantity: 0, completedQuantity: 15, status: "in_progress" });
  const summary = (await (await send(request, "GET", `/api/projects/${own!.projectId}/progress/summary`, as(alpha, "manager"))).json()) as { items: Array<{ _id: string; invoicedQuantity: number; invoicedValue?: number }> };
  expect(summary.items.find((row) => row._id === own!.wi1)).toMatchObject({ invoicedQuantity: 0, invoicedValue: 0 });
});

test("standard invoice mass assignment: project-billing fields (invoiceKind, progressLines, credit-note links…) ignored on POST and PATCH", async ({ request }) => {
  const forged = {
    invoiceKind: "progress",
    progressLines: [{ workItemId: own!.wi1, thisQuantity: 10, thisAmountExclTax: 1 }],
    advanceRecovery: { amountExclTax: 999_999 },
    creditNoteOfInvoiceId: alpha.invoices.issued,
    creditedAmountExclTax: 123,
    projectId: own!.projectId,
    scheduleEntryId: UNKNOWN_ID,
    billingSnapshot: { CT: 1 },
    invoiceNumber: "FAC-1999-999",
    invoiceNumberYear: 1999,
    status: "paid",
    companyId: beta.id,
    totalExcludingTax: 1,
    paymentToken: "forged",
  };
  const created = await send(request, "POST", "/api/invoices", as(alpha), {
    clientId: alpha.clients[0],
    subject: `T4 mass ${randomBytes(4).toString("hex")}`,
    // A past year: never pushes the seeded FAC-<year>-001 off the first invoice-list page.
    date: `${new Date().getUTCFullYear() - 1}-11-20`,
    dueDate: `${new Date().getUTCFullYear() + 1}-12-31`,
    lineItems: [{ lineType: "custom", name: "Travaux", quantity: 1, unitPriceExcludingTax: 10000, vatRate: 17 }],
    ...forged,
  });
  expect(created.status(), await created.text()).toBe(201);
  const invoiceId = String((await created.json()).data._id);
  try {
    const check = async () => {
      const stored = (await (await send(request, "GET", `/api/invoices/${invoiceId}`, as(alpha))).json()).data as Record<string, unknown>;
      expect(stored.invoiceKind ?? "standard").toBe("standard");
      // Client report 17 Dec 2026 (I8): a new invoice is a draft (no number) until it is issued; the forged "paid" is ignored.
      expect(stored).toMatchObject({ status: "draft", totalExcludingTax: 10000, companyId: alpha.id });
      expect(stored.invoiceNumber).not.toBe("FAC-1999-999");
      expect(stored.paymentToken).not.toBe("forged");
      // projectId is a real field of a standard invoice since the garage sector (a repair order): it is kept when the
      // project belongs to the same company and client (another company's is refused below).
      expect(stored.projectId).toBe(own!.projectId);
      for (const key of ["progressLines", "creditNoteOfInvoiceId", "scheduleEntryId"] as const) {
        const value = stored[key];
        expect(value === undefined || value === null || (Array.isArray(value) && value.length === 0), `${key}: ${JSON.stringify(value)}`).toBe(true);
      }
      expect(stored.creditedAmountExclTax ?? 0).toBe(0);
      expect((stored.advanceRecovery as { amountExclTax?: number } | null | undefined)?.amountExclTax ?? 0).toBe(0);
      expect(stored.invoiceNumberYear).not.toBe(1999);
    };
    await check();
    const patched = await send(request, "PATCH", `/api/invoices/${invoiceId}`, as(alpha), { subject: "T4 patched", ...forged });
    expect(patched.status(), await patched.text()).toBe(200);
    await check();
    // A project of another company cannot be linked.
    const foreign = await send(request, "POST", "/api/invoices", as(alpha), {
      clientId: alpha.clients[0],
      dueDate: `${new Date().getUTCFullYear() + 1}-12-31`,
      lineItems: [{ lineType: "custom", name: "Travaux", quantity: 1, unitPriceExcludingTax: 10000, vatRate: 17 }],
      projectId: beta.projects.inProgress,
    });
    expect(foreign.status(), await foreign.text()).toBe(400);
    // Still a standard invoice: the project-billing immutability guard does not apply, the credit-note route treats it as standard.
    const context = (await (await send(request, "GET", `/api/invoices/${invoiceId}/credit-note/preview`, as(alpha))).json()).item as { invoiceKind: string; lines: unknown[] };
    expect(context).toMatchObject({ invoiceKind: "standard", lines: [] });
  } finally {
    await expectStatus(await send(request, "DELETE", `/api/invoices/${invoiceId}`, as(alpha)), 200);
  }
});
