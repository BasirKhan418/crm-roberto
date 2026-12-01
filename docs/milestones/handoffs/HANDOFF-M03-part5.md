# Handoff: M03 Business Center — part 5 (F2, F3 done)

- Date: 2026-12-01   Branch: milestone/m03-business-center   Tag: none (mid-milestone)
- Last step commits: f7f50b7 M03/F2, 9b4f92c M03/F3 (+ progress commits 6331561, 636798e; this handoff commit follows)
- Earlier parts (read all four):
  - part 1 (`HANDOFF-M03-part1.md`): B1, decisions M03-D1…D11;
  - part 2 (`HANDOFF-M03-part2.md`): B2–B3, D12…D27;
  - part 3 (`HANDOFF-M03-part3.md`): B4–B5, D28…D39;
  - part 4 (`HANDOFF-M03-part4.md`): B6, B7, F1, D40…D49.

## 1. Status
Partial (part 5).
- **Phase A baseline (this session):** unit 948, int 439, tsc ok; api + security + 3 browsers **1100 passed / 12 skipped / 1 failed**.
  - The failure was the M00 test `tests/e2e/regression/login.spec.ts` "super admin logs in to the admin portal" on mobile-chrome: a strict-mode violation, because two `#admin-email` inputs (one FR, one EN) existed for a moment.
  - Root cause found and fixed in F2 (M03-D50, below). The test file was not touched.
- **F2 and F3 are done and green.**
  - After F3: unit **948**; int **439** (unchanged: F2/F3 are UI + one small route); api + security + desktop-chrome + mobile-chrome + mobile-safari **1134 passed / 12 skipped / 0 failed**; tsc ok; lint ok.
- **Next step: F4** (`/calendar`), then F5, F6, T1…T7, gate, final handoff.
- This session stopped after F3 to protect context: F4–F6 are the remaining large UI steps.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 … B7 | ✅ | see parts 1–4 | backend complete |
| F1 | ✅ | 24d1340 | part 4 |
| F2 | ✅ | f7f50b7 | projects list/board/detail; baseline root-cause fix |
| F3 | ✅ | 9b4f92c | tasks page, detail, supervision, project Tasks tab |
| F4 … T7 | ⬜ | | **next: F4** |

## 3. What now exists (exact paths)

### F2 Projects UI
- **Pages:**
  - `app/projects/page.tsx`:
    - filters (status chips, client, manager, member, dates, search, custom fields);
    - a Table on desktop and cards on mobile, plus a Board view (localStorage `crm.projects.viewMode.v1`);
    - filters in a bottom Drawer on mobile;
    - "New project" opens `ProjectForm`, then navigates to the detail page.
  - `app/projects/[id]/page.tsx`:
    - header (back link, name, status, Edit, Delete when draft/cancelled + projects:delete);
    - sticky horizontally scrollable tabs (`?tab=`), from the ordered list `PROJECT_TABS` (overview, tasks, calendar, documents, decisions, time, finance, links).
    - **Tabs are switched on in the `available` map**: overview, tasks (tasks:view) and links are on. **F4/F5/F6 flip `calendar`, `documents`, `decisions`, `time`, `finance` and add their `<TabsContent>`.**
    - `?task=<id>` opens `TaskDetailPanel` on this page too.
- **Components** (`components/projects/`):
  - `ProjectForm.tsx` (Sheet/Drawer; budget amount only with projectFinancials; team = checkboxes of `useCompanyUsers`; without users:view the manager/team pickers are hidden with a note) and its helper `toDayInput`.
  - `ProjectBoard.tsx` (on `StatusBoard`), `ProjectStatusBadge.tsx` (`PROJECT_STATUS_STYLES`, `projectStatusLabel`).
  - `ProjectOverviewTab.tsx` (status select `project-status-select` with `allowedProjectStatuses`, `WorkflowStepControl entity="project"`, team, site address + Google Maps link, summary counts `project-count-<key>`).
  - `ProjectLinksTab.tsx`:
    - sections quotes/invoices/expenses/client files with unlink;
    - "Link existing" dialog (quote/invoice candidates from `/api/quotes|invoices?clientId=`, expenses from `/api/expenses`, records with a `projectId` are hidden);
    - helper `linkLabel`.
