/**
 * M06/T6: accessibility of the project Messages tab and the external portal (01-TESTING-STRATEGY.md §4.6, M06 §7 T6).
 *  - axe, manager, desktop + phone, on an own draft project (an internal conversation with a message, an external one
 *    with an own participant and a message): Messages tab (thread list; the open conversation), the thread settings
 *    dialog, the participants panel and the invite dialog: 0 serious / critical;
 *  - axe, no session, desktop + phone: /external/[token] of the own participant, and the neutral page of an unknown link;
 *  - keyboard: a message is sent with Enter (desktop); the thread settings and invite dialogs (opened from state) close
 *    with Escape and give the focus back to their opener.
 * Own data only (the seeded threads and participants are never opened, so no read marker of the seed moves): the
 * participant is revoked and the project deleted afterwards.
 */
import { randomUUID } from "crypto";

import type { Page } from "@playwright/test";

import { TEST_BASE_URL } from "../setup/test-env";
import { authFile, expect, seedIds, test } from "../e2e/fixtures";
import { A11Y_VIEWPORTS, expectNoSeriousViolations, tabUntilFocused } from "../e2e/m05/axe";
import { Cleanup, createDraftProject, itemOf, removeDraftProject } from "../e2e/m06/helpers";

const alpha = seedIds().companies.alpha;
const tag = randomUUID().slice(0, 8);
const fixture = { projectId: "", internalId: "", externalId: "", participantId: "", token: "" };

test.beforeAll(async ({ playwright }) => {
  const admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
  try {
    fixture.projectId = await createDraftProject(admin, { name: `T6 chat ${tag}`, clientId: alpha.clients[0], supervisorId: alpha.users.manager!.id });
    const base = `/api/projects/${fixture.projectId}`;
    const invited = await admin.post(`${base}/external-participants`, { data: { role: "customer", name: `T6 Client ${tag}`, email: `t6-ext-${tag}@client.test` } });
    expect(invited.status(), await invited.text()).toBe(201);
    const invite = (await invited.json()) as { item: { _id: string }; inviteUrl: string };
    fixture.participantId = invite.item._id;
    fixture.token = new URL(invite.inviteUrl).pathname.split("/").pop()!;
    fixture.internalId = (await itemOf<{ _id: string }>(await admin.post(`${base}/threads`, { data: { title: `T6 site team ${tag}`, visibility: "internal" } }), 201))._id;
    fixture.externalId = (
      await itemOf<{ _id: string }>(await admin.post(`${base}/threads`, { data: { title: `T6 client ${tag}`, visibility: "external", externalParticipantIds: [fixture.participantId] } }), 201)
    )._id;
    await itemOf(await admin.post(`${base}/threads/${fixture.internalId}/messages`, { data: { kind: "text", body: `T6 internal message ${tag}` } }), 201);
    await itemOf(await admin.post(`${base}/threads/${fixture.externalId}/messages`, { data: { kind: "text", body: `T6 message to the client ${tag}` } }), 201);
  } finally {
    await admin.dispose();
  }
});

test.afterAll(async ({ playwright }) => {
  if (!fixture.projectId) return;
  const admin = await playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", "administrator") });
  const cleanup = new Cleanup();
  try {
    if (fixture.participantId) {
      await cleanup.attempt("revoke participant", () => admin.post(`/api/projects/${fixture.projectId}/external-participants/${fixture.participantId}/revoke`), [200, 404, 409]);
    }
    await removeDraftProject(admin, cleanup, fixture.projectId);
  } finally {
    await admin.dispose();
  }
  cleanup.assertClean(`T6 chat ${tag}`);
});

async function openMessages(page: Page, threadId?: string) {
  await page.goto(`/projects/${fixture.projectId}?tab=messages${threadId ? `&thread=${threadId}` : ""}`);
  await expect(page.getByTestId("project-messages-tab")).toBeVisible();
  if (threadId) await expect(page.getByTestId("chat-log").locator('[data-testid^="chat-message-"]').first()).toBeVisible();
  else await expect(page.getByTestId(`chat-thread-${fixture.internalId}`)).toBeVisible();
}

type Scenario = { name: string; open: (page: Page) => Promise<void> };

