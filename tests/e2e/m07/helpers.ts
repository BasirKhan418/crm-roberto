/**
 * M07/T5 helpers: the journey's OWN Alpha project (an accepted quote with ONE item 100 m² × 100.00 € at
 * 17 % → create-project, the technician on the team), phone contexts per role, the amendment link from the outbox,
 * the invoice PDF text, money formatting as rendered (seeded users are "en": en-GB, "€2,800.00") and signature
 * drawing with the mouse (desktop) or touch pointer events (phones). Setup only goes through the API; every step a
 * journey is about goes through the screens.
 */
import { randomUUID } from "crypto";

import { devices, expect, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type PlaywrightWorkerArgs } from "@playwright/test";

import mongoose from "mongoose";

import { withTestDb } from "../../api/test-db";
import { extractPdfText } from "../../setup/pdf-text";
import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, readOutbox, watchPageErrors, type CrmRole } from "../fixtures";
import { itemOf } from "../m06/helpers";

type Playwright = PlaywrightWorkerArgs["playwright"];

/** "€2,800.00" — exactly what formatCents(en) renders for integer cents. */
export function eur(cents: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(cents / 100);
}

/**
 * Invoice dates of the m07 specs: LAST year (the issue route accepts any past day), so every invoice they issue is
 * numbered FAC-<last year>-... and sorts after the seeded FAC-<this year>-00x rows of the invoice lists (number desc,
 * 10 per page) that the regression specs read. Due dates next year. Credit notes (AV series) carry no number year.
 */
export const PAST_INVOICE_DAY = `${new Date().getUTCFullYear() - 1}-11-20`;
export const FUTURE_DUE_DAY = `${new Date().getUTCFullYear() + 1}-01-31`;

export type JourneyProject = { projectId: string; quoteId: string; wi1: string; clientId: string };

