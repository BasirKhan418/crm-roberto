/**
 * M06/T5 (b) (mobile-chrome + mobile-safari): site photos from the phone.
 *  - the technician (team member of the project, assigned today) adds a "Before" photo from the project's Photos tab
 *    and reports a defect with a photo + comment from /field ("Report a problem" on today's card); both photos carry
 *    EXIF GPS (tests/fixtures/images/sample-gps.jpg) and are listed after a reload;
 *  - the manager (a second, desktop browser context) sees both in Photos (lightbox: phase, category, comment, uploader)
 *    and in History (deep link back to the photo);
 *  - GPS is never exposed: no location key in the media / timeline payloads (Alpha keeps keepGps off) and no
 *    coordinates in the lightbox.
 * Own data only: a draft project of Alpha's first client with today's assignment of the technician, deleted afterwards
 * (photos deleted first, then the assignment and the project).
 */
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import type { APIRequestContext } from "@playwright/test";

import { TEST_BASE_URL } from "../../setup/test-env";
import { authFile, expect, expectNoHorizontalScroll, expectToast, isMobileProject, seedIds, test, watchPageErrors } from "../fixtures";
import { luxembourgDayAndTime } from "../m05/helpers";
import { allKeys, alphaApi, Cleanup, createDraftProject, itemOf, removeDraftProject } from "./helpers";

const alpha = seedIds().companies.alpha;
const MANAGER = alpha.users.manager!;
const TECHNICIAN = alpha.users.technician!;
const GPS_PHOTO = readFileSync(path.join(process.cwd(), "tests", "fixtures", "images", "sample-gps.jpg"));
/** Keys that would carry a position (M06 §4.2: location only when the company keeps GPS). */
const LOCATION_KEYS = ["location", "lat", "lng", "latitude", "longitude", "gps", "GPSLatitude", "GPSLongitude", "accuracyM"];

type Media = { _id: string; phase: string; category: string; comment: string | null; processingStatus: string; uploadedBy: { _id: string; name: string | null } };

async function listMedia(api: APIRequestContext, projectId: string): Promise<{ items: Media[] }> {
  const response = await api.get(`/api/projects/${projectId}/media?limit=100`);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as { items: Media[] };
}

