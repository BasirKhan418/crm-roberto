/**
 * M08/T5 helpers: the golden company "Delta Chantiers" (scripts/seed-m08-golden.ts, M08-D11) is not in
 * seed.companies, so its users log in through the real login route inside each test (the page's request context
 * shares the cookie jar). Read-only on Delta: nothing is created, nothing to clean.
 */
import type { Page } from "@playwright/test";

import { expect, seedIds } from "../fixtures";
import type { M08GoldenIds } from "../../../scripts/seed-m08-golden";

export const DELTA_PASSWORD = "Test1234!";
export const GOLDEN_AS_OF = "2026-12-15T12:00:00.000Z";
export const GOLDEN_URL = `/construction?asOf=${GOLDEN_AS_OF}`;

export function golden(): M08GoldenIds {
  return (seedIds() as unknown as { m08: M08GoldenIds }).m08;
}

export type DeltaUser = keyof M08GoldenIds["users"];

/** Logs a Delta user in (real POST /api/login); the cookie lands in the page's browser context. */
export async function loginDelta(page: Page, user: DeltaUser) {
  const { email } = golden().users[user];
  const response = await page.request.post("/api/login", { data: { email, password: DELTA_PASSWORD } });
  expect(response.status(), `login ${email}: ${await response.text()}`).toBe(200);
}

/**
 * Shows the app in French WITHOUT writing the shared seeded user's locale: the local choice is French and the
 * /api/me answers are rewritten to locale "fr" (the provider otherwise switches back to the user's stored "en").
 */
export async function useFrench(page: Page) {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("crm-locale", "fr");
    } catch {
      /* storage unavailable */
    }
  });
  // Only the exact /api/me path: /api/me/events is a never-ending SSE stream (route.fetch on it outlives the test).
  await page.route((url) => url.pathname === "/api/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json().catch(() => null)) as { user?: { locale?: string } } | null;
    if (body?.user) body.user.locale = "fr";
    await route.fulfill({ response, json: body ?? {} });
  });
}

/** Opens the golden dashboard and waits for the projects table / cards (data loaded). */
export async function openGolden(page: Page, query = "") {
  await page.goto(`${GOLDEN_URL}${query ? `&${query}` : ""}`);
  await expect(page.getByTestId("cd-page")).toBeVisible();
  await expect(page.getByTestId(`cd-project-row-${golden().projects.p1.id}`).or(page.getByTestId(`cd-project-row-${golden().projects.p2.id}`)).first()).toBeVisible();
}

/** Text of a tile / cell with every kind of space (NBSP, narrow NBSP) as a plain space. */
export function normalizeSpaces(text: string | null): string {
  return (text ?? "").replace(/[\s  ]+/g, " ").trim();
}

/** "€21,000" / "21 000 €" for integer cents, 0 decimals (the tile format). */
export function tileMoney(locale: "en" | "fr", cents: number): string {
  return normalizeSpaces(new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { style: "currency", currency: "EUR", maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(cents / 100));
}

/** The app has no theme switch (ThemeProvider forcedTheme="light"): dark mode is the `dark` class on <html>. */
export async function forceDark(page: Page) {
  await page.evaluate(() => {
    document.documentElement.classList.remove("light");
    document.documentElement.classList.add("dark");
  });
}

/** Phone layout checks: no horizontal page scroll AND the layout viewport is the device width (not zoomed out). */
export async function expectPhoneLayout(page: Page) {
  const viewport = page.viewportSize();
  const metrics = await page.evaluate(() => ({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  expect(metrics.innerWidth, "layout viewport = device width").toBe(viewport?.width);
  expect(metrics.scrollWidth, "no horizontal page scroll").toBeLessThanOrEqual(metrics.innerWidth);
}
