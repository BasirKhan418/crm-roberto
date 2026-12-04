/**
 * M07/T5 (all three browser projects): the amendment REFUSAL path on a project this spec creates (own accepted quote,
 * WI-1 100 m² × 100.00 € at 17 %). Setup through the API: the project and one sent amendment (add 12 × 100.00 €).
 * Then through the screens:
 *  - the customer opens the public link in a FRESH context (no session), refuses with a reason; the link then shows
 *    "refused" and offers no decision any more (also after a reload);
 *  - the manager sees the amendment "Refused" with the reason, the contract total unchanged (10,000.00) on the Billing
 *    tab, the Progress tab still lists only WI-1 (no work item was created) and has the refusal notification.
 */
import { devices } from "@playwright/test";

import { authFile, expect, expectNoHorizontalScroll, isMobileProject, seedIds, test } from "../fixtures";
import { amendmentTokenFor, createJourneyProject, eur, itemOf, openActor, phoneDevice, roleApi, workItems, type Actor } from "./helpers";
import { removeOwnProject } from "../../api/m07/m07-cleanup";

const alpha = seedIds().companies.alpha;
const MANAGER = alpha.users.manager!;
const TECHNICIAN = alpha.users.technician!;

test.describe("M07 amendment refusal", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("the customer refuses on the public page: refused with reason, work items and contract unchanged, manager notified", async ({ page, browser, playwright }, testInfo) => {
    test.setTimeout(240_000);
    const onPhone = isMobileProject(testInfo.project.name);
    const tag = `${Date.now()}-${testInfo.project.name}`;
    const admin = await roleApi(playwright, "administrator");
    const manager = await roleApi(playwright, "manager");
    let customer: Actor | null = null;
    let ownProjectId = "";
    try {
      const own = await createJourneyProject(admin, `T5 refusal ${tag}`, { managerId: MANAGER.id, technicianId: TECHNICIAN.id }, alpha.clients[0]);
      ownProjectId = own.projectId;
      const title = `Extra gutter ${tag}`;
      const created = await itemOf<{ _id: string }>(
        await manager.post(`/api/projects/${own.projectId}/amendments`, { data: { title, lines: [{ action: "add", description: "Extra gutter", unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 }] } }),
        201
      );
      const recipient = `t5-refuse-${tag.toLowerCase().replace(/[^a-z0-9-]/g, "")}@customer.test`;
      const sent = await manager.post(`/api/projects/${own.projectId}/amendments/${created._id}/send`, { data: { recipients: [recipient] } });
      expect(sent.status(), await sent.text()).toBe(200);
      const itemsBefore = (await workItems(manager, own.projectId)).map((item) => item._id).sort();

      // Customer: fresh context, refuses with a reason.
      const token = await amendmentTokenFor(page.request, recipient);
      customer = await openActor(browser, { role: null, device: onPhone ? phoneDevice(testInfo.project.name) : { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } });
      const visitor = customer.page;
      await visitor.goto(`/amendment/${token}`);
      await expect(visitor.getByTestId("public-amendment-title")).toContainText(/AVN-\d{4}-\d{3}/);
      await expect(visitor.getByTestId("public-amendment-page")).toContainText(title);
      await expect(visitor.getByTestId("public-amendment-totals")).toContainText(eur(120_000));
      await visitor.getByTestId("public-amendment-refuse").click();
      await expect(visitor.getByTestId("public-amendment-refuse-error")).toBeVisible();
      await visitor.getByTestId("public-amendment-reason").fill("Too expensive, we keep the existing gutter.");
      await visitor.getByTestId("public-amendment-refuse").click();
      await expect(visitor.getByTestId("public-amendment-refused")).toBeVisible();
      await expect(visitor.getByTestId("public-amendment-accept")).toHaveCount(0);
      if (onPhone) await expectNoHorizontalScroll(visitor);
      await visitor.reload();
      await expect(visitor.getByTestId("public-amendment-refused")).toBeVisible();
      await expect(visitor.getByTestId("public-amendment-refuse")).toHaveCount(0);
      customer.assertClean();

      // The manager (project supervisor) is notified right away (the bell lists the 20 newest: read it now).
      await expect
        .poll(async () => {
          const response = await manager.get("/api/notifications");
          if (response.status() !== 200) return `status ${response.status()}`;
          const items = ((await response.json()) as { data: Array<{ type: string; entityId?: string | null }> }).data;
          return items.some((item) => item.type === "amendment_refused" && String(item.entityId) === created._id);
        }, { message: "refusal notification for the manager" })
        .toBe(true);

      // Manager: refused with the reason; nothing applied.
      await page.goto(`/projects/${own.projectId}/amendments/${created._id}`);
      const detail = page.getByTestId("amendment-detail");
      await expect(detail).toHaveAttribute("data-status", "refused");
      await expect(page.getByTestId("amendment-status")).toHaveText("Refused");
      await expect(page.getByTestId("amendment-refusal-reason")).toContainText("Too expensive, we keep the existing gutter.");
      await expect(page.getByTestId("amendment-line-add")).toHaveCount(0);
      await expect(page.getByTestId("amendment-signed-pdf")).toHaveCount(0);
      if (onPhone) await expectNoHorizontalScroll(page);

      await page.goto(`/projects/${own.projectId}?tab=amendments`);
      await expect(page.getByTestId(`amendment-row-${created._id}`)).toContainText("Refused");

      await page.goto(`/projects/${own.projectId}?tab=progress`);
      await expect(page.getByTestId(`progress-item-${own.wi1}`)).toBeVisible();
      await expect(page.getByTestId("project-progress-tab").locator('[data-testid^="progress-item-"]')).toHaveCount(1);
      expect((await workItems(manager, own.projectId)).map((item) => item._id).sort(), "no work item created by a refused amendment").toEqual(itemsBefore);

      await page.goto(`/projects/${own.projectId}?tab=billing`);
      await expect(page.getByTestId("billing-kpi-contractTotal")).toContainText(eur(1_000_000));
      await expect(page.getByTestId("billing-kpi-contractTotal")).toContainText(`+${eur(0)}`);

    } finally {
      // m07-cleanup: the project leaves the seeded /projects page 1 as it was (soft delete of the draft).
      await removeOwnProject(admin, ownProjectId);
      await customer?.context.close();
      await admin.dispose();
      await manager.dispose();
    }
  });
});