test.describe("site photos from the phone (technician) → manager's Photos and History", () => {
  test.use({ storageState: authFile("alpha", "technician") });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "photo capture is the phone flow (mobile-chrome + mobile-safari)");
  });

  test("Before photo + defect report with comment; the manager sees both, GPS never exposed", async ({ page, browser, playwright }) => {
    test.setTimeout(180_000);
    const tag = randomUUID().slice(0, 8);
    const beforeComment = `T5 before ${tag}`;
    const defectComment = `T5 defect ${tag}: cracked tile in the hall`;
    const admin = await alphaApi(playwright, "administrator");
    const manager = await alphaApi(playwright, "manager");
    let projectId = "";
    let managerContext: Awaited<ReturnType<typeof browser.newContext>> | null = null;
    try {
      projectId = await createDraftProject(admin, { name: `T5 photos ${tag}`, clientId: alpha.clients[0], supervisorId: MANAGER.id, teamUserIds: [TECHNICIAN.id] });
      const today = luxembourgDayAndTime(new Date()).day;
      // A free early slot: double bookings are refused since the 18 Dec 2026 spec, and the seed already books the
      // technician during the working day.
      const assignment = await itemOf<{ _id: string }>(await admin.post(`/api/projects/${projectId}/assignments`, { data: { userId: TECHNICIAN.id, startDate: today, endDate: today, startTime: "05:00", endTime: "06:00" } }), 201);

      // 1. "Before" photo from the project's Photos tab.
      await page.goto(`/projects/${projectId}?tab=photos`);
      await expect(page.getByTestId("project-photos-tab")).toBeVisible();
      await page.getByTestId("media-add-open").click();
      const panel = page.getByTestId("media-upload-panel");
      await expect(panel.getByTestId("media-uploader")).toBeVisible();
      await panel.getByTestId("media-upload-input").setInputFiles({ name: `before-${tag}.jpg`, mimeType: "image/jpeg", buffer: GPS_PHOTO });
      await expect(panel.getByTestId("media-upload-chip")).toHaveAttribute("data-status", "queued");
      await panel.getByTestId("media-upload-phase").getByText("Before", { exact: true }).click();
      await expect(panel.getByTestId("media-upload-phase-before")).toBeChecked();
      await panel.getByTestId("media-upload-category").selectOption("progress");
      await panel.getByTestId("media-upload-comment").fill(beforeComment);
      await panel.getByTestId("media-upload-submit").click();
      await expectToast(page, "Items added: 1.");
      await expect(panel).toBeHidden();
      await expect(page.getByTestId("media-grid").locator('[data-testid^="media-item-"]')).toHaveCount(1);
      await expectNoHorizontalScroll(page);

      // 2. Defect report with a photo and a comment from /field (today's card of the project).
      await page.goto("/field");
      const card = page.getByTestId(`field-today-${assignment._id}`);
      await expect(card).toContainText(`T5 photos ${tag}`);
      await expect(card.getByTestId("field-take-photo")).toBeVisible();
      await card.getByTestId("field-report-problem").click();
      const problem = page.getByTestId("media-problem-panel");
      await expect(problem.getByTestId("media-uploader")).toHaveAttribute("data-mode", "problem");
      await problem.getByTestId("media-upload-input").setInputFiles({ name: `defect-${tag}.jpg`, mimeType: "image/jpeg", buffer: GPS_PHOTO });
      await problem.getByTestId("media-upload-category").selectOption("defect");
      await problem.getByTestId("media-upload-comment").fill(defectComment);
      await problem.getByTestId("media-upload-submit").click();
      await expectToast(page, "Problem reported. The project managers are notified.");
      await expect(problem).toBeHidden();
      await expectNoHorizontalScroll(page);

      // 3. Persisted: both listed for the technician after a reload; no location in the payload.
      const mine = await listMedia(page.request, projectId);
      expect(mine.items).toHaveLength(2);
      const before = mine.items.find((item) => item.comment === beforeComment)!;
      const defect = mine.items.find((item) => item.comment === defectComment)!;
      expect(before).toMatchObject({ phase: "before", category: "progress", uploadedBy: { _id: TECHNICIAN.id } });
      expect(defect).toMatchObject({ category: "defect", uploadedBy: { _id: TECHNICIAN.id } });
      expect(LOCATION_KEYS.filter((key) => allKeys(mine).has(key)), "no location in the technician's payload").toEqual([]);
      await page.goto(`/projects/${projectId}?tab=photos`);
      await expect(page.getByTestId(`media-item-${before._id}`)).toBeVisible();
      await expect(page.getByTestId(`media-item-${defect._id}`)).toContainText("Defect");
      await expectNoHorizontalScroll(page);

      // 4. The manager (desktop) sees both photos once processed; the lightbox shows the details, never a position.
      await expect
        .poll(async () => (await listMedia(manager, projectId)).items.map((item) => item.processingStatus).sort(), { timeout: 60_000 })
        .toEqual(["ready", "ready"]);
      managerContext = await browser.newContext({ baseURL: TEST_BASE_URL, viewport: { width: 1440, height: 900 }, storageState: authFile("alpha", "manager") });
      const desk = await managerContext.newPage();
      const deskErrors = await watchPageErrors(desk);
      await desk.goto(`/projects/${projectId}?tab=photos`);
      const beforeTile = desk.getByTestId(`media-item-${before._id}`);
      await expect(beforeTile).toHaveAttribute("data-state", "image");
      await expect(beforeTile).toContainText("Before");
      await expect(desk.getByTestId(`media-item-${defect._id}`)).toContainText("Defect");
      await beforeTile.click();
      const lightbox = desk.getByTestId("media-lightbox");
      await expect(lightbox.getByTestId("media-lightbox-image")).toBeVisible();
      await expect(lightbox.getByTestId("media-lightbox-uploader")).toHaveText(TECHNICIAN.name);
      await expect(lightbox.getByTestId("media-lightbox-comment")).toContainText(beforeComment);
      await expect(lightbox.getByTestId("media-lightbox-captured")).toContainText("2026");
      await expect(lightbox.getByTestId("media-download-original")).toBeVisible();
      const lightboxText = (await lightbox.innerText()).replace(/\s+/g, " ");
      expect(lightboxText, "no GPS coordinates in the lightbox").not.toMatch(/49[.,]6\d|6[.,]1[23]\d|GPS|latitude|longitude/i);
      await desk.keyboard.press("Escape");
      await expect(lightbox).toBeHidden();

      const managerMedia = await listMedia(manager, projectId);
      expect(LOCATION_KEYS.filter((key) => allKeys(managerMedia).has(key)), "no location in the manager's media payload").toEqual([]);
      const timeline = await manager.get(`/api/projects/${projectId}/timeline`);
      expect(timeline.status()).toBe(200);
      const timelinePayload = await timeline.json();
      expect(LOCATION_KEYS.filter((key) => allKeys(timelinePayload).has(key)), "no location in the timeline payload").toEqual([]);

      // 5. History: both photos, the defect with its category; a photo row opens it in Photos.
      await desk.goto(`/projects/${projectId}?tab=history`);
      await expect(desk.getByTestId("project-history-tab")).toBeVisible();
      await expect(desk.getByTestId(`timeline-item-${defect._id}`)).toContainText("Defect");
      const beforeRow = desk.getByTestId(`timeline-item-${before._id}`);
      await expect(beforeRow).toContainText("Before");
      await beforeRow.click();
      await expect(desk).toHaveURL(new RegExp(`tab=photos.*media=${before._id}|media=${before._id}.*tab=photos`));
      await expect(desk.getByTestId("media-lightbox").getByTestId("media-lightbox-comment")).toContainText(beforeComment);
      deskErrors.assertClean();
    } finally {
      await managerContext?.close();
      const cleanup = new Cleanup();
      if (projectId) {
        try {
          for (const item of (await listMedia(manager, projectId)).items) {
            await cleanup.attempt(`delete media ${item._id}`, () => manager.delete(`/api/projects/${projectId}/media/${item._id}`), [200, 404]);
          }
        } catch (error) {
          cleanup.note(`list media: ${String(error)}`);
        }
        await removeDraftProject(admin, cleanup, projectId);
      }
      await admin.dispose();
      await manager.dispose();
      cleanup.assertClean(`photos journey ${tag}`);
    }
  });
});
