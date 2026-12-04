/**
 * M07/F4 (smoke, Wave 2): accessibility of the completion-report UI (01-TESTING-STRATEGY.md §4.6, M07 §7 F4 / T6).
 *  - axe, manager, desktop + phone, 0 serious / critical:
 *    - the Completion tab on the seeded DRAFT report of projects.completed (editor; nothing is saved, signed or sent),
 *      + the on-site signing screen opened and CANCELLED, + the remote-signature dialog opened and cancelled;
 *    - the signed-report view of a report this spec signs on site through the API, on a project it creates;
 *    - the public completion page (no session) of a report this spec sends through the API on a project it creates,
 *      and the "unknown link" state.
 *  - the signature pad exposes an accessible name, a visible Clear button and a typed-name alternative (M07 T6).
 * The seeded report (m07.completionReport) is never signed or sent.
 */
import type { APIRequestContext, Page } from "@playwright/test";

import { SIGNATURE_DATA_URL } from "../fixtures/signatures/signature";
import { TEST_BASE_URL } from "../setup/test-env";
import { authFile, expect, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations } from "../e2e/m05/axe";
import { removeOwnProject } from "../api/m07/m07-cleanup";

const alpha = seedIds().companies.alpha;
const COMPLETED = alpha.projects.completed;
const SEEDED_REPORT = alpha.m07.completionReport;

let signedProjectId = "";
let publicToken = "";

/** Projects this spec creates, soft-deleted at the end (m07-cleanup: the seeded /projects page 1 stays as it was). */
const ownProjects: string[] = [];

test.afterAll(async ({ request }) => {
  for (const id of ownProjects) await removeOwnProject(request, id);
});

async function createProjectWithReport(api: APIRequestContext, name: string): Promise<{ projectId: string; reportId: string }> {
  const project = await api.post("/api/projects", { data: { name, clientId: alpha.clients[0] } });
  expect(project.status(), await project.text()).toBe(201);
  const projectId = String(((await project.json()) as { item: { _id: string } }).item._id);
  ownProjects.push(projectId);
  const report = await api.post(`/api/projects/${projectId}/completion-reports`, { data: { summary: "F4 a11y" } });
  expect(report.status(), await report.text()).toBe(201);
  const reportId = String(((await report.json()) as { item: { _id: string } }).item._id);
  const patched = await api.patch(`/api/projects/${projectId}/completion-reports/${reportId}`, { data: { reservations: [{ description: "Joint de silicone à reprendre", dueDate: "2027-01-15" }] } });
  expect(patched.status(), await patched.text()).toBe(200);
  return { projectId, reportId };
}

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
  try {
    const signed = await createProjectWithReport(api, `F4 a11y signed ${Date.now()}`);
    signedProjectId = signed.projectId;
    const sign = await api.post(`/api/projects/${signed.projectId}/completion-reports/${signed.reportId}/sign-onsite`, {
      data: { signerName: "Client A11y", signatureDataUrl: SIGNATURE_DATA_URL, reservations: [{ description: "Rayure sur la porte" }] },
    });
    expect(sign.status(), await sign.text()).toBe(200);

    const sent = await createProjectWithReport(api, `F4 a11y public ${Date.now()}`);
    const send = await api.post(`/api/projects/${sent.projectId}/completion-reports/${sent.reportId}/send-remote`, { data: { recipients: [`f4-a11y-${Date.now()}@client.test`] } });
    expect(send.status(), await send.text()).toBe(200);
    publicToken = String(((await send.json()) as { link: string }).link.split("/completion/")[1]);
    expect(publicToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  } finally {
    await api.dispose();
  }
});

async function openCompletionTab(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}?tab=completion`);
  await expect(page.getByTestId("completion-selected")).toBeVisible();
}

test.describe("M07 completion tab accessibility (axe, manager)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`seeded draft: editor (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCompletionTab(page, COMPLETED);
      await expect(page.getByTestId("completion-selected")).toHaveAttribute("data-report-id", SEEDED_REPORT);
      await expect(page.getByTestId("completion-editor")).toBeVisible();
      await expect(page.getByTestId("completion-photo-picker")).toHaveAttribute("data-state", /^(ready|empty)$/);
      await expectNoSeriousViolations(page, `Completion editor (${viewport.name})`);
    });

    test(`seeded draft: on-site signing opened and cancelled (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCompletionTab(page, COMPLETED);
      const opener = page.getByTestId("completion-sign-onsite");
      await opener.click();
      const screen = page.getByTestId("completion-onsite");
      await expect(screen.getByTestId("completion-signature")).toBeVisible();
      await expect(screen.getByTestId("completion-signature")).toHaveAccessibleName(/.+/);
      await expect(screen.getByTestId("completion-signature-clear")).toBeVisible();
      await expect(screen.getByTestId("completion-signature-typed")).toBeVisible();
      await expect(screen.getByTestId("completion-sign-confirm")).toBeDisabled();
      await expect(screen.getByTestId("completion-onsite-summary")).toHaveAttribute("tabindex", "0");
      await expectNoSeriousViolations(page, `On-site signing (${viewport.name})`);
      await screen.getByTestId("completion-onsite-cancel").click();
      await expect(screen).toBeHidden();
      await expect(opener).toBeFocused();
      await expect(page.getByTestId("completion-selected")).toHaveAttribute("data-status", "draft");
    });

    test(`seeded draft: remote-signature dialog opened and cancelled (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCompletionTab(page, COMPLETED);
      const opener = page.getByTestId("completion-send-remote");
      await opener.click();
      const dialog = page.getByTestId("completion-send-dialog");
      await expect(dialog.getByTestId("completion-send-submit")).toBeVisible();
      await expectNoSeriousViolations(page, `Remote-signature dialog (${viewport.name})`);
      await dialog.getByTestId("completion-send-cancel").click();
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      await expect(page.getByTestId("completion-selected")).toHaveAttribute("data-status", "draft");
    });

    test(`own signed report: read-only view with resolvable reservations (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCompletionTab(page, signedProjectId);
      await expect(page.getByTestId("completion-selected")).toHaveAttribute("data-status", "signed");
      await expect(page.getByTestId("completion-pdf")).toBeVisible();
      await expect(page.getByTestId("completion-reservations").locator('[data-testid^="completion-reservation-resolve-"]')).toHaveCount(2);
      await expect(page.getByTestId("completion-new-version")).toBeVisible();
      await expectNoSeriousViolations(page, `Signed report (${viewport.name})`);
    });
  }
});

test.describe("M07 public completion page accessibility (axe, no session)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`sent report (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/completion/${publicToken}`);
      await expect(page.getByTestId("public-completion-state")).toHaveAttribute("data-state", "ready");
      await expect(page.getByTestId("public-completion-sign")).toBeVisible();
      await expect(page.getByTestId("public-completion-signature")).toHaveAccessibleName(/.+/);
      await expect(page.getByTestId("public-completion-signature-typed")).toBeVisible();
      await expect(page.getByTestId("public-completion-preview")).toHaveAttribute("href", `/api/public/completion/${publicToken}/preview`);
      await expectNoSeriousViolations(page, `Public completion page (${viewport.name})`);
    });

    test(`unknown link (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/completion/${"x".repeat(43)}`);
      await expect(page.getByTestId("public-completion-state")).toHaveAttribute("data-state", "unknown");
      await expectNoSeriousViolations(page, `Public completion unknown link (${viewport.name})`);
    });
  }
});
