/**
 * M07/B6 (T3): remote acceptance of a completion report on a project this spec creates on Alpha.
 * send-remote (manager; link emailed through the test outbox and returned once) → public GET (strict schema, no ids,
 * emails, storage keys or internal fields; no-store) → preview (302 ≤ 300 s) → sign (customer reservation appended)
 * → reuse 409 (GET with state, sign, refuse); a new version is sent and refused (reason stored, one-time).
 * Public calls carry NO cookie.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { BLANK_SIGNATURE_DATA_URL, SIGNATURE_DATA_URL } from "../../fixtures/signatures/signature";
import { alpha, as, expectStatus, expectValidationError, send } from "../helpers";
import { removeOwnProject } from "./m07-cleanup";

/** Projects this spec creates, soft-deleted at the end (m07-cleanup: the seeded /projects page 1 stays as it was). */
const ownProjects: string[] = [];

test.afterAll(async ({ request }) => {
  for (const id of ownProjects) await removeOwnProject(request, id);
});

test.describe.configure({ mode: "serial" });

const publicItemSchema = z
  .object({
    company: z.object({ name: z.string() }).strict(),
    // Garage sector (§14): « Contrôle et restitution » wording and block; false / null elsewhere.
    garage: z.boolean(),
    restitution: z.object({ finalMileageKm: z.number().nullable(), testDrive: z.boolean().nullable(), testDriveNotes: z.string().nullable(), recommendations: z.string().nullable() }).strict().nullable(),
    project: z.object({ number: z.string().nullable(), name: z.string().nullable(), city: z.string().nullable() }).strict(),
    client: z.object({ name: z.string() }).strict(),
    version: z.number(),
    status: z.literal("sent"),
    completionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    summary: z.string().nullable(),
    showAmounts: z.boolean(),
    workSnapshot: z.array(
      z
        .object({
          number: z.string().nullable(),
          description: z.string(),
          unit: z.string().nullable(),
          contractQuantity: z.number(),
          completedQuantity: z.number(),
          completedPercent: z.number(),
          contractAmountExclTax: z.number().nullable().optional(),
        })
        .strict()
    ),
    amendments: z.array(z.object({ number: z.string().nullable(), title: z.string(), netExclTax: z.number().optional() }).strict()),
    photoCount: z.number(),
    reservations: z.array(z.object({ description: z.string(), dueDate: z.string().nullable(), addedBy: z.enum(["company", "customer"]) }).strict()),
    customerComments: z.string().nullable(),
    expiresAt: z.string(),
    previewPdfUrl: z.string(),
  })
  .strict();
const publicResponse = z.object({ success: z.literal(true), item: publicItemSchema }).strict();

let projectId = "";
let reportId = "";
let token = "";
const recipient = `b6-public-${Date.now()}@client.test`;

const base = () => `/api/projects/${projectId}/completion-reports`;
const pub = (value: string, rest = "") => `/api/public/completion/${value}${rest}`;

async function linkFromOutbox(request: APIRequestContext, to: string): Promise<string> {
  const outbox = (await (await send(request, "GET", "/api/__test__/outbox")).json()) as { items?: Array<{ to: string[]; text: string | null }> };
  const mail = (outbox.items ?? []).filter((entry) => entry.to.includes(to)).at(-1);
  const match = mail?.text?.match(/\/completion\/([A-Za-z0-9_-]{43})/);
  expect(match, "signing link in the email").toBeTruthy();
  return match![1];
}

test.beforeAll(async ({ request }) => {
  const project = await send(request, "POST", "/api/projects", as(alpha), { name: "B6 public completion", clientId: alpha.clients[0] });
  expect(project.status(), await project.text()).toBe(201);
  projectId = String((await project.json()).item._id);
  ownProjects.push(projectId);
  const created = await send(request, "POST", base(), as(alpha, "manager"), { summary: "Réception" });
  expect(created.status(), await created.text()).toBe(201);
  reportId = String((await created.json()).item._id);
  await send(request, "PATCH", `${base()}/${reportId}`, as(alpha, "manager"), { reservations: [{ description: "Plinthe" }] });
});

test("send-remote: 400 invalid recipients, 200 with the link once; the email carries the same link", async ({ request }) => {
  await expectValidationError(await send(request, "POST", `${base()}/${reportId}/send-remote`, as(alpha, "manager"), { recipients: ["not-an-email"] }), "recipients.0");
  const response = await send(request, "POST", `${base()}/${reportId}/send-remote`, as(alpha, "manager"), { recipients: [recipient], message: "Merci" });
  expect(response.status(), await response.text()).toBe(200);
  const body = (await response.json()) as { item: { status: string; sentTo: string[] }; link: string; emailSent: boolean };
  expect(body.item).toMatchObject({ status: "sent", sentTo: [recipient] });
  expect(body.emailSent).toBe(true);
  token = body.link.split("/completion/")[1];
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await linkFromOutbox(request, recipient)).toBe(token);
  expect(JSON.stringify(body.item)).not.toContain(token);
});

