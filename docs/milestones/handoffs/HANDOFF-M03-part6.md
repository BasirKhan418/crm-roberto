# Handoff: M03 Business Center — part 6 (F4, F5 done)

- Date: 2026-12-01   Branch: milestone/m03-business-center   Tag: none (mid-milestone)
- Last step commits: 02856b7 M03/F4, ebb2262 M03/F5 (+ progress commits; this handoff commit follows)
- Earlier parts (read all five):
  - part 1 (`HANDOFF-M03-part1.md`): B1, decisions M03-D1…D11;
  - part 2 (`HANDOFF-M03-part2.md`): B2–B3, D12…D27;
  - part 3 (`HANDOFF-M03-part3.md`): B4–B5, D28…D39;
  - part 4 (`HANDOFF-M03-part4.md`): B6, B7, F1, D40…D49;
  - part 5 (`HANDOFF-M03-part5.md`): F2, F3, D50…D58.

## 1. Status
Partial (part 6).
- **Phase A baseline (this session) was green:** unit 948, int 439, tsc ok, api + security + 3 browsers 1134 passed / 12 skipped / 0 failed.
- **F4 and F5 are done and green.**
  - After F5: unit **962** (35 files); int not fully re-run (the two touched files ran: `calendar/feed.test.ts` 8 passed, `documents/versions.test.ts` 13 passed; the last full run was 439 in Phase A, +1 test added in F4 → expect **440**);
  - api + security + desktop-chrome + mobile-chrome + mobile-safari **1160 passed / 14 skipped / 0 failed** (the 2 new skips are intended: the calendar subscription E2E runs on desktop-chrome only);
  - tsc ok, lint ok.
- **Next step: F6** (time tab, finance tab, `/profitability`, cost-rate column, catalogue cost price), then T1…T7, gate, final handoff.
- This session stopped after F5 to protect context: F6 and the T-steps are large.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 … B7, F1 … F3 | ✅ | see parts 1–5 | |
| F4 | ✅ | 02856b7 | calendar page + project Calendar tab; D59 |
| F5 | ✅ | ebb2262 | documents, versions, sharing, public page, decisions; prefetch restored |
| F6 … T7 | ⬜ | | **next: F6** |

## 3. What now exists (exact paths)

### F4 Calendar
- **Page** `app/calendar/page.tsx` (in `Suspense`): `?view=month|week|day|agenda`, `?date=YYYY-MM-DD`, `?event=<id>` (opens the appointment once loaded; set with `replaceQueryParam`, D57).
- **Lib** `lib/calendar/view.ts` (pure, client-safe, Europe/Luxembourg days): `CALENDAR_VIEWS`, `GRID_START_HOUR` 7 / `GRID_END_HOUR` 20, `AGENDA_DAYS` 30, `MONTH_CHIPS` 3, `isDayString`, `addDays`, `weekdayIndex`, `startOfWeekDay`, `businessToday`, `zonedDay`, `zonedTime`, `zonedWallTimeToUtc` (DST-safe), `visibleDays`, `fetchRange` (±1 day padding, month = 44 days), `shiftAnchor`, `itemDays` (all-day: UTC dates start…end inclusive), `itemsByDay`, `gridPosition`, `gridHours`.
- **Components** (`components/calendar/`):
  - `CalendarWorkspace.tsx`: props `permissions` (`CalendarPermissions`), `projectId`, `syncQuery`, `initialView`, `initialDate`, `openEventId`, `testScope`. Agenda by default below 640 px; hidden sources in localStorage `crm.calendar.hiddenSources.v1`; prefetches the next period; user filter for calendar:manage / administrator / manager.
  - `CalendarViews.tsx`: `MonthView` (role grid, gridcells named "Monday 7 December, 3 items"), `TimeGridView` (week/day, 07:00–20:00, all-day row), `AgendaView`, `CalendarChip` (deadlines are links, appointments open the panel), `dayLabel`.
  - `AppointmentForm.tsx` (`REMINDER_PRESETS`), `SubscribeDialog.tsx` (URL shown once; status/revoke/replace; Google + Outlook steps), `source-style.ts` (`SOURCE_FILTERS` with one `project` chip for start/end, icons, colour classes).
