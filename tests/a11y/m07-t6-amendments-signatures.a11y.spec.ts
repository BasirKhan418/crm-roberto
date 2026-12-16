/**
 * M07/T6: accessibility the Wave 2 smoke specs do not cover, on records this spec CREATES (own accepted
 * quote 100 m² × 100.00 € at 17 % → project; never a seeded project, never Beta's shared token):
 *  - amendment page (manager) in the DRAFT state with a priced line + the Send dialog open, and in the ACCEPTED /
 *    REFUSED states; the public amendment page in its "accepted" and "refused" states — axe 0 serious / critical,
 *    desktop + phone;
 *  - signature pads (public amendment page, on-site completion, public completion page): an accessible name, a visible
 *    Clear button and a typed-name alternative; typing a name fills the pad, Clear empties it — and each document is
 *    SIGNED WITH THE KEYBOARD ONLY through that typed alternative (no pointer at all);
 *  - the completion on-site success screen, the signed report view and the public completion "signed" state: axe.
 */
import type { APIRequestContext, Page } from "@playwright/test";

import { TEST_BASE_URL } from "../setup/test-env";
import { authFile, expect, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";
import { removeOwnProject } from "../api/m07/m07-cleanup";
import { amendmentTokenFor, createJourneyProject, eur, roleApi, type JourneyProject } from "../e2e/m07/helpers";

const alpha = seedIds().companies.alpha;
const USERS = { managerId: alpha.users.manager!.id, technicianId: alpha.users.technician!.id };

let own: JourneyProject;
let draftId = "";
let acceptedId = "";
let acceptedToken = "";
let refusedId = "";
let refusedToken = "";
let onsiteReportId = "";
let remoteToken = "";
let remoteProjectId = "";

test.describe.configure({ mode: "serial" });

async function createAmendment(api: APIRequestContext, title: string): Promise<string> {
  const response = await api.post(`/api/projects/${own.projectId}/amendments`, {
    data: { title, lines: [{ action: "add", description: "Extra drain", unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 }] },
  });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { item: { _id: string } }).item._id;
}

async function sendAmendment(api: APIRequestContext, request: APIRequestContext, id: string, label: string): Promise<string> {
  const recipient = `t6-${label}-${Date.now()}@customer.test`;
  const sent = await api.post(`/api/projects/${own.projectId}/amendments/${id}/send`, { data: { recipients: [recipient] } });
  expect(sent.status(), await sent.text()).toBe(200);
  return amendmentTokenFor(request, recipient);
}

