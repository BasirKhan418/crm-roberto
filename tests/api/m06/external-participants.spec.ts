/**
 * M06/T3 (B6): external participants API contract on Alpha (role matrix + 401: chat-role-matrix.spec.ts; Beta feature
 * off: m02-feature-flags.spec.ts). Its own draft project (deleted afterwards); never the seeded participants.
 * - invite: strict shape, the magic link emailed (test outbox) and returned once, never tokenHash, 90-day expiry;
 * - 400 field paths (role, name, email, clientId / supplierId of another company); 404 unknown / malformed / Beta ids;
 * - list (pagination cap 100, page past the end → []), PATCH permissions, revoke (409 twice), renew (old link 404 at
 *   once, revoked participant re-enabled, new link emailed).
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const iso = z.string().datetime();
const permissions = z.object({ canPost: z.boolean(), canUpload: z.boolean(), canSeeSharedMedia: z.boolean() }).strict();
const participantSchema = z
  .object({
    _id: z.string(),
    projectId: z.string(),
    role: z.enum(["customer", "owner", "project_manager", "architect", "engineering_office", "supplier", "subcontractor", "other"]),
    name: z.string(),
    email: z.string().email(),
    phone: z.string().nullable(),
    clientId: z.string().nullable(),
    supplierId: z.string().nullable(),
    permissions,
    status: z.enum(["active", "revoked", "expired"]),
    tokenExpiresAt: iso,
    revokedAt: iso.nullable(),
    lastSeenAt: iso.nullable(),
    invitedBy: z.string(),
    createdAt: iso.nullable(),
    updatedAt: iso.nullable(),
  })
  .strict();
const inviteSchema = z.object({ success: z.literal(true), item: participantSchema, inviteUrl: z.string().url(), emailSent: z.boolean() }).strict();
const itemSchema = z.object({ success: z.literal(true), item: participantSchema }).strict();
const listSchema = z.object({ success: z.literal(true), items: z.array(participantSchema), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict() }).strict();

const manager = () => as(alpha, "manager");
let projectId = "";
const base = () => `/api/projects/${projectId}/external-participants`;
const tokenOf = (url: string) => url.split("/external/")[1];

async function invite(request: APIRequestContext, body: Record<string, unknown> = {}) {
  const email = `t3-${randomUUID()}@guest.test`;
  const response = await send(request, "POST", base(), manager(), { role: "customer", name: "T3 Guest", email, ...body });
  expect(response.status(), await response.text()).toBe(201);
  return inviteSchema.parse(await response.json());
}

async function outboxFor(request: APIRequestContext, email: string) {
  const outbox = (await (await send(request, "GET", "/api/__test__/outbox")).json()) as { items?: Array<{ to: string[]; subject: string; text: string }> };
  return (outbox.items ?? []).filter((entry) => entry.to.includes(email));
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const response = await send(request, "POST", "/api/projects", as(alpha), { name: `T3 guests ${randomUUID()}`, clientId: alpha.clients[0] });
  expect(response.status(), await response.text()).toBe(201);
  projectId = (await response.json()).item._id;
});

test.afterAll(async ({ request }) => {
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, as(alpha))).status()).toBe(200);
});

test("invite: strict shape, link emailed + returned once, no tokenHash, 90-day expiry; mass-assigned fields ignored", async ({ request }) => {
  const created = await invite(request, { role: "architect", phone: "+352 621 123 456", clientId: alpha.clients[0], permissions: { canUpload: false }, tokenHash: "x", revokedAt: "2026-01-01T00:00:00.000Z", invitedBy: alpha.users.technician!.id });
  expect(created.emailSent).toBe(true);
  expect(created.item).toMatchObject({ projectId, role: "architect", name: "T3 Guest", phone: "+352 621 123 456", clientId: alpha.clients[0], status: "active", revokedAt: null, invitedBy: alpha.users.manager!.id, permissions: { canPost: true, canUpload: false, canSeeSharedMedia: true } });
  const token = tokenOf(created.inviteUrl);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(new Date(created.item.tokenExpiresAt).getTime() - Date.now()).toBeGreaterThan(89 * 86_400_000);
  const mails = await outboxFor(request, created.item.email);
  expect(mails).toHaveLength(1);
  expect(mails[0].text).toContain(`/external/${token}`);
  const listed = await send(request, "GET", base(), as(alpha, "read_only"));
  const text = await listed.text();
  expect(text).not.toContain(token);
  expect(text).not.toContain("tokenHash");
  expect(listSchema.parse(JSON.parse(text)).items.map((row) => row._id)).toContain(created.item._id);
});

test("invite: 400 field paths, including another company's client / supplier", async ({ request }) => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ name: "x", email: "x@x.test" }, "role"],
    [{ role: "boss", name: "x", email: "x@x.test" }, "role"],
    [{ role: "customer", email: "x@x.test" }, "name"],
    [{ role: "customer", name: "x".repeat(141), email: "x@x.test" }, "name"],
    [{ role: "customer", name: "x", email: "not-an-email" }, "email"],
    [{ role: "customer", name: "x", email: "x@x.test", clientId: "nope" }, "clientId"],
    [{ role: "customer", name: "x", email: "x@x.test", clientId: beta.clients[0] }, "clientId"],
    [{ role: "supplier", name: "x", email: "x@x.test", supplierId: beta.suppliers[0] }, "supplierId"],
    [{ role: "customer", name: "x", email: "x@x.test", permissions: { canPost: "yes" } }, "permissions.canPost"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", base(), manager(), body), field);
});

test("list: pagination cap 100, page past the end → []", async ({ request }) => {
  await invite(request);
  await invite(request);
  const page = listSchema.parse(await (await send(request, "GET", `${base()}?limit=1`, manager())).json());
  expect(page.items).toHaveLength(1);
  expect(page.pagination.limit).toBe(1);
  expect(page.pagination.total).toBeGreaterThanOrEqual(2);
  await expectValidationError(await send(request, "GET", `${base()}?limit=101`, manager()), "limit");
  expect(listSchema.parse(await (await send(request, "GET", `${base()}?page=999`, manager())).json()).items).toEqual([]);
});

test("PATCH permissions; revoke (409 twice); renew → old link 404 at once, new link emailed", async ({ request }) => {
  const created = await invite(request);
  const id = created.item._id;
  const oldToken = tokenOf(created.inviteUrl);
  await expectStatus(await send(request, "GET", `/api/external/${oldToken}`), 200);

  const patched = await send(request, "PATCH", `${base()}/${id}`, manager(), { permissions: { canPost: false, canSeeSharedMedia: false }, name: "Renamed", email: "other@x.test" });
  await expectStatus(patched, 200);
  expect(itemSchema.parse(await patched.json()).item).toMatchObject({ name: "T3 Guest", email: created.item.email, permissions: { canPost: false, canUpload: true, canSeeSharedMedia: false } });
  await expectValidationError(await send(request, "PATCH", `${base()}/${id}`, manager(), {}), "permissions");

  const revoked = await send(request, "POST", `${base()}/${id}/revoke`, manager());
  await expectStatus(revoked, 200);
  expect(itemSchema.parse(await revoked.json()).item).toMatchObject({ status: "revoked" });
  await expectStatus(await send(request, "GET", `/api/external/${oldToken}`), 404, "__i18n__:external.linkInvalid");
  await expectStatus(await send(request, "POST", `${base()}/${id}/revoke`, manager()), 409, "__i18n__:projectChat.errors.participantAlreadyRevoked");

  const renewed = await send(request, "POST", `${base()}/${id}/renew`, manager());
  await expectStatus(renewed, 200);
  const body = inviteSchema.parse(await renewed.json());
  expect(body.item).toMatchObject({ status: "active", revokedAt: null });
  const newToken = tokenOf(body.inviteUrl);
  expect(newToken).not.toBe(oldToken);
  await expectStatus(await send(request, "GET", `/api/external/${oldToken}`), 404);
  await expectStatus(await send(request, "GET", `/api/external/${newToken}`), 200);
  expect((await outboxFor(request, created.item.email)).map((mail) => mail.text.includes(`/external/${newToken}`))).toEqual([false, true]);
});

test("404 for unknown, malformed and Beta ids (project and participant); another project's participant", async ({ request }) => {
  for (const project of [UNKNOWN_ID, "nope", beta.projects.inProgress]) {
    await expectStatus(await send(request, "GET", `/api/projects/${project}/external-participants`, manager()), 404);
    await expectStatus(await send(request, "POST", `/api/projects/${project}/external-participants`, manager(), { role: "customer", name: "x", email: "x@x.test" }), 404);
  }
  // alpha.chat.participant belongs to the seeded in-progress project, not to this one: 404 here, never touched.
  for (const participant of [UNKNOWN_ID, "nope", beta.chat.participant, alpha.chat.participant]) {
    await expectStatus(await send(request, "PATCH", `${base()}/${participant}`, manager(), { permissions: { canPost: false } }), 404, "__i18n__:projectChat.errors.participantNotFound");
    await expectStatus(await send(request, "POST", `${base()}/${participant}/revoke`, manager()), 404);
    await expectStatus(await send(request, "POST", `${base()}/${participant}/renew`, manager()), 404);
  }
});
