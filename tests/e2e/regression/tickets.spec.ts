import { authFile, expect, isMobileProject, seedIds, expectToast, test } from "../fixtures";

test.use({ storageState: authFile("alpha", "administrator") });

test.describe("tickets (regression)", () => {
  test("create a ticket, post a message, the assignee sees an unread badge", async ({ page, browser }, testInfo) => {
    const seed = seedIds();
    const manager = seed.companies.alpha.users.manager!;
    const title = `E2E ticket ${testInfo.project.name} ${Date.now()}`;

    await page.goto("/tickets");
    await page.locator("main").getByRole("button", { name: "New ticket" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Create Ticket" });
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("ticket-create-title").fill(title);
    await dialog.locator("textarea").first().fill("Merci de vérifier ce document.");
    await dialog.getByPlaceholder("Search teammate...").fill(manager.name);
    await dialog.locator("label", { hasText: manager.name }).getByRole("checkbox").click();
    await dialog.getByRole("button", { name: "Create ticket" }).click();
    // The dialog closes on success; the ticket's visibility is asserted on its detail page below
    // (the shared list is re-sorted by other browser projects creating tickets in parallel).
    await expect(dialog).toBeHidden();

    // Find the created ticket through the API and open it.
    let ticketId = "";
    await expect
      .poll(async () => {
        const body = (await (await page.request.get("/api/tickets?page=1&limit=50")).json()) as Record<string, unknown>;
        const items = (body.items ?? body.data ?? body.tickets ?? []) as Array<{ _id?: string; id?: string; title?: string }>;
        const found = items.find((item) => item.title === title);
        ticketId = String(found?._id ?? found?.id ?? "");
        return ticketId;
      })
      .not.toBe("");

    await page.goto(`/tickets/${ticketId}`);
    await expect(page.getByText(title).filter({ visible: true }).first()).toBeVisible();
    await page.getByPlaceholder("Write your message here...").fill("Premier message de suivi.");
    await page.getByRole("button", { name: "Send reply" }).click();
    await expectToast(page, "Reply sent");
    await page.reload();
    await expect(page.getByText("Premier message de suivi.").filter({ visible: true }).first()).toBeVisible();

    // The assignee (manager) has an unread-ticket badge in the sidebar.
    const managerContext = await browser.newContext({ ...testInfo.project.use, storageState: authFile("alpha", "manager") });
    try {
      const managerPage = await managerContext.newPage();
      await managerPage.addInitScript(() => window.localStorage.setItem("crm-locale", "en"));
      await managerPage.goto("/tickets");
      if (isMobileProject(testInfo.project.name)) {
        await managerPage.getByRole("button", { name: "Toggle Sidebar" }).click();
      }
      await expect(managerPage.getByLabel(/\d+ unread tickets?/).first()).toBeVisible();
    } finally {
      await managerContext.close();
    }
  });
});