const MANAGER_SCENARIOS: Scenario[] = [
  { name: "Messages tab, thread list", open: (page) => openMessages(page) },
  { name: "Messages tab, internal conversation", open: (page) => openMessages(page, fixture.internalId) },
  { name: "Messages tab, external conversation", open: (page) => openMessages(page, fixture.externalId) },
  {
    name: "thread settings dialog",
    open: async (page) => {
      await openMessages(page, fixture.externalId);
      await page.getByTestId("chat-thread-settings").click();
      await expect(page.getByTestId("chat-thread-dialog").getByTestId("chat-thread-save")).toBeVisible();
    },
  },
  {
    name: "new conversation dialog",
    open: async (page) => {
      await openMessages(page);
      await page.getByTestId("chat-new-thread").click();
      await expect(page.getByTestId("chat-thread-dialog").getByTestId("chat-thread-save")).toBeVisible();
    },
  },
  {
    name: "participants panel",
    open: async (page) => {
      await openMessages(page);
      await page.getByTestId("chat-section-participants").click();
      await expect(page.getByTestId(`ext-participant-${fixture.participantId}`)).toBeVisible();
    },
  },
  {
    name: "invite dialog",
    open: async (page) => {
      await openMessages(page);
      await page.getByTestId("chat-section-participants").click();
      await page.getByTestId("ext-invite-open").click();
      await expect(page.getByTestId("ext-invite-dialog").getByTestId("ext-invite-submit")).toBeVisible();
    },
  },
];

test.describe("M06 project messages accessibility (axe, manager)", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  for (const viewport of A11Y_VIEWPORTS) {
    for (const scenario of MANAGER_SCENARIOS) {
      test(`${scenario.name} (${viewport.name}): 0 serious/critical`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await scenario.open(page);
        await expectNoSeriousViolations(page, `${scenario.name} (${viewport.name})`);
      });
    }
  }
});

test.describe("M06 external portal accessibility (axe, no session)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const viewport of A11Y_VIEWPORTS) {
    test(`/external/[token] (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/external/${fixture.token}`);
      await expect(page.getByTestId("external-project")).toHaveText(`T6 chat ${tag}`);
      await expect(page.getByTestId("external-log").locator('[data-testid^="external-message-"]').first()).toBeVisible();
      await expect(page.getByTestId("external-composer-input")).toBeVisible();
      await expectNoSeriousViolations(page, `/external/[token] (${viewport.name})`);
    });

    test(`/external/[unknown] neutral page (${viewport.name}): 0 serious/critical`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/external/${"x".repeat(43)}`);
      await expect(page.getByTestId("external-invalid")).toBeVisible();
      await expectNoSeriousViolations(page, `/external invalid (${viewport.name})`);
    });
  }
});

test.describe("M06 project messages keyboard", () => {
  test.use({ storageState: authFile("alpha", "manager") });

  test("Enter sends a message (desktop); Shift+Enter adds a line", async ({ page }) => {
    await openMessages(page, fixture.internalId);
    const input = page.getByTestId("chat-composer-input");
    await input.focus();
    await page.keyboard.type(`T6 keyboard ${tag}`);
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("second line");
    await expect(input).toHaveValue(`T6 keyboard ${tag}\nsecond line`);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("chat-log")).toContainText(`T6 keyboard ${tag}`);
    await expect(input).toHaveValue("");
    await page.reload();
    await expect(page.getByTestId("chat-log")).toContainText(`T6 keyboard ${tag}`);
  });

  test("thread settings: Tab reaches Save, Escape closes the dialog and the focus returns to the settings button", async ({ page }) => {
    await openMessages(page, fixture.externalId);
    const opener = page.getByTestId("chat-thread-settings");
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("chat-thread-dialog");
    await expect(dialog).toBeVisible();
    expect(await tabUntilFocused(page, "chat-thread-save"), "Tab reaches Save").toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("invite dialog: Tab reaches Send invitation, Escape closes it and the focus returns to Invite", async ({ page }) => {
    await openMessages(page);
    await page.getByTestId("chat-section-participants").click();
    const opener = page.getByTestId("ext-invite-open");
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("ext-invite-dialog");
    await expect(dialog).toBeVisible();
    expect(await tabUntilFocused(page, "ext-invite-submit"), "Tab reaches the submit button").toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
});
