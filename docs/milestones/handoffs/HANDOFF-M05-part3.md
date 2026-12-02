# Handoff: M05 Planning, employees & absences, checklists, reminders, PWA & push (part 3)

- Date: 2026-12-02   Branch: `milestone/m05-planning-pwa`   Tag: none (mid-milestone)
- Last step commits: 7522aad M05/F1, 59b0713 M05/F2, 61107a4 M05/F3, 5891493 M05/F4, then this handoff commit.
- Draft PR #6 (base `main`) runs CI on this branch. Run 46880640177 on 8051b80 (part 2) was **green**. This handoff
  commit is pushed: check its run with `gh run list -b milestone/m05-planning-pwa -L 1` (never push while a run is in
  progress). It is the first CI run of the F1–F4 UI: if it is red, root-cause it first (the full E2E suite was NOT run
  locally in part 3; only targeted browser smoke checks were).

## 1. Status
**Partial (part 3).** Every backend step (B1–B6, parts 1–2) and every frontend step (F1–F4, this session) is done.
**Next step: T1.** Then T2–T8, the gate (incl. perf + TESTING-GUIDE-M05.md) and the final handoff (HANDOFF-M05.md
covering parts 1, 2, 3 and 4).

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| Phase A (part 3) | ✅ | – | CI 46880640177 green; baseline unit 1776, int 659, security 919 (fresh seed), tsc ok |
| B1–B6, pre | ✅ | parts 1–2 | |
| F1 | ✅ | 7522aad | /planning; D32, D33 |
| F2 | ✅ | 59b0713 | /team/absences; D34 |
| F3 | ✅ | 61107a4 | /field, checklist sheet, PWA register / push / install; D35 |
| F4 | ✅ | 5891493 | site reminders, checklist templates, notification prefs |
| T1–T8, Gate | ⬜ | | next: T1 |

## 3. What now exists (exact paths, this session)

### Pages (all `'use client'`, auth guard + `getDefaultCrmLandingPath` redirect like /tenders)
- `app/planning/page.tsx` → `components/planning/planning-workspace.tsx` (query `?view=day|week|month&date=&mode=sites|people`).
- `app/team/absences/page.tsx` → `components/absences/absences-workspace.tsx` (`?tab=mine|team`).
- `app/field/page.tsx` → `components/field/field-workspace.tsx`.
- `app/settings/site-reminders/page.tsx` → `components/settings/site-reminder-rules.tsx`.
- `app/settings/checklists/page.tsx` → `components/settings/checklist-templates.tsx`.
- `app/profile/page.tsx`: + `components/profile/notification-prefs-card.tsx` (card above "password").