- **Shared** (`components/business/`):
  - `ResponsivePanel.tsx`: Sheet ≥ 768 px, Drawer below. **Use it for every F4–F6 form.**
  - `StatusBoard.tsx`: generic dnd-kit status board.
    - Test ids `<testId>-board-col-<status>`, `<testId>-card-<key>`, `<testId>-move-<key>[-<status>]`.
    - Localized announcements via `sortableAccessibility`.
- **Hooks / lib:**
  - `hooks/useCompanyUsers.ts`: `/api/settings/users` (users:view; `null` without it).
  - `hooks/business-query.ts` adds:
    - `apiMessageText(locale, message)`: `__i18n__:` keys, bare Zod keys, or raw text;
    - `apiFieldErrors`;
    - `replaceQueryParam(name, value)` (D57).
  - `lib/business-center/format.ts`: `formatDay` (UTC day values), `formatDateTime` (Europe/Luxembourg), `mapsUrl`.
- **Changed existing code (additive):**
  - `components/quotes/ClientPicker.tsx`: props `inline` (dropdown rendered in place, no portal, no new-client modal) and `inputId` (D52).
  - `components/workflows/WorkflowStepControl.tsx`: `entity` accepts every `WorkflowEntity` (project/task).
  - `proxy.ts`: `protectedRoutePrefixes` += `/projects`, `/tasks`, `/calendar`, `/documents`, `/profitability` (D54). `/share` stays public.
  - `components/providers/locale-provider.tsx`: the initial locale sync runs in `React.startTransition` (D50).

### F3 Tasks UI
- **Page** `app/tasks/page.tsx` (wrapped in `Suspense`):
  - segmented `task-tab-my|all|supervision` (All/Supervision need tasks:manage);
  - `?task=<id>` opens `TaskDetailPanel`;
  - a click on a person in Supervision → All filtered by `assigneeId` (chip `task-person-filter`).
- **Components** (`components/tasks/`):
  - `TaskWorkspace.tsx`: props `assigneeId`, `projectId`, `testScope`.
    - Quick add `task-quick-add` (assigned to me; in the project on the project tab).
    - Filters: status (list only), priority, project, due range.
    - List/board toggle; the list is limited to 100 with a "more tasks" note.
  - `TaskList.tsx` (groups `task-group-<group>`, rows `task-row-<id>`, `task-complete-<id>` optimistic, `task-open-<id>`), `TaskBoard.tsx`, `TaskStatusBadge.tsx`.
  - `TaskDetailPanel.tsx`:
    - fields + Save (`task-save`), `task-status-select`, `task-form-assignee`;
    - Delegate (`task-delegate`, `task-delegate-user`, `task-delegate-submit`);
    - checklist, comments (`task-comment-input`, `task-comment-submit`, `task-comments`), activity (`task-activity`);
    - workflow step, custom fields, delete.
    - It closes itself when, after a delegation, `GET /api/tasks/[id]` answers 404.
  - `SupervisionView.tsx` (`supervision-user-<id>`, `supervision-<metric>-<id>`, `supervision-overdue-list`, `supervision-period-week|month`).
- **Route:** `GET /api/tasks/assignees` (company, tasks:view, businessCenter) → `{success, items:[{_id, name}]}` (D55). `db/repository/task.ts` `listTaskAssignees(companyId)`.
  - Classified, in the feature-off list, API contract in `tests/api/tasks.spec.ts`.
  - **Use it for the F4 attendee picker** (calendar users often lack users:view).
- **Hooks / lib:**
  - `hooks/useTasks.ts` adds `useTaskAssignees`, `useRefreshTasks` (revalidates every `/api/tasks*` key).
  - `lib/tasks/groups.ts`: `TASK_GROUPS`, `taskGroup`, `startOfWeek`, `endOfWeek`, `supervisionPeriod`.

