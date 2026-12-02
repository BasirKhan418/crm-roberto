/**
 * M06/T5 (c) + (d): project communication.
 *  (c) every browser (desktop-chrome, mobile-chrome, mobile-safari): the manager creates an internal conversation and
 *      posts in it (Enter on desktop, the Send button on phones), creates an external conversation, invites an external
 *      participant (added to it), opens the magic link in a NEW browser context without cookies → only the external
 *      conversation is there (the internal one and its message are not) → the participant replies → the manager sees
 *      the reply → revokes the access → the link shows the neutral "Link not valid" page;
 *  (d) desktop-chrome: the voice button is absent while the company's voiceMessages option is off; the Super Admin
 *      switches it on (button present, aria-pressed false) and the option is restored to off in a finally block.
 * Own data only: draft projects of Alpha's first client (participant revoked, project deleted afterwards). The seeded
 * threads and the seeded active participant are never touched.
 */
import { randomUUID } from "crypto";

import type { BrowserContextOptions, Page } from "@playwright/test";

import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, readOutbox, seedIds, test, watchPageErrors } from "../fixtures";
import { alphaApi, Cleanup, createDraftProject, itemOf, removeDraftProject, superAdminApi } from "./helpers";

const alpha = seedIds().companies.alpha;
const MANAGER = alpha.users.manager!;