test("public GET: strict payload, no internal data, no-store; preview → 302 (≤ 300 s)", async ({ request }) => {
  const response = await send(request, "GET", pub(token));
  expect(response.status(), await response.text()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  const item = publicResponse.parse(await response.json()).item;
  expect(item).toMatchObject({ version: 1, summary: "Réception", reservations: [{ description: "Plinthe", addedBy: "company" }], previewPdfUrl: pub(token, "/preview") });
  const text = JSON.stringify(item);
  for (const forbidden of [projectId, reportId, alpha.id, recipient, alpha.users.manager!.email, "storageKey", "tokenHash"]) expect(text).not.toContain(forbidden);

  const preview = await send(request, "GET", pub(token, "/preview"));
  expect(preview.status()).toBe(302);
  const location = new URL(String(preview.headers()["location"]));
  expect(Number(location.searchParams.get("expires")) * 1000 - Date.now()).toBeLessThanOrEqual(300_000);
  const file = await request.get(location.toString());
  expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("public sign: 400 invalid signature / missing name; 200 signed; the report shows the customer's reservation and the remote method", async ({ request }) => {
  await expectStatus(await send(request, "POST", pub(token, "/sign"), {}, { signerName: "Paul", signatureDataUrl: BLANK_SIGNATURE_DATA_URL }), 400, "__i18n__:completion.public.invalidSignature");
  await expectValidationError(await send(request, "POST", pub(token, "/sign"), {}, { signatureDataUrl: SIGNATURE_DATA_URL }), "signerName");
  const response = await send(request, "POST", pub(token, "/sign"), {}, { signerName: "Paul Client", signatureDataUrl: SIGNATURE_DATA_URL, reservations: [{ description: "Trace au sol" }], customerComments: "OK" });
  expect(response.status(), await response.text()).toBe(200);
  expect(z.object({ success: z.literal(true), item: z.object({ status: z.literal("signed"), signedAt: z.string() }).strict() }).strict().parse(await response.json()).item.status).toBe("signed");

  const report = (await (await send(request, "GET", `${base()}/${reportId}`, as(alpha))).json()).item;
  expect(report).toMatchObject({ status: "signed", signature: { method: "remote", signerName: "Paul Client" }, customerComments: "OK" });
  expect(report.reservations.map((row: { description: string; addedBy: string }) => [row.description, row.addedBy])).toEqual([
    ["Plinthe", "company"],
    ["Trace au sol", "customer"],
  ]);
  expect((await send(request, "GET", `${base()}/${reportId}/pdf`, as(alpha))).status()).toBe(302);
});

test("after the decision: GET 409 (state signed), sign 409, refuse 409, preview 409", async ({ request }) => {
  const get = await send(request, "GET", pub(token));
  expect(get.status()).toBe(409);
  expect(await get.json()).toEqual({ success: false, message: "__i18n__:completion.public.alreadyDecided", state: "signed" });
  await expectStatus(await send(request, "POST", pub(token, "/sign"), {}, { signerName: "Again", signatureDataUrl: SIGNATURE_DATA_URL }), 409, "__i18n__:completion.public.alreadyDecided");
  await expectStatus(await send(request, "POST", pub(token, "/refuse"), {}, { reason: "Changed my mind" }), 409);
  await expectStatus(await send(request, "GET", pub(token, "/preview")), 409);
});

test("a new version is sent and refused: 400 without reason, 200 refused, one-time (409 afterwards)", async ({ request }) => {
  const next = await send(request, "POST", `${base()}/${reportId}/new-version`, as(alpha, "manager"));
  expect(next.status(), await next.text()).toBe(201);
  const v2 = String((await next.json()).item._id);
  const sent = await send(request, "POST", `${base()}/${v2}/send-remote`, as(alpha, "manager"), { recipients: [recipient] });
  expect(sent.status(), await sent.text()).toBe(200);
  const v2Token = String((await sent.json()).link).split("/completion/")[1];
  await expectValidationError(await send(request, "POST", pub(v2Token, "/refuse"), {}, { reason: "" }), "reason");
  const refused = await send(request, "POST", pub(v2Token, "/refuse"), {}, { reason: "Les finitions ne sont pas terminées" });
  expect(refused.status(), await refused.text()).toBe(200);
  expect((await refused.json()).item).toEqual({ status: "refused" });
  const report = (await (await send(request, "GET", `${base()}/${v2}`, as(alpha))).json()).item;
  expect(report).toMatchObject({ status: "refused", signature: { refusalReason: "Les finitions ne sont pas terminées" }, pdfSha256: null });
  await expectStatus(await send(request, "POST", pub(v2Token, "/refuse"), {}, { reason: "again" }), 409);
  await expectStatus(await send(request, "POST", pub(v2Token, "/sign"), {}, { signerName: "Paul", signatureDataUrl: SIGNATURE_DATA_URL }), 409);
});