### i18n (`lib/i18n/m03-messages.ts`, EN + FR)
- Added `projects.ui.*` (F2) and `tasks.ui.*` incl. `groups`, `detail`, `supervision` (F3).
- **Still to add:** `calendar.ui.*` (F4), `documents.ui.*` / `share.ui.*` / decisions UI (F5), `time.ui.*` / `profitability.ui.*` (F6).

## 4. Tests
- **Added:**
  - `tests/e2e/m03/projects.spec.ts` (5 × 3 browsers);
  - `tests/e2e/m03/tasks.spec.ts` (5 × 3 browsers);
  - `tests/api/tasks.spec.ts` +2 (assignees).
- **Last runs (F3):** unit **948 passed**; api + security + 3 browsers **1134 passed / 12 skipped / 0 failed**; tsc ok; lint ok. Int not re-run after F2/F3 (no repository behaviour changed except the new read-only `listTaskAssignees`, covered by the API spec): last int run **439 passed** in Phase A.
- **Spec-writing traps found this session:**
  - `tests/api/tasks.spec.ts` asserts the seeded in-progress project has exactly its 3 seeded tasks. **Never add tasks to `alpha.projects.inProgress` in parallel specs** (use the draft project).
  - The CRM shell nests two `<main>` elements, so use `page.locator("main").first()`. On mobile the header also has an `h1` with the page title, so assert the page subtitle instead of `getByRole("heading", {level: 1})`.
  - The client detail API is `{data: {client: {fullName}}}`.
  - `--repeat-each` on `login.spec.ts` locks the secretary out ("wrong password" repeated); don't use it on that file.

## 5. Decisions (M03-D50…D58; D1…D49 in parts 1–4)
- **M03-D50, locale sync is a transition.**
  - Decision: `LocaleProvider`'s initial locale sync (localStorage, then `/api/me`) runs inside `React.startTransition`.
  - Why:
    - `app/loading.tsx` wraps every page in a streamed Suspense boundary.
    - An urgent update reached that boundary before it hydrated, so React client-rendered it while the hidden server copy was still in the DOM.
    - The trace showed two `#admin-email` inputs, FR (server, `autofocus`) and EN (client).
  - This was the Phase A failure.
- **M03-D51, project table.** Decision: the project list uses `components/ui/table` like the other list pages. Why: `components/data-table.tsx` is the fixed-schema dashboard demo table.
- **M03-D52, ClientPicker.** Decision: additive `inline` and `inputId` props. Why: a Radix Sheet/Drawer blocks pointer events outside its content and closes on outside clicks, so the portaled dropdown was unusable there.
- **M03-D53, project board.**
  - Decision:
    - The board shows up to 100 projects. Moves are dnd-kit drag (pointer, touch with a 200 ms delay, keyboard) or the "Move to" menu, which offers only `allowedProjectStatuses(role)`.
    - A refused drop shows the translated error, and the card stays where it was.
    - After creating a project, the user lands on its detail page.
  - Why: keyboard/touch users need a non-drag path, and an invalid move must not look applied.
- **M03-D54, proxy prefixes.** Decision: `proxy.ts` protects the 5 Business Center prefixes from F2 on. Why: `canAccessCrmPath` already covered them; the proxy only checks listed prefixes.
- **M03-D55, task assignees route.**
  - Decision: new `GET /api/tasks/assignees` (company, tasks:view, businessCenter) → names of active, non-revoked, non-accountant members.
  - Why: technicians and standard users delegate tasks but have no users:view for `/api/settings/users`.
- **M03-D56, task groups.**
  - Decision:
    - Groups use Europe/Luxembourg days: Overdue, Today, This week (until Sunday), Later, No date, Closed (done/cancelled).
    - The list shows open statuses by default; the board shows every status.
    - Quick add assigns to me (and to the project on its tab).
    - Supervision periods are this week (Mon–Sun) and this month.
  - Why: this is the spec's grouping, and done tasks must not look overdue.