/** Creates a conversation through the dialog and returns its id (the new thread becomes the open one, ?thread=<id>). */
async function createThread(page: Page, title: string, visibility: "internal" | "external"): Promise<string> {
  await page.getByTestId("chat-new-thread").click();
  const dialog = page.getByTestId("chat-thread-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("chat-thread-title-input").fill(title);
  await dialog.getByTestId(`chat-thread-visibility-${visibility}`).check();
  const response = page.waitForResponse((answer) => /\/api\/projects\/[a-f\d]{24}\/threads$/.test(answer.url()) && answer.request().method() === "POST");
  await dialog.getByTestId("chat-thread-save").click();
  const created = await response;
  expect(created.status(), await created.text()).toBe(201);
  await expectToast(page, "Conversation created.");
  await expect(dialog).toBeHidden();
  const id = ((await created.json()) as { item: { _id: string } }).item._id;
  await expect(page).toHaveURL(new RegExp(`thread=${id}`));
  return id;
}

/** Phones show one conversation full screen: back to the list (the tab's controls) before the next step. */
async function backToThreads(page: Page, mobile: boolean) {
  if (!mobile) return;
  await page.getByTestId("chat-back").click();
  await expect(page.getByTestId("chat-mobile-conversation")).toHaveCount(0);
}

test.describe("project conversations and the external portal", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("internal message; external participant invited → magic link without cookies → reply → seen internally → revoked → neutral page", async ({ page, browser, playwright }, testInfo) => {
    test.setTimeout(180_000);
    const mobile = isMobileProject(testInfo.project.name);
    const tag = randomUUID().slice(0, 8);
    const projectName = `T5 chat ${tag}`;
    const internalTitle = `T5 site team ${tag}`;
    const externalTitle = `T5 client follow-up ${tag}`;
    const internalText = `Internal note ${tag}: tiles arrive Monday`;
    const replyText = `Reply from the client ${tag}`;
    const participantName = `T5 Client ${tag}`;
    const participantEmail = `t5-ext-${tag}@client.test`;
    const admin = await alphaApi(playwright, "administrator");
    let projectId = "";
    let participantId = "";
    let revoked = false;
    let externalContext: Awaited<ReturnType<typeof browser.newContext>> | null = null;
    try {
      projectId = await createDraftProject(admin, { name: projectName, clientId: alpha.clients[0], supervisorId: MANAGER.id });

      // 1. Internal conversation + a message (Enter on desktop, Send on phones), persisted after a reload.
      await page.goto(`/projects/${projectId}?tab=messages`);
      await expect(page.getByTestId("project-messages-tab")).toBeVisible();
      const internalId = await createThread(page, internalTitle, "internal");
      const composer = page.getByTestId("chat-composer-input");
      await composer.fill(internalText);
      if (mobile) await page.getByTestId("chat-send").click();
      else await composer.press("Enter");
      await expect(page.getByTestId("chat-log")).toContainText(internalText);
      await expect(composer).toHaveValue("");
      await page.reload();
      await expect(page.getByTestId("chat-conversation")).toContainText(internalTitle);
      await expect(page.getByTestId("chat-log")).toContainText(internalText);
      if (mobile) await expectNoHorizontalScroll(page);
      await backToThreads(page, mobile);

      // 2. External conversation (no participant yet).
      const externalId = await createThread(page, externalTitle, "external");
      await backToThreads(page, mobile);
      // The invite dialog preselects the only external conversation from the refreshed thread list.
      await expect(page.getByTestId(`chat-thread-${externalId}`)).toBeVisible();

      // 3. Invite an external participant; the only external conversation is preselected; the link is shown once.
      await page.getByTestId("chat-section-participants").click();
      await expect(page.getByTestId("ext-participants-panel")).toBeVisible();
      await page.getByTestId("ext-invite-open").click();
      const invite = page.getByTestId("ext-invite-dialog");
      await invite.getByTestId("ext-invite-role").selectOption("customer");
      await invite.getByTestId("ext-invite-name").fill(participantName);
      await invite.getByTestId("ext-invite-email").fill(participantEmail);
      await expect(invite.getByTestId(`ext-invite-thread-${externalId}`)).toBeChecked();
      const invited = page.waitForResponse((answer) => answer.url().endsWith(`/api/projects/${projectId}/external-participants`) && answer.request().method() === "POST");
      await invite.getByTestId("ext-invite-submit").click();
      const invitedResponse = await invited;
      expect(invitedResponse.status(), await invitedResponse.text()).toBe(201);
      participantId = ((await invitedResponse.json()) as { item: { _id: string } }).item._id;
      await expectToast(page, `${participantName} is invited.`);
      const linkDialog = page.getByTestId("ext-link-dialog");
      const link = await linkDialog.getByTestId("ext-invite-link").inputValue();
      expect(link).toMatch(/\/external\/[A-Za-z0-9_-]{20,}$/);
      await linkDialog.getByRole("button", { name: "Done" }).click();
      await expect(linkDialog).toBeHidden();
      await expect(page.getByTestId(`ext-status-${participantId}`)).toHaveText("Active");
      const mails = (await readOutbox(page.request)).filter((mail) => mail.to.includes(participantEmail));
      expect(mails, "the invitation email").toHaveLength(1);
      expect(`${mails[0].text ?? ""}${mails[0].html ?? ""}`).toContain(new URL(link).pathname);

      // 4. The magic link in a new context WITHOUT cookies: only the external conversation; the participant replies.
      const device: BrowserContextOptions = {
        viewport: testInfo.project.use.viewport,
        userAgent: testInfo.project.use.userAgent,
        deviceScaleFactor: testInfo.project.use.deviceScaleFactor,
        isMobile: testInfo.project.use.isMobile,
        hasTouch: testInfo.project.use.hasTouch,
      };
      externalContext = await browser.newContext({ ...device, baseURL: TEST_BASE_URL, storageState: { cookies: [], origins: [] } });
      const external = await externalContext.newPage();
      const externalErrors = await watchPageErrors(external);
      await external.goto(new URL(link).pathname);
      await expect(external.getByTestId("external-portal")).toBeVisible();
      await expect(external.getByTestId("external-project")).toHaveText(projectName);
      const conversation = external.getByTestId("external-conversation");
      await expect(conversation).toContainText(externalTitle);
      await expect(external.locator('[data-testid^="external-thread-"]')).toHaveCount(0);
      await expect(external.getByTestId("external-portal")).not.toContainText(internalTitle);
      await expect(external.getByTestId("external-portal")).not.toContainText(internalText);
      const portal = (await (await external.request.get(`/api/external/${new URL(link).pathname.split("/").pop()}`)).json()) as { item: { threads: Array<{ _id: string }> } };
      expect(portal.item.threads.map((thread) => thread._id)).toEqual([externalId]);
      expect(portal.item.threads.map((thread) => thread._id)).not.toContain(internalId);
      const externalInput = external.getByTestId("external-composer-input");
      await externalInput.fill(replyText);
      if (mobile) await external.getByTestId("external-send").click();
      else await externalInput.press("Enter");
      await expect(external.getByTestId("external-log")).toContainText(replyText);
      await external.reload();
      await expect(external.getByTestId("external-log")).toContainText(replyText);
      await expectNoHorizontalScroll(external);
      externalErrors.assertClean();

      // 5. The manager sees the reply in the external conversation.
      await page.goto(`/projects/${projectId}?tab=messages&thread=${externalId}`);
      await expect(page.getByTestId("chat-conversation")).toContainText(externalTitle);
      await expect(page.getByTestId("chat-log")).toContainText(replyText);
      await expect(page.getByTestId("chat-log")).toContainText(participantName);
      await backToThreads(page, mobile);

      // 6. Revoke → the link answers with the neutral "Link not valid" page (no project data).
      await page.getByTestId("chat-section-participants").click();
      await page.getByTestId(`ext-revoke-${participantId}`).click();
      await page.getByTestId("ext-revoke-dialog").getByTestId("ext-revoke-confirm").click();
      await expectToast(page, `Access of ${participantName} revoked.`);
      revoked = true;
      await expect(page.getByTestId(`ext-status-${participantId}`)).toHaveText("Revoked");
      await page.reload();
      await page.getByTestId("chat-section-participants").click();
      await expect(page.getByTestId(`ext-status-${participantId}`)).toHaveText("Revoked");
      if (mobile) await expectNoHorizontalScroll(page);

      await external.reload();
      const invalid = external.getByTestId("external-invalid");
      await expect(invalid).toContainText("Link not valid");
      await expect(external.getByTestId("external-portal")).not.toContainText(projectName);
      await expect(external.getByTestId("external-conversation")).toHaveCount(0);
      await expectNoHorizontalScroll(external);
      externalErrors.assertClean();
    } finally {
      await externalContext?.close();
      const cleanup = new Cleanup();
      if (projectId && participantId && !revoked) {
        await cleanup.attempt("revoke participant", () => admin.post(`/api/projects/${projectId}/external-participants/${participantId}/revoke`), [200, 404, 409]);
      }
      if (projectId) await removeDraftProject(admin, cleanup, projectId);
      await admin.dispose();
      cleanup.assertClean(`chat journey ${tag}`);
    }
  });
});

