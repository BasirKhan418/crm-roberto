/**
 * M07/B3–B4 (agent A): API-spec fixtures. Every spec builds its OWN Alpha project (accepted quote → create-project as
 * a draft, the technician on the team), so the seeded projects are never changed (M07-D12). The project is deleted
 * in afterAll. Amounts are cents.
 */
import { randomUUID } from "crypto";

import { expect, type APIRequestContext } from "@playwright/test";
import sharp from "sharp";

import { alpha, as, send } from "../helpers";
import { removeOwnProject, removeOwnQuote } from "./m07-cleanup";

export type OwnProject = { projectId: string; quoteId: string; section: string; wi1: string; wi2: string };

/** WI 1.1: 100 m² × 100.00 € (17 %); WI 1.2: 8 u × 120.00 € (8 %). */
/** `keepQuote`: the spec still reads the quote (deleted by deleteOwnProject); otherwise it is deleted at once (m07-cleanup). */
export async function createOwnProject(request: APIRequestContext, label: string, options: { keepQuote?: boolean } = {}): Promise<OwnProject> {
  const created = await send(request, "POST", "/api/quotes", as(alpha), {
    clientId: alpha.clients[0],
    subject: `${label} ${randomUUID()}`,
    lineItems: [
      { kind: "section", number: "1", level: 0, name: "ÉTANCHÉITÉ", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "1.1", level: 1, unit: "m²", name: "Étanchéité toiture", quantity: 100, unitPriceExcludingTax: 10000, vatRate: 17 },
      { kind: "item", number: "1.2", level: 1, unit: "u", name: "Menuiseries", quantity: 8, unitPriceExcludingTax: 12000, vatRate: 8 },
    ],
  });
  expect(created.status(), await created.text()).toBe(201);
  const quoteId = (await created.json()).data._id as string;
  for (const to of ["sent", "accepted"]) {
    const changed = await send(request, "PATCH", `/api/quotes/${quoteId}/status`, as(alpha), { to });
    expect(changed.status(), await changed.text()).toBe(200);
  }
  const project = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, as(alpha), { status: "draft", teamUserIds: [alpha.users.technician!.id] });
  expect(project.status(), await project.text()).toBe(201);
  const projectId = (await project.json()).project._id as string;
  const items = (await (await send(request, "GET", `/api/projects/${projectId}/work-items`, as(alpha))).json()).items as Array<{ _id: string; number: string | null }>;
  const byNumber = new Map(items.map((item) => [item.number, item._id]));
  if (!options.keepQuote) await removeOwnQuote(request, quoteId);
  return { projectId, quoteId, section: byNumber.get("1")!, wi1: byNumber.get("1.1")!, wi2: byNumber.get("1.2")! };
}

export async function deleteOwnProject(request: APIRequestContext, own: OwnProject | null): Promise<void> {
  if (!own) return;
  await removeOwnProject(request, own.projectId);
  await removeOwnQuote(request, own.quoteId);
}

/** The raw token of the newest amendment email sent to `recipient` (only its hash is stored server-side). */
export async function amendmentTokenFor(request: APIRequestContext, recipient: string): Promise<string> {
  const outbox = (await (await send(request, "GET", "/api/__test__/outbox")).json()) as { items: Array<{ to: string[]; text: string | null; attachments: Array<{ filename?: string; contentType?: string; size?: number }> }> };
  const message = [...outbox.items].reverse().find((item) => item.to.includes(recipient));
  const match = /\/amendment\/([A-Za-z0-9_-]{43})/.exec(message?.text ?? "");
  expect(match, `no amendment link for ${recipient}`).toBeTruthy();
  return match![1];
}

export async function outboxMessageFor(request: APIRequestContext, recipient: string) {
  const outbox = (await (await send(request, "GET", "/api/__test__/outbox")).json()) as { items: Array<{ to: string[]; subject: string | null; text: string | null; attachments: Array<{ filename?: string; contentType?: string; size?: number }> }> };
  return [...outbox.items].reverse().find((item) => item.to.includes(recipient)) ?? null;
}

export const uniqueEmail = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}@customer.test`;

export async function signaturePng(options: { blank?: boolean } = {}): Promise<string> {
  const base = sharp({ create: { width: 120, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });
  const png = options.blank
    ? await base.png().toBuffer()
    : await base.composite([{ input: Buffer.from(`<svg width="120" height="40"><path d="M2 30 L30 5 L60 35 L100 8" stroke="black" stroke-width="3" fill="none"/></svg>`) }]).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Keys of a JSON value at any depth. */
export function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => keysOf(item, out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      out.add(key);
      keysOf(item, out);
    }
  }
  return out;
}