test.beforeAll(async ({ playwright }) => {
  const admin = await roleApi(playwright, "administrator");
  const manager = await roleApi(playwright, "manager");
  const anonymous = await playwright.request.newContext({ baseURL: TEST_BASE_URL });
  try {
    own = await createJourneyProject(admin, `T6 amendments ${Date.now()}`, USERS, alpha.clients[0]);
    draftId = await createAmendment(manager, "T6 draft amendment");
    acceptedId = await createAmendment(manager, "T6 accepted amendment");
    acceptedToken = await sendAmendment(manager, anonymous, acceptedId, "accept");
    refusedId = await createAmendment(manager, "T6 refused amendment");
    refusedToken = await sendAmendment(manager, anonymous, refusedId, "refuse");
    const refused = await anonymous.post(`/api/public/amendment/${refusedToken}/refuse`, { data: { reason: "Not now." } });
    expect(refused.status(), await refused.text()).toBe(200);

    const onsite = await manager.post(`/api/projects/${own.projectId}/completion-reports`, { data: { summary: "T6 on-site keyboard signature" } });
    expect(onsite.status(), await onsite.text()).toBe(201);
    onsiteReportId = ((await onsite.json()) as { item: { _id: string } }).item._id;

    const remoteProject = await createJourneyProject(admin, `T6 remote completion ${Date.now()}`, USERS, alpha.clients[0]);
    remoteProjectId = remoteProject.projectId;
    const remote = await manager.post(`/api/projects/${remoteProject.projectId}/completion-reports`, { data: { summary: "T6 remote keyboard signature" } });
    expect(remote.status(), await remote.text()).toBe(201);
    const remoteId = ((await remote.json()) as { item: { _id: string } }).item._id;
    const sent = await manager.post(`/api/projects/${remoteProject.projectId}/completion-reports/${remoteId}/send-remote`, { data: { recipients: [`t6-completion-${Date.now()}@customer.test`] } });
    expect(sent.status(), await sent.text()).toBe(200);
    remoteToken = String(((await sent.json()) as { link: string }).link.split("/completion/")[1]);
    expect(remoteToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  } finally {
    await admin.dispose();
    await manager.dispose();
    await anonymous.dispose();
  }
});

// m07-cleanup: both projects leave the seeded /projects page 1 as it was (soft delete of the drafts).
test.afterAll(async ({ request }) => {
  await removeOwnProject(request, own?.projectId);
  await removeOwnProject(request, remoteProjectId);
});

/** Pad contract (M07 T6): named drawing area, typed-name input, visible Clear; typing fills it, Clear empties it. */
async function expectAccessiblePad(page: Page, ids: { canvas: string; typed: string; clear: string }, confirm: { testId: string; enabledWhenSigned: boolean } | null) {
  const canvas = page.getByTestId(ids.canvas);
  await expect(canvas).toHaveAccessibleName(/Signature box/);
  await expect(canvas).toHaveAttribute("role", "img");
  const typed = page.getByTestId(ids.typed);
  await expect(typed).toHaveAccessibleName("Or type your full name to sign");
  await expect(typed).toHaveAccessibleDescription(/counts as your signature/);
  const clear = page.getByTestId(ids.clear);
  await expect(clear).toBeVisible();
  await expect(clear).toHaveAccessibleName("Clear and start again");
  await typed.fill("Keyboard Customer");
  await expect(page.getByText("Draw your signature here")).toHaveCount(0);
  if (confirm?.enabledWhenSigned) await expect(page.getByTestId(confirm.testId)).toBeEnabled();
  await clear.click();
  await expect(typed).toHaveValue("");
  await expect(page.getByText("Draw your signature here")).toBeVisible();
  if (confirm?.enabledWhenSigned) await expect(page.getByTestId(confirm.testId)).toBeDisabled();
}

test.describe("M07/T6 amendment pages (manager)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`draft amendment with a priced line (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/projects/${own.projectId}/amendments/${draftId}`);
      await expect(page.getByTestId("amendment-detail")).toHaveAttribute("data-status", "draft");
      await expect(page.getByTestId("amendment-line-0-description")).toHaveValue("Extra drain");
      await expect(page.getByTestId("amendment-total-excl")).toHaveText(eur(120_000));
      await expect(page.getByTestId("amendment-contract-after")).toContainText(eur(1_120_000));
      await expectNoSeriousViolations(page, `draft amendment (${viewport.name})`);
    });

    test(`send dialog open, then cancelled (${viewport.name}): 0 serious/critical, focus back on Send`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/projects/${own.projectId}/amendments/${draftId}`);
      const opener = page.getByTestId("amendment-send-open");
      await opener.click();
      const dialog = page.getByTestId("amendment-send-dialog");
      await expect(dialog.getByTestId("amendment-send-confirm")).toBeVisible();
      await expectNoSeriousViolations(page, `amendment send dialog (${viewport.name})`);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      await expect(page.getByTestId("amendment-detail")).toHaveAttribute("data-status", "draft");
    });

    test(`refused amendment (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/projects/${own.projectId}/amendments/${refusedId}`);
      await expect(page.getByTestId("amendment-detail")).toHaveAttribute("data-status", "refused");
      await expect(page.getByTestId("amendment-refusal-reason")).toContainText("Not now.");
      await expectNoSeriousViolations(page, `refused amendment (${viewport.name})`);
    });
  }
});

test.describe("M07/T6 public amendment page (no session)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("signature pad: accessible name, typed alternative and Clear; accepted with the KEYBOARD only", async ({ page }) => {
    await page.goto(`/amendment/${acceptedToken}`);
    await expect(page.getByTestId("public-amendment-page")).toContainText("T6 accepted amendment");
    // Client report I11: one name field; the accessible alternative to drawing signs with that name (a button).
    const canvas = page.getByTestId("public-amendment-signature-canvas");
    await expect(canvas).toHaveAccessibleName(/Signature box/);
    await expect(canvas).toHaveAttribute("role", "img");
    const signWithName = page.getByTestId("public-amendment-signature-typed");
    await expect(signWithName).toHaveAccessibleName("Sign with the name entered above");
    await expect(signWithName).toHaveAccessibleDescription(/counts as your signature/);
    await expect(signWithName).toBeDisabled();
    await expect(page.getByTestId("public-amendment-signature-clear")).toHaveAccessibleName("Clear and start again");

    await page.locator("body").focus();
    expect(await tabUntilFocused(page, "public-amendment-name", 60), "Tab reaches the name").toBe(true);
    await page.keyboard.type("Keyboard Customer");
    expect(await tabUntilFocused(page, "public-amendment-signature-typed"), "Tab reaches « sign with my name »").toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.getByText("Draw your signature here")).toHaveCount(0);
    expect(await tabUntilFocused(page, "public-amendment-checkbox"), "Tab reaches the acceptance box").toBe(true);
    await page.keyboard.press("Space");
    await expect(page.getByTestId("public-amendment-checkbox")).toBeChecked();
    expect(await tabUntilFocused(page, "public-amendment-accept"), "Tab reaches Accept").toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("public-amendment-accepted")).toContainText("Keyboard Customer");
  });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`accepted state (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/amendment/${acceptedToken}`);
      await expect(page.getByTestId("public-amendment-accepted")).toBeVisible();
      await expectNoSeriousViolations(page, `public amendment accepted (${viewport.name})`);
    });

    test(`refused state (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/amendment/${refusedToken}`);
      await expect(page.getByTestId("public-amendment-refused")).toBeVisible();
      await expectNoSeriousViolations(page, `public amendment refused (${viewport.name})`);
    });
  }
});

test.describe("M07/T6 accepted amendment page (manager)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`accepted amendment with the signed PDF (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/projects/${own.projectId}/amendments/${acceptedId}`);
      await expect(page.getByTestId("amendment-detail")).toHaveAttribute("data-status", "accepted");
      await expect(page.getByTestId("amendment-signed-pdf")).toBeVisible();
      await expectNoSeriousViolations(page, `accepted amendment (${viewport.name})`);
    });
  }
});

test.describe("M07/T6 on-site completion signature (manager)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("pad contract, then signed on site with the KEYBOARD only (typed name); success screen and signed view: 0 serious/critical", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(`/projects/${own.projectId}?tab=completion`);
    await expect(page.getByTestId("completion-selected")).toHaveAttribute("data-report-id", onsiteReportId);
    const opener = page.getByTestId("completion-sign-onsite");
    await opener.focus();
    await page.keyboard.press("Enter");
    const screen = page.getByTestId("completion-onsite");
    await expect(screen.getByTestId("completion-sign-confirm")).toBeDisabled();
    await screen.getByTestId("completion-onsite-name").fill("Keyboard Customer");
    await expectAccessiblePad(page, { canvas: "completion-signature", typed: "completion-signature-typed", clear: "completion-signature-clear" }, { testId: "completion-sign-confirm", enabledWhenSigned: true });

    expect(await tabUntilFocused(page, "completion-signature-typed", 40), "Tab reaches the typed signature").toBe(true);
    await page.keyboard.type("Keyboard Customer");
    await expect(screen.getByTestId("completion-sign-confirm")).toBeEnabled();
    expect(await tabUntilFocused(page, "completion-sign-confirm", 40), "Tab reaches Confirm").toBe(true);
    await page.keyboard.press("Enter");
    const success = screen.getByTestId("completion-onsite-success");
    await expect(success).toContainText("Keyboard Customer");
    await expect(success.getByRole("heading", { name: "Report signed" })).toBeFocused();
    await expectNoSeriousViolations(page, "on-site success screen (phone)");
    await success.getByTestId("completion-onsite-close").click();
    await expect(screen).toBeHidden();
    await expect(page.getByTestId("completion-selected")).toHaveAttribute("data-status", "signed");
    for (const viewport of A11Y_VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await expect(page.getByTestId("completion-pdf")).toBeVisible();
      await expectNoSeriousViolations(page, `signed report view (${viewport.name})`);
    }
  });
});

test.describe("M07/T6 public completion page (no session)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("pad contract, then signed with the KEYBOARD only (typed name); the signed link: 0 serious/critical", async ({ page }) => {
    await page.goto(`/completion/${remoteToken}`);
    await expect(page.getByTestId("public-completion-state")).toHaveAttribute("data-state", "ready");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expectAccessiblePad(page, { canvas: "public-completion-signature", typed: "public-completion-signature-typed", clear: "public-completion-signature-clear" }, null);

    await page.locator("body").focus();
    expect(await tabUntilFocused(page, "public-completion-name", 80), "Tab reaches the name").toBe(true);
    await page.keyboard.type("Keyboard Customer");
    expect(await tabUntilFocused(page, "public-completion-signature-typed"), "Tab reaches the typed signature").toBe(true);
    await page.keyboard.type("Keyboard Customer");
    expect(await tabUntilFocused(page, "public-completion-sign"), "Tab reaches Sign").toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("public-completion-state")).toHaveAttribute("data-state", "done-signed");
    await expectNoSeriousViolations(page, "public completion just signed (desktop)");

    for (const viewport of A11Y_VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/completion/${remoteToken}`);
      await expect(page.getByTestId("public-completion-state")).toHaveAttribute("data-state", "signed");
      await expectNoSeriousViolations(page, `public completion signed link (${viewport.name})`);
    }
  });
});