- **M03-D57, query-string state.**
  - Decision: `?task=` and `?tab=` are set with `history.replaceState(null, …)` (`replaceQueryParam`).
  - Why:
    - `router.replace` with a query-only change on the static `/tasks` page did not navigate.
    - Next only syncs `useSearchParams` for history calls that do not carry its internal state.
- **M03-D58, generic board.**
  - Decision: `components/business/StatusBoard` backs the project and task boards. Task status moves are free (the server refuses the same status).
  - Why: one accessible drag implementation.

## 6. Plan files updated
None yet (done in the final handoff). On top of part 2 §6, part 3 §6 and part 4 §6, the final handoff must add to 00-GROUND-RULES §5:
- the route `/api/tasks/assignees`;
- the reusable UI: `ResponsivePanel`, `StatusBoard`, `ClientPicker inline`, `replaceQueryParam`;
- **M04+ list/detail pages should reuse these.**

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- The admin-login duplicate-form race is fixed (D50). Watch it in the next full runs.
- `useClients` (used by the project filters and ClientPicker) loads at most 100 clients. That's fine for now; a searchable server-side picker is a later improvement.
- Without users:view, the project form cannot change the manager/team. The task assignees route (D55) could serve the project form too; decide in F6/T-steps only if needed.

## 8. Manual QA result
Not run (M00–M02 QA also still pending).

## 9. What the next session must know (F4 design notes, verified in code)
- **Calendar data:**
  - `hooks/useCalendar.ts`: `useCalendar({from, to, sources?, userId?})`, `prefetchCalendar`, `calendarKey`, type `CalendarFeedItem`.
  - `GET /api/calendar` → `{success, items, sources, range}`, range ≤ 92 days (D26). Items: `{id, source, title, start, end, allDay, link, color, readOnly, recordId, event?}`.
  - All-day deadlines sit at 00:00 UTC of their Luxembourg date (D21); an all-day event's `end` is its last day.
- **There is no `projectId` filter on GET /api/calendar** (`validators/calendar.schema.ts` accepts from/to/sources/userId). For the project Calendar tab, either:
  - (recommended) add an additive `projectId` query param (events with that projectId, tasks of the project, project start/end of that project; other sources skipped), with integration and API tests; or
  - filter client-side by `recordId`/`link`.
  Record the choice as D59.
- **Writes:**
  - Appointments: `POST /api/calendar`, `PATCH|DELETE /api/calendar/[id]` (D23 rights).
  - Feed token: `GET|POST|DELETE /api/calendar/feed-token` (status `{active, createdAt}`; POST returns the URL once).
  - The attendee picker should use `useTaskAssignees` (D55) when the user lacks users:view.
- **UI rules (M03 §6 F4):**
  - No new calendar library; dayjs + CSS grid.
  - Agenda is the default below 640 px; buttons ≥ 44 px.
  - Calendar grid cells need accessible names ("Monday 7 December, 3 items").
  - Test ids are listed in §6 F4.
- **F5 must:**
  - remove `prefetch={false}` from the 4 sidebar links (D48) and re-run `tests/e2e/regression/m01-screens.spec.ts` on desktop;
  - flip the documents/decisions tabs in `app/projects/[id]/page.tsx`.
- **Still open from M02:** D54 cycle perf budgets and D57 a11y specs (T6/T7). T7 must raise `ICS_RATE_LIMIT_PER_HOUR` in `tests/setup/test-server.ts` when `PERF_SEED=1`.
- **Run order:** `npx tsc --noEmit` → targeted Playwright → full `--project=api --project=security --project=desktop-chrome --project=mobile-chrome --project=mobile-safari --reporter=dot` (~2.5 min). Delete `playwright-report/` before `npm run lint`.

## 10. Next
Continue M03 from **F4** (`docs/milestones/M03-business-center.md` §6 F4), then F5, F6, T1–T7, gate, final handoff.