### Components
- `components/planning/`: `planning-shared.tsx` (`AbsenceIcon`, `absenceTypeLabel`, `formatPlanningDay`, `ProgressBar`, `PersonInitials`, `LateBadge`), `sites-grid.tsx` (`SitesGrid`, `DayHeader`, `gridTemplate`), `people-grid.tsx` (`PeopleGrid`, dnd-kit), `planning-agenda.tsx` (`PlanningAgenda`, phones < 768 px), `assign-dialog.tsx` (`AssignDialog` → POST `/api/projects/[id]/assignments`, shows `double_booked` warnings), `planning-workspace.tsx`.
- `components/absences/`: `absence-list.tsx` (`AbsenceList`, `AbsenceStatusBadge`, `absencePeriod`), `absence-request-form.tsx` (ResponsivePanel; attachment via `hooks/private-upload.ts`; camera button on phones; manager on-behalf + "record as approved" for sickness), `absence-review-dialog.tsx` (`AbsenceReviewDialog`, `ConflictList`, `conflictPlanningHref` → `/planning?view=day&date=<d>&mode=people`), `absence-month-view.tsx` (approved absences, `scope=team&status=approved`, limit 100), `absences-workspace.tsx`.
- `components/field/`: `field-workspace.tsx` (today cards, tasks, absences shortcut, unread notifications from `/api/activity?…&isRead=false&limit=5`), `checklist-sheet.tsx` (`ChecklistSheet`: GET `/api/checklists/[id]`, PATCH item `{confirmed|note|photo}`, POST `/complete`; read-only offline / completed).
- `components/pwa/`: `sw-register.tsx` (`ServiceWorkerRegister`, mounted in `app/layout.tsx`; follows the worker's `roby:navigate` message), `push-enable.tsx` (`PushEnableCard`), `install-prompt.tsx` (`InstallPrompt`).
- `components/settings/site-reminder-rules.tsx` (`SiteReminderRules`, `offsetLabel`), `components/settings/checklist-templates.tsx` (`ChecklistTemplates`).
- Changed: `components/app-sidebar.tsx` (legacy navItems `field` "My day" /field, `planning` /planning, `absences` /team/absences, gated by `canAccessCrmPath`, test ids `nav-field|nav-planning|nav-absences`; NOT in `/api/sidebar`, M04-D29); `app/settings/layout.tsx` (nav `siteReminders`, `checklists` as CONFIGURATION_KEYS, test ids `settings-nav-site-reminders|settings-nav-checklists`); `components/ui/KpiCards.tsx` (optional `testId`, additive).

### Hooks / lib
- `hooks/usePlanning.ts` (`usePlanning`, `planningKey`, `useRefreshPlanning`), `hooks/useAbsences.ts` (`useAbsences`, `useRefreshAbsences` also revalidates `/api/planning*`), `hooks/useMyWork.ts` (`useMyWorkToday`, key `/api/me/work/today`), `hooks/useOnlineStatus.ts` (useSyncExternalStore), `hooks/private-upload.ts` (`fileMimeType`, `uploadPrivateFile(presignPath, file)` → presign + PUT; used for absences and checklist photos).
- `hooks/business-query.ts`: `sendBusinessRequest` also accepts `'PUT'` (additive).
- `lib/planning/view.ts` (pure): `planningRange`, `shiftPlanningAnchor`, `endOfMonthDay`, `readPlanningQuery`, `isPlanningMode`, `defaultAssignmentDay`, `barSpan`, `agendaDays`.
- `lib/pwa/client.ts` (pure): `shouldRegisterServiceWorker`, `urlBase64ToUint8Array`, `isIosDevice`, `isStandaloneDisplay`, `pushSupport`, `mapsSearchUrl`, `telHref`, `greetingKey`, `INSTALL_DISMISSED_KEY`.
- `lib/notifications/phone-input.ts` (pure): `toE164`, `DEFAULT_PHONE_COUNTRY_CODE` (+352).
- `lib/route-access.ts`: `/planning` (construction === true + planning:view), `/team` (construction + absences:view), `/field` (construction === true only, any role), `/settings/site-reminders` (construction + planning:manage), `/settings/checklists` (construction + checklists:view); `getDefaultCrmLandingPath`: **technician + construction → `/field` first** (other roles unchanged; the regression test pins standard_user → /expenses).
- `proxy.ts`: protected prefixes `/planning`, `/team`, `/field`.
- `tests/setup/test-env.ts`: `NEXT_PUBLIC_ENABLE_SW: "0"` (D35); `.env.example` comment updated.

### i18n (`lib/i18n/m05-messages.ts`, EN + FR)
- New sub-keys inside the M05 namespaces: `planning.ui.*`, `absences.ui.*`, `field.ui.*` (incl. `field.ui.checklist.*`; the label string is `field.ui.checklistLabel`), `siteReminders.ui.*`, `checklists.ui.*`, `notificationPrefs.ui.*`.
- New top-level namespace `pwa.*` (`pwa.push.*`, `pwa.install.*`).

### data-testids (as built; T5/T6 use these)
- Planning: `planning-view-day|week|month`, `planning-prev|next|today`, `planning-period`, `planning-date`, `planning-supervisor`, `planning-status`, `planning-search`, `planning-filters-toggle` (phones), `planning-mode-sites|people` (desktop), `planning-kpi-active|upcoming|assigned|absent|available`, `planning-sites-grid`, `planning-site-<projectId>` (desktop row; on phones one card PER DAY → use `.first()`), `planning-site-link-<id>`, `planning-bar-<id>`, `planning-count-<id>-<day>`, `planning-people-grid`, `planning-person-<userId>`, `planning-cell-<userId>-<day>` (`data-state` = available|assigned|absent|partial), `planning-drag-<userId>`, `planning-assign-<userId>`, `planning-drop-list`, `planning-drop-<projectId>`, `planning-assign-dialog|site|start|end|submit|warnings|close`, `planning-agenda`, `planning-day-<day>`, `planning-strip-<day>`, `planning-absent-toggle-<day>`, `planning-retry`.
- Absences: `absence-new`, `absence-form` (panel), `absence-person|type|start|end|reason|file|working-days|submit|form-error`, `absence-tab-mine|team`, `absence-row-<id>`, `absence-status-<id>` (`data-status`), `absence-approve-<id>`, `absence-reject-<id>`, `absence-cancel-<id>`, `absence-attachment-<id>`, `absence-review-dialog|note|confirm`, `absence-conflicts`, `absence-conflict-link-<assignmentId>`, `absence-conflicts-close`, `absence-filter-status|type|person`, `absence-month-view|prev|next`, `absence-month-day-<day>`.
- Field: `field-workspace`, `field-date`, `field-offline`, `field-today-<assignmentId>`, `field-maps-<assignmentId>`, `field-call-<assignmentId>`, `field-checklist-open-<checklistId>`, `field-checklist-start-<assignmentId>`, `field-tasks`, `field-absences`, `field-absences-link`, `field-notifications`, `field-notification-<id>`; sheet `checklist-sheet`, `checklist-progress`, `checklist-row-<itemId>`, `checklist-item-<itemId>` (the checkbox), `checklist-note-toggle-<itemId>`, `checklist-note-save-<itemId>`, `checklist-photo-<itemId>` (button), `checklist-photo-input-<itemId>` (hidden file input: use `setInputFiles`), `checklist-photo-view-<itemId>`, `checklist-complete`, `checklist-completed`.
- PWA: `push-card` (`data-state` unsupported|ios_needs_install|idle|checking|working|on|denied|failed|not_configured), `push-enable`, `pwa-install-card`, `pwa-install`, `pwa-install-dismiss`.
- Settings/profile: `site-reminders`, `reminder-rule-<event>`, `reminder-active-<event>`, `reminder-offset-<event>-<minutes>`, `reminder-preset-<event>-<minutes>`, `reminder-offset-input-<event>`, `reminder-offset-add` (assignment_start) / `reminder-offset-add-<event>`, `reminder-channel-<event>-<channel>`, `reminder-recipients-checklist_incomplete`, `reminder-save`; `checklist-templates`, `checklist-template-new|name|add-item|save|archive`, `checklist-template-<id>`, `template-item-<i>`, `template-item-label-<i>`, `template-item-category-<i>`; `notification-prefs`, `prefs-push|email|sms`, `prefs-phone`, `prefs-phone-save`, `push-test`.

## 4. Tests
- **Added this session:** unit `tests/unit/planning/view.test.ts` (32), `tests/unit/push/pwa-client.test.ts` (33, incl. /field + /planning + /team access and the technician landing), `tests/unit/reminders/f4-settings.test.ts` (11).
- **Browser smoke (scratch scripts, not committed) against the dev test server:** /planning desktop (week, month, sites + people) and Pixel 7 (day, month agenda): no console errors, no horizontal scroll (a month-view overflow from `sr-only` spans was fixed by making the grid scroll regions `relative`); /team/absences manager desktop + technician phone, create with a PDF → pending → cancel; /field: `/login` → `/field`, checklist confirm + photo upload + unconfirm, offline banner; settings: rule save, template save, phone save (`621 123 456` → `+352621123456`), test push.
- **Last results (this session, on 5891493):**
```
tsc ok; eslint (changed files) no errors
test:unit      Tests  1852 passed (1852)
test:int       Tests  659 passed (659)          (re-run on the final code)
test:security  919 passed (1.1m)             (fresh seed, final code)
api (absences, checklists, push, reminders, me, feature flags)   146 passed
e2e regression (desktop-chrome + mobile-safari)                  43 passed / 3 skipped
```
- NOT run in part 3: the full API suite, the M03/M04 E2E specs and a11y (they run in CI on this handoff commit and in the gate).

## 5. Deviations / decisions (M05-D32…D35)
- **D32, planning month = calendar month.** `planningRange("month")` = the 1st → last day of the anchor's month (28–31 day columns, under the API's 42-day cap), not the calendar's 6-week grid. Why: the planning month is a Gantt; padding weeks only widen it and blur "this month". Week = Monday → Sunday; day = the anchor.
- **D33, drag target in the People view = a side list of sites.** People rows have a grip handle (dnd-kit Pointer/Touch/Keyboard sensors) and drop onto a site card of the right-hand list (`planning-drop-<projectId>`); the drop opens the assign dialog (site prefilled, day = today when in range, else the range start). The keyboard alternative is a per-row "Assign" button (`planning-assign-<userId>`, dialog with a site select), not a per-cell menu. Why: a "project cell" needs a project target; one droppable per site keeps the DOM small (a month × 60 people would be 1,800+ drop cells) and the same dialog serves both paths.
- **D34, absence attachment picker.** The file input has no `capture` attribute (a PDF sick note stays pickable); phones get a second "Take a photo" button with `capture="environment"`. Why: `capture` forces the camera on iOS/Android and would block PDFs. Same pattern as M04's tender upload dialog.
- **D35, service-worker registration.** `NEXT_PUBLIC_ENABLE_SW`: `1` = always register on load (also `next dev`), `0` = never, empty = production builds only. The test server sets `0`. The "Enable notifications" button registers `/sw.js` itself when no registration exists (user gesture), subscribes with `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and POSTs `subscription.toJSON()` to `/api/push/subscribe`. Why: CI's test server is a production build, so an automatic worker would be present in every E2E run (WebKit/Chromium differences, claimed clients) without any test asking for it; the PWA spec (T5) registers `/sw.js` explicitly instead, and real users still get the worker on load in production.
- Not decisions, recorded for accuracy: `/field` is open to every role of a construction company (self API; the sidebar shows "My day" to all of them); the planning supervisor filter lists `useCompanyUsers` (users:view) else `/api/tasks/assignees`; the absences team tab shows approve/reject only for others' pending requests (own review is 403 server-side); the profile notification card shows for every company (the prefs/test routes are company-self).

## 6. Plan files updated
None yet (end of M05: README §5, 00-GROUND-RULES §5, M06–M08 "Built in M05").

## 7. Known issues & tech debt
- KI-003 unchanged. Parts 1–2 items unchanged.
- Headless Chromium reports `Notification.permission === "denied"` unless the test grants it: the push card then shows "blocked" (`data-state="denied"`). E2E must `context.grantPermissions(["notifications"])` (Chromium only, after any WebKit skip) before loading /field.
- On phones the planning agenda repeats a site card per day (`planning-site-<id>` is not unique in week/month): use `.first()` or scope to `planning-day-<day>`.
- The settings nav bar scrolls horizontally inside itself on desktop now that it has 12 entries (existing design: `overflow-x-auto`; the page itself does not scroll).
- The seeded dev DB used for the smoke checks had Alpha's reminder rules, a template and the administrator's phone changed: the dev server must be restarted (re-seed) before running suites (it is stopped at the end of this session).

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **T1–T4 extend the B-step tests** (only add what is missing). Candidates found while building the UI: unit EN/FR key parity of `m05Messages` (no such test exists; a missing FR key silently falls back), availability states / `availabilityOn` edge cases, planning cache invalidation on absence approval, `expectIndexUsed` on the ScheduledNotification queue query `{status, sendAt}`, tenant matrix for push/me routes, mass assignment `status: "approved"` by a technician on POST /api/absences (stays pending). Check the existing files first: `tests/unit/{planning,absences,checklists,push,reminders}/*`, `tests/integration/{planning,absences,checklists,push,reminders,me}/*`, `tests/api/{absences,checklists,push,reminders,me}/*`, `tests/security/*`.
- **T5 E2E** goes in `tests/e2e/m05/` with `tests/e2e/fixtures.ts`. Rules: never confirm/complete `checklists.today` except in the technician journey (T5 mobile); never delete `planning.technicianToday`; create own absences with unique far-future dates (API specs use 2031–2039; the part-3 smoke used 2041) and cancel them; restore Alpha's reminder rules and any prefs a spec changes; flows that save shared settings run desktop-chrome only; grant notifications inside the test (Chromium only). Drag: dnd-kit PointerSensor needs a 6 px move before it activates (use `mouse.down`, several `mouse.move` steps, `mouse.up`), or use the "Assign" button path.
- **T5 PWA spec:** `GET /manifest.webmanifest`, `/sw.js` headers (`Service-Worker-Allowed: /`, no redirect), in Chromium `navigator.serviceWorker.register('/sw.js')` from the page (the test server never auto-registers, D35), and the push-enable flow with `PushManager.prototype.subscribe` stubbed via `addInitScript` to return an object whose `toJSON()` has an allow-listed endpoint (e.g. `https://fcm.googleapis.com/fcm/send/<uuid>`) and valid base64url keys (see `tests/api/push/push-api.spec.ts` for accepted key shapes); then assert the subscription exists (POST `/api/push/test` → `sent ≥ 1`, push outbox entry for that endpoint). Dispatcher push: `/api/cron/construction-reminders?asOf=<ISO>` with `CRON_SECRET` from `tests/setup/test-env.ts`.
- **T6 a11y:** new pages /planning (day/week/month, sites + people), /team/absences (both tabs, form, review dialog), /field (+ checklist sheet), /settings/site-reminders, /settings/checklists, /profile card; desktop + mobile; keyboard: assign via the "Assign" button (no drag).
- **T7 perf:** budgets in M05 §7 T7; `/field` LCP page budget in `budgets.json` `pages`; perf seed append-only in `tests/perf/seed-perf.ts`.
- The dev test server: `PW_DEV=1 npx tsx tests/setup/test-server.ts` (restart after a seed or env change; stop it before `npm run build` / the gate).
- Commits carry no Co-Authored-By / Claude / "Generated with" lines.

## 10. Next
Continue **M05 from step T1** (`docs/milestones/M05-planning-employees-checklists-pwa.md` §7), then T2–T8, the gate (perf + `TESTING-GUIDE-M05.md`) and the final handoff (`HANDOFF-M05.md` covering parts 1–4, plan files, tag `m05-done`).