- **API (additive, D59):** `GET /api/calendar?projectId=` (validator `calendarFeedQuerySchema.projectId`; `lib/calendar/feed.ts` `PROJECT_LINKED_SOURCES`; follow-ups skipped; 404 `projects.notFound` when the caller cannot see the project or lacks projects:view).
- **Hook:** `hooks/useCalendar.ts` exports `CalendarQuery` (adds `projectId`).
- **Project tab:** `calendar` flipped on (calendar:view) in `app/projects/[id]/page.tsx`.

### F5 Documents, sharing, decisions
- **Pages:** `app/documents/page.tsx`; `app/share/[token]/page.tsx` (server component: `robots noindex`, `referrer no-referrer`, locale from Accept-Language).
- **Components:**
  - `components/documents/DocumentsWorkspace.tsx` (props `projectId`, `permissions: DocumentPermissions`, `testScope`): filters (search, category, project, client), list/grid (localStorage `crm.documents.viewMode.v1`; cards on mobile), "Legacy" badge for client attachments, download per row.
  - `components/documents/DocumentUploadPanel.tsx`: drag and drop + picker (`accept` images/PDF/Office/zip/dwg/dxf), XHR PUT with a progress bar, then `POST /api/documents` or `/versions`; `fileMimeType(file)`.
  - `components/documents/DocumentVersionsPanel.tsx`: versions newest first, download per version, share current/any version, new version, delete.
  - `components/share/ShareDialog.tsx` (`ShareResource {resourceType: 'document_version'|'quote_pdf'|'invoice_pdf', resourceId, documentVersionId?, name}`): expiry 24 h / 7 d / 30 d / custom, max downloads, URL + copy, `navigator.share`, WhatsApp `https://wa.me/?text=…`, email form (chips, uses the raw token from the creation URL, D36), existing links with status + revoke.
  - `components/share/ShareLinkButton.tsx`: on `app/quotes/[id]` and `app/invoices/[id]` next to Download; only with businessCenter + documents:view + quotes/invoices:view.
  - `components/share/PublicShareView.tsx`: company name, file name, size, expiry, downloads left, Download (`/api/share/<token>/download`); friendly unavailable / 429 states.
  - `components/projects/ProjectDecisionsTab.tsx`: list, add, edit (editable), delete (deletable), related documents.
- **Lib:** `lib/documents/format.ts` (`formatFileSize`, `fileKind`); `lib/documents/constants.ts` now owns `MIME_BY_EXTENSION` + `guessDocumentMimeType` (moved from `db/repository/document.ts`, which keeps `guessMimeType` as a wrapper; **dwg/dxf added**); `lib/share/locale.ts` `preferredShareLocale`.
- **Hooks:** `hooks/useDocuments.ts` adds `useDocument(id)`, `DocumentDetail`, `useDecisions(projectId)` (`?limit=100`), `DecisionItem`; `DocumentListItem` gains the real list fields.
- **Project tabs:** `documents` (documents:view) and `decisions` (always, with projects:view) flipped on.
- **Sidebar:** `prefetch={false}` removed from the 4 Business Center links (D48); `tests/e2e/regression/m01-screens.spec.ts` re-run on desktop: 5 passed.

### i18n (`lib/i18n/m03-messages.ts`, EN + FR)
- Added `calendar.ui.*` (incl. `form`, `reminderOptions`, `subscribe`), `documents.ui.*`, `share.ui.*`, `share.public.*`, `projects.decisions.ui.*`.
- **Still to add:** `time.ui.*`, `profitability.ui.*` (F6), plus the settings-users and catalogue labels (those two pages keep inline `texts`/`t` objects: add EN+FR entries there).