test.describe("voice messages option (desktop, shared company setting)", () => {
  test.describe.configure({ mode: "serial" });
  test.use({ storageState: authFile("alpha", "manager") });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chrome", "toggles Alpha's paid option: desktop-chrome only, restored afterwards");
  });

  test("the voice button is hidden while voiceMessages is off and shown once the Super Admin enables it", async ({ page, playwright }) => {
    const tag = randomUUID().slice(0, 8);
    const admin = await alphaApi(playwright, "administrator");
    const superAdmin = await superAdminApi(playwright);
    const quotasUrl = `/api/admin/companies/${alpha.id}/quotas`;
    let projectId = "";
    let initial: boolean | null = null;
    try {
      const overview = await itemOf<{ paidOptions: { voiceMessages: boolean } }>(await superAdmin.get(quotasUrl), 200);
      initial = overview.paidOptions.voiceMessages;
      expect(initial, "Alpha starts with voice messages off").toBe(false);
      projectId = await createDraftProject(admin, { name: `T5 voice ${tag}`, clientId: alpha.clients[0], supervisorId: MANAGER.id });
      const thread = await itemOf<{ _id: string }>(await admin.post(`/api/projects/${projectId}/threads`, { data: { title: `T5 voice ${tag}`, visibility: "internal" } }), 201);

      await page.goto(`/projects/${projectId}?tab=messages&thread=${thread._id}`);
      await expect(page.getByTestId("chat-composer")).toBeVisible();
      await expect(page.getByTestId("chat-send")).toBeVisible();
      await expect(page.getByTestId("chat-voice-record")).toHaveCount(0);
      const me = (await (await page.request.get("/api/me")).json()) as { user: { featureFlags?: Record<string, unknown> } };
      expect(me.user.featureFlags?.voiceMessages).toBe(false);

      await itemOf(await superAdmin.patch(quotasUrl, { data: { featureFlags: { voiceMessages: true } } }), 200);
      await page.reload();
      const record = page.getByTestId("chat-voice-record");
      await expect(record).toBeVisible();
      await expect(record).toHaveAttribute("aria-pressed", "false");

      await itemOf(await superAdmin.patch(quotasUrl, { data: { featureFlags: { voiceMessages: false } } }), 200);
      await page.reload();
      await expect(page.getByTestId("chat-send")).toBeVisible();
      await expect(page.getByTestId("chat-voice-record")).toHaveCount(0);
    } finally {
      const cleanup = new Cleanup();
      if (initial !== null) await cleanup.attempt("restore voiceMessages", () => superAdmin.patch(quotasUrl, { data: { featureFlags: { voiceMessages: initial } } }), [200]);
      if (projectId) await removeDraftProject(admin, cleanup, projectId);
      await admin.dispose();
      await superAdmin.dispose();
      cleanup.assertClean(`voice option ${tag}`);
    }
  });
});