/** Accepted quote with ONE item (WI-1: 100 m² × 100.00 €, 17 %) → project (draft, supervisor manager, technician on the team). */
export async function createJourneyProject(api: APIRequestContext, label: string, users: { managerId: string; technicianId: string }, clientId: string): Promise<JourneyProject> {
  const created = await api.post("/api/quotes", {
    data: {
      clientId,
      subject: `${label} ${randomUUID().slice(0, 8)}`,
      lineItems: [
        { kind: "section", number: "1", level: 0, name: "ÉTANCHÉITÉ", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
        { kind: "item", number: "1.1", level: 1, unit: "m²", name: "Étanchéité toiture", quantity: 100, unitPriceExcludingTax: 10000, vatRate: 17 },
      ],
    },
  });
  const createdText = await created.text();
  expect(created.status(), createdText).toBe(201);
  const quoteId = (JSON.parse(createdText) as { data: { _id: string } }).data._id;
  for (const to of ["sent", "accepted"]) {
    const changed = await api.patch(`/api/quotes/${quoteId}/status`, { data: { to } });
    expect(changed.status(), await changed.text()).toBe(200);
  }
  const project = await api.post(`/api/quotes/${quoteId}/create-project`, { data: { status: "planned", name: label, supervisorId: users.managerId, teamUserIds: [users.technicianId] } });
  const projectText = await project.text();
  expect(project.status(), projectText).toBe(201);
  const projectId = (JSON.parse(projectText) as { project: { _id: string } }).project._id;
  const items = await workItems(api, projectId);
  const wi1 = items.find((item) => item.number === "1.1");
  expect(wi1, "WI-1 created from the quote").toBeTruthy();
  // The quote is deleted once the project exists (nothing of the project reads it back): its DEV-<this year> number
  // would otherwise push the seeded quotes off page 1 of the quote lists (number desc) that the regression specs read.
  // Client report 24 Dec 2026 P2-08: such a quote is locked; the spec's own one leaves the test database directly.
  expect((await api.delete(`/api/quotes/${quoteId}`)).status()).toBe(409);
  await withTestDb((db) => db.collection("quotes").deleteOne({ _id: new mongoose.Types.ObjectId(quoteId) }));
  return { projectId, quoteId, wi1: wi1!._id, clientId };
}

export type WorkItemRow = { _id: string; number: string | null; kind: string; source?: string | null; description?: string; contractQuantity?: number };

export async function workItems(api: APIRequestContext, projectId: string): Promise<WorkItemRow[]> {
  const response = await api.get(`/api/projects/${projectId}/work-items`);
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  return (JSON.parse(text) as { items: WorkItemRow[] }).items;
}

/** The API session of a seeded Alpha role (cookies from tests/.auth). */
export function roleApi(playwright: Playwright, role: CrmRole): Promise<APIRequestContext> {
  return playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", role) });
}

/** The phone of a browser project: iPhone 14 under WebKit, Pixel 7 otherwise (desktop-chrome uses a Pixel 7 for the field roles). */
export function phoneDevice(projectName: string) {
  const source = projectName === "mobile-safari" ? devices["iPhone 14"] : devices["Pixel 7"];
  return { viewport: source.viewport, userAgent: source.userAgent, deviceScaleFactor: source.deviceScaleFactor, isMobile: source.isMobile, hasTouch: source.hasTouch };
}

export type Actor = { context: BrowserContext; page: Page; assertClean: () => void };

/** A second browser context (phone or the project's own device) for a role, or a fresh customer context without a session. */
export async function openActor(browser: Browser, options: { role: CrmRole | null; device: Record<string, unknown> }): Promise<Actor> {
  const context = await browser.newContext({
    ...options.device,
    baseURL: TEST_BASE_URL,
    storageState: options.role ? authFile("alpha", options.role) : { cookies: [], origins: [] },
    extraHTTPHeaders: { "Accept-Language": "en-GB,en;q=0.9" },
  });
  const page = await context.newPage();
  const watcher = await watchPageErrors(page);
  return { context, page, assertClean: watcher.assertClean };
}

/** The raw token of the newest amendment email sent to `recipient` (only its hash is stored). */
export async function amendmentTokenFor(request: APIRequestContext, recipient: string): Promise<string> {
  let token = "";
  await expect
    .poll(async () => {
      const message = [...(await readOutbox(request))].reverse().find((item) => item.to.includes(recipient));
      token = /\/amendment\/([A-Za-z0-9_-]{43})/.exec(message?.text ?? message?.html ?? "")?.[1] ?? "";
      return token;
    }, { message: `amendment link emailed to ${recipient}`, timeout: 20_000 })
    .not.toBe("");
  return token;
}

/** The text of an invoice PDF as the app serves it (EN). */
export async function invoicePdfText(request: APIRequestContext, invoiceId: string): Promise<string> {
  const response = await request.get(`/api/invoices/${invoiceId}/pdf?locale=en`);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  return (await extractPdfText(await response.body())).join("\n");
}

/**
 * Draws a zig-zag signature on a canvas. Desktop: page.mouse down / move / up. Phones: real touch input where the
 * browser exposes it (Chromium → CDP Input.dispatchTouchEvent, pointerType "touch"); WebKit has no touch-move API in
 * Playwright, so its emulated iPhone draws with the mouse pointer (still a pointerdown / pointermove / pointerup chain).
 */
export async function drawSignature(page: Page, canvas: Locator, mode: "mouse" | "touch") {
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("signature canvas not visible");
  const y = box.y + box.height / 2;
  const points = Array.from({ length: 11 }, (_, step) => ({ x: Math.round(box.x + box.width * (0.2 + step * 0.06)), y: Math.round(y + (step === 0 ? 0 : step % 2 === 0 ? 15 : -15)) }));
  if (mode === "touch") {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: points[0].x, y: points[0].y, id: 1 }] });
      for (const point of points.slice(1)) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: point.x, y: point.y, id: 1 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach();
    }
    return;
  }
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(point.x, point.y, { steps: 2 });
  await page.mouse.up();
}

/** "touch" on Chromium phones, "mouse" otherwise (see drawSignature). */
export function drawMode(projectName: string, onPhone: boolean): "mouse" | "touch" {
  if (!onPhone) return "mouse";
  return projectName === "mobile-safari" ? "mouse" : "touch";
}

export async function issuedInvoiceId(responsePromise: Promise<import("@playwright/test").Response>): Promise<{ id: string; number: string }> {
  const response = await responsePromise;
  const text = await response.text();
  expect(response.status(), text).toBe(201);
  const item = (JSON.parse(text) as { item: { _id: string; invoiceNumber: string } }).item;
  return { id: item._id, number: item.invoiceNumber };
}

export { itemOf };