## 4. Tests
- **Added:**
  - Unit: `tests/unit/calendar/view.test.ts` (10), `tests/unit/documents/format.test.ts` (3), `tests/unit/share/locale.test.ts` (1).
  - Integration: `tests/integration/calendar/feed.test.ts` +1 (projectId).
  - API: `tests/api/calendar.spec.ts` +1 (projectId contract).
  - E2E: `tests/e2e/m03/calendar.spec.ts` (5 × 3; subscription desktop-chrome only, uses the **manager**'s feed token and revokes it), `tests/e2e/m03/documents.spec.ts` (4 × 3).
- **Last runs (F5):** unit **962 passed**; api + security + 3 browsers **1160 passed / 14 skipped / 0 failed**; tsc ok; lint ok.
- **Spec-writing traps found this session:**
  - Share resource types are `document_version | quote_pdf | invoice_pdf` (not `quote`/`invoice`).
  - Revoke share links by the id from the POST response (parallel browsers share the same quote); never `.first()`.
  - WebKit rejects `permissions: ["clipboard-write"]` in `test.use`: grant inside the test after the skip (`context.grantPermissions`).
  - Use `page.request` (cookies of the page) rather than the `request` fixture for authenticated calls in E2E.
  - The lint rule `react-hooks/set-state-in-effect` rejects setState in effects: use lazy `useState` initializers (components that mount after the auth check are client-only) or derive state.

## 5. Decisions (M03-D59…D62; D1…D58 in parts 1–5)
- **M03-D59, project calendar filter.**
  - Decision: additive `projectId` query param on `GET /api/calendar`: events, quote expiries, invoice due dates, tasks, supplier payments (string `Expense.projectId`) and start/end of that project; follow-ups are skipped (no project link). 404 when the caller cannot see the project.
  - Why: server-side filtering keeps project visibility (D7) and uses the existing `{companyId, projectId}` indexes; client-side filtering by link would leak nothing but would miss linked quotes/invoices.
- **M03-D60, public share page branding.** Decision: the page shows the company name (from the token's company), no logo. Why: logos are private files; exposing one would need a new unauthenticated file URL. Additive later if the client asks.
- **M03-D61, document sharing per version.** Decision: "Share" in the versions panel shares the current version; each version also has its own share button; the dialog lists every link of the document. Why: the API shares one version (D35), so the recipient gets a stable file even after a new upload.
- **M03-D62, public page language.** Decision: EN or FR from Accept-Language (best q-value), French by default. Why: anonymous visitors have no user locale; the users are in Luxembourg.

## 6. Plan files updated
None yet (done in the final handoff). On top of parts 2–5 §6, add to 00-GROUND-RULES §5 / future milestones:
- `GET /api/calendar?projectId=` (D59);
- pages `/calendar`, `/documents`, `/share/[token]`;
- reusable UI: `CalendarWorkspace` (M04 planning can reuse it), `ShareDialog`/`ShareLinkButton` (M07 credit notes / completion PDFs can share with a new resource type), `DocumentsWorkspace`/`DocumentUploadPanel` (M06 photos can reuse the upload flow);
- `lib/documents/constants.ts` `guessDocumentMimeType` (client-safe).

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- `useClients` (document client filter, ClientPicker) loads at most 100 clients (part 5 §7).
- The decisions form lists the project's documents from `/api/documents?projectId&limit=100`.

## 8. Manual QA result
Not run (M00–M02 QA also still pending).

## 9. What the next session must know (F6 design notes, verified in code)
- **Rights (D41/D42):** time entries need projects:edit to create/edit (technicians only have projects:view → read-only list, no inputs); others' entries need projects:manage. The Finance tab and `/profitability` need projectFinancials:view. The cost-rate route needs settings:manage (+ businessCenter); `GET /api/settings/users` returns `hourlyCostRate` only with projectFinancials:view. Catalogue cost is visible with catalogue:manage OR projectFinancials:view.
- **Time API:** `GET /api/time-entries?projectId&userId=me|<id>&from&to&page&limit` → `{success, items, pagination, totals{hours, byUser[]}}`; items `{_id, projectId, userId, userName, date "YYYY-MM-DD", hours, note, billable, cost?, costRateSnapshot?, editable, task?}`. `POST /api/time-entries {projectId, taskId?, userId?, date, hours, note?, billable?}`; `PATCH|DELETE /api/time-entries/[id]`. Rules (`lib/time-entries/rules.ts`): quarter hours, ≤ 24 h/day, no date after tomorrow (Luxembourg), own entries editable 7 days.
  - Hook: `hooks/useTimeEntries.ts` `useTimeEntries(params, enabled)`.
  - Suggested grid: one cell per day = sum of my entries; save → PATCH the single editable entry (DELETE at 0), POST when none, read-only cell when a day has several entries. Use `lib/calendar/view.ts` `startOfWeekDay` / `businessToday` / `addDays` for the week.
- **Profitability API:** `GET /api/projects/[id]/profitability?from&to` → `{item: ProjectProfitabilityItem}` (`hooks/useProfitability.ts`; money in **euros**: use `MoneyOrHidden`); `GET /api/profitability?groupBy=project|client|month&from&to` (day strings, inclusive, `validators/profitability.schema.ts`) → `{success, groupBy, range, items, totals}`.
  - `ProfitabilityResult` = `{revenue, revenueEstimated, labourHours, hoursWithoutRate, labourCost, expenses, materials, purchases, totalCost, margin, marginPct|null, budgetUsedPct|null, missingRates}`.
  - Period selector: `components/dashboard/financial-period-selector.tsx` `FinancialPeriodSelector({value, onChange})` + `lib/financial-periods.ts` `resolveFinancialPeriod(selection)` → `{startDate, endDateExclusive}` (send `to` = endDateExclusive − 1 day as "YYYY-MM-DD").
  - Charts: `components/ui/chart.tsx` (shadcn + recharts) exists.
- **Settings → Users** (`app/settings/users/page.tsx`, 661 lines, inline `texts` EN/FR at the top, plain `<table>` around line 513): add an "Hourly cost" column only when settings:manage AND projectFinancials:view; add `hourlyCostRate?: number | null` to the local `CompanyUser` type; `PATCH /api/settings/users/[id]/cost-rate {hourlyCostRate}` → `{item:{_id,name,hourlyCostRate}}`. Test id `user-cost-rate-<id>`. Restore the technician's seeded rate (45) in specs.
- **Catalogue:** `components/catalogue/CatalogueItemModal.tsx` (inline `t` EN ~line 100 / FR ~line 140; `priceInput` in euros → `eurosToCents`; payload around line 397; the price field around line 532) → add an optional prop (e.g. `canViewCost`) and a "Cost price (excl. VAT)" input `catalogue-cost-price` sending `costPriceExcludingTax` in **cents** (null clears). `components/catalogue/CatalogueTable.tsx` (`CatalogueTableColumnKey`, headers ~line 271, cells ~line 311, mobile cards ~line 224) → margin % column when `marginPct` is present. `app/catalogue/page.tsx` computes `canManageCatalogue` (line ~286) and renders the modal/table.
- **Project page:** flip `time` (projects:view) and `finance` (projectFinancials:view) in the `available` map of `app/projects/[id]/page.tsx`; add a "Profitability" link in the `app/projects/page.tsx` header (projectFinancials:view); new page `app/profitability/page.tsx` (route access already covered by `canAccessCrmPath` and the proxy prefix).
- **F6 test ids:** `time-cell-<yyyy-mm-dd>`, `time-save`, `finance-kpi-margin`, `profitability-groupby`, `user-cost-rate-<id>`, `catalogue-cost-price`.
- **T-steps reminders:** T5 scenario (g) = time entry 7.5 h + Finance tab labour cost for admin; (e) needs the reminder cron route `GET|POST /api/cron/calendar-reminders` with `CRON_SECRET`. T6 axe list includes `/calendar` (month + agenda), `/documents`, `/share/[token]`, `/profitability` (pattern `tests/a11y/m02-settings.a11y.spec.ts`). T7: raise `ICS_RATE_LIMIT_PER_HOUR` in `tests/setup/test-server.ts` when `PERF_SEED=1`; budgets in `tests/perf/budgets.json`; seed in `tests/perf/seed-perf.ts`; M02 D54 cycle budgets still open.
- **Run order:** `npx tsc --noEmit` → targeted Playwright → full `--project=api --project=security --project=desktop-chrome --project=mobile-chrome --project=mobile-safari --reporter=dot` (~2 min). Delete `playwright-report/` before `npm run lint`.

## 10. Next
Continue M03 from **F6** (`docs/milestones/M03-business-center.md` §6 F6), then T1–T7, gate, TESTING-GUIDE-M03.md, final handoff.
