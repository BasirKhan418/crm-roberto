# Handoff: M02 Custom Fields, Numbering, Workflows & Company Defaults (part 4)

- Date: 2026-12-01   Branch: milestone/m02-fields-numbering-workflows   Tag: none (mid-milestone)
- Last step commit: 194052c M02/F5: progress (the part-4 handoff commit follows it)
- Read part 3, part 2 and part 1 first (`handoffs/HANDOFF-M02-part3.md`, `-part2.md`, `-part1.md`). This file only adds F3, F4 and F5.

## 1. Status
Partial (part 4). B1–B8 and F1–F5 are done and committed, with every suite green. **F6 is next.**
The session stopped on purpose after F5 (context rule): F6 (workflow builder, record step control, Step column) is the largest frontend step and should start in a fresh context.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1–B8, F1–F2 | ✅ | see parts 1–3 | |
| F3 | ✅ | 5d6a159 | custom fields in forms, lists, filters, exports, detail pages |
| F4 | ✅ | 7a3926a | /settings/numbering |
| F5 | ✅ | e6de0ab | /settings/company-defaults, form + send-modal prefill |
| F6, T1–T7, Gate, Handoff | ⬜ | – | start at **F6** |

## 3. What now exists (F3–F5, exact paths)

### Shared UI (F3)
- `components/ui/popover.tsx`: shadcn-style wrapper over the already-installed `radix-ui` Popover (no new npm package).
- `components/custom-fields/CustomFieldsSection.tsx`:
  - `CustomFieldsSection({ entity, value, onChange, errors?, disabled?, className?, showTitle? })`: active `showInForm` definitions in order, 2 columns ≥ 640 px. Renders nothing while loading, on error (e.g. feature off → 403) or with no field. testid `cf-section-<entity>`.
  - `extractCustomFieldErrors(payload)` maps a 400 `buildValidationError` payload to `{ <key>: messageKey }` (paths `customFields.<key>`).
  - `CustomFieldValidationError` (exported, currently unused).
- `components/custom-fields/CustomFieldsFilterBar.tsx`: `CustomFieldsFilterBar({ entity, api })`. One chip + popover per filterable definition:
  - list → checkboxes, comma-joined (`cf-filter-<key>-option-<value>`);
  - boolean → Any/Yes/No (`cf-filter-<key>-any|true|false`);
  - text → contains (`cf-filter-<key>-text`);
  - number / amount_unit / date → min/max (`cf-filter-<key>-min|max`). Only valid values are committed.
  - Chips `cf-filter-<key>`, clear button `cf-filter-clear`.
- `hooks/useCustomFieldFilters.ts`: `useCustomFieldFilters()` → `{ filters, applied, appliedKey, setParam, clear, appendTo, activeCount }`. `applied` follows `filters` after 300 ms; the URL is kept in sync with `window.history.replaceState` (D36).
- `components/custom-fields/customFieldColumns.tsx`:
  - `customFieldColumns(defs, locale)` → tanstack-shaped columns `{ id: "cf.<key>", header, definition, accessorFn, cell }` for `showInList` definitions;
  - `useCustomFieldColumns(entity)`;
  - `CustomFieldHeads` (`cf-col-<key>`), `CustomFieldCells` (`cf-cell-<key>`), `CustomFieldCardValues` (up to 2 values on mobile/card views, `cf-card-<key>`).
- `components/custom-fields/CustomFieldValuesList.tsx`: read-only values on detail pages, **including archived definitions** (`cf-values-<entity>`, `cf-value-<key>`).
- `components/custom-fields/ListExportMenu.tsx`: `ListExportMenu({ path, buildParams, fileBase })`. Dropdown `list-export` → `list-export-csv` / `list-export-xlsx`. It fetches the B3 export route with the current filters + `format` + `locale`, downloads the blob (file name from Content-Disposition) and toasts errors (e.g. 413 too many rows).

### Integrations (F3)
| Entity | Form | List | Detail |
|---|---|---|---|
| Client | `components/modals/AddClientModal.tsx` (create + edit; `initialData.customFields`) | `app/clients/page.tsx` (filter bar, columns in list view, card values, export with `clients:export`) | `app/clients/[id]/page.tsx` profile card + edit passes `customFields` |
| Supplier | create Sheet in `app/suppliers/page.tsx`; edit Sheet in `app/suppliers/[id]/page.tsx` | `app/suppliers/page.tsx` | `app/suppliers/[id]/page.tsx` profile card |
| Catalogue | `components/catalogue/CatalogueItemModal.tsx` (`item.customFields`, set in `app/catalogue/page.tsx` edit loader) | `components/catalogue/CatalogueTable.tsx` (columns + mobile cards), filter bar + export in `app/catalogue/page.tsx` | – (no detail page) |
| Quote | `components/quotes/QuoteForm.tsx` (step-4 section; dirty tracking includes customFields; edit loader `app/quotes/[id]/edit/page.tsx`) | `components/quotes/QuoteTable.tsx`, `app/quotes/page.tsx` | `app/quotes/[id]/page.tsx` |
| Invoice | `components/invoices/InvoiceForm.tsx` (both create branches) | `components/invoices/InvoiceTable.tsx`, `app/invoices/page.tsx` | `app/invoices/[id]/page.tsx` |

- `hooks/useQuotes.ts`: new optional 6th argument `extraQuery` (appended query string). `hooks/useInvoices.ts`: new option `extraQuery`. `InvoiceListItem` / `QuoteListItem` gained optional `customFields`, `workflowStep`.
- Quote and invoice detail interfaces gained optional `customFields`, `workflowStep`, `workflowHistory` (ready for F6).

### Numbering page (F4)
- `app/settings/numbering/page.tsx`: two cards (`numbering-card-quote|invoice`):
  - pattern input `numbering-<doc>-pattern`, token buttons (aria-label "Insert {SEQ:3}", inserted at the cursor);
  - reset radios `numbering-<doc>-reset-yearly|never`;
  - client-side preview `numbering-preview-<doc>` (same `lib/numbering/pattern.ts` as the server);
  - inline error `numbering-<doc>-error`;
  - invoice warning `numbering-invoice-warning`, 409 lock callout `numbering-<doc>-locked`;
  - save `numbering-save` (only changed docs are PUT), "Undo changes", history `numbering-history` (table on desktop, cards on mobile).
- `hooks/useNumberingSettings.ts`: `useNumberingSettings()`, `saveNumberingSettings(body)`.
- `db/repository/company-settings.ts` `getNumberingOverview`: **additive** `nextSequence` per doc type (D40).

### Company defaults (F5)
- `app/settings/company-defaults/page.tsx`: tabs `defaults-tab-payments|texts|emails`.
  - Payments: `defaults-payment-days`, `defaults-validity-days`, `defaults-terms-en|fr`, `defaults-vat` (options `defaults-vat-option-<rate>`), allowed-rate chips `defaults-allowed-vat` + add.
  - Texts: `texts-quote-intro|quote-footer|invoice-footer|legal|terms-<en|fr>` with counters; `texts-preview-pdf` opens the latest quote PDF (disabled while unsaved).
  - Emails: `email-<quote|invoice>-<subject|body>-<en|fr>`, inline unknown-variable error `<id>-error`, palette `email-insert-var-<name>` (inserts at the caret of the last focused template field), link note.
  - Client-side validation with `updateCompanySettingsSchema`; server errors mapped by path. Save `defaults-save`; read-only notice `defaults-read-only` without settings:manage.
- `hooks/useCompanyDefaults.ts`: `useCompanyDefaults(enabled)`, `addDaysIso(iso, days)`, `COMPANY_DEFAULTS_KEY`.
- `hooks/useSendTemplatePreview.ts`: `useSendTemplatePreview('quotes'|'invoices', id, locale, enabled)`.
- **New route methods** (paths already classified `company`; the isolation matrix picks them up):
  | Method + path | Auth | Response |
  |---|---|---|
  | GET /api/quotes/[id]/send?locale= | quotes:manage (same as POST) | `{ success, subject: string\|null, body: string\|null }`, 404 unknown/foreign id |
  | GET /api/invoices/[id]/send?locale= | invoices:manage (same as POST) | same shape |
- Send modals `components/quotes/SendQuoteModal.tsx`, `components/invoices/SendInvoiceModal.tsx`: subject/message prefilled from the template until the user edits (D43).
- Form prefill (D44): `QuoteForm` create mode (terms text in UI locale, validity days, VAT of new blank lines); `InvoiceForm` (due date = date + paymentTermsDays until the due date is edited; VAT of new blank lines). `components/quotes/LineItemsBuilder.tsx` gained an optional `defaultVatRate` prop.

### i18n (`lib/i18n/m02-messages.ts`, EN + FR)
`customFields.ui.{sectionTitle, filters, clearFilters, any, min, max, from, to, contains, apply, noValues}`, `customFields.list.*`, `numbering.ui.*`, `companySettings.ui.*` (incl. `companySettings.ui.texts.*`).

### Env vars / npm packages
None.

## 4. Tests
**Added**
- E2E `tests/e2e/m02/custom-fields-records.spec.ts` (3 tests × 3 browsers): client form with seeded fields → list column → `cf.segment` filter in the URL → XLSX download → detail values; API field-level error; secretary sees the fields. **This is T5(a).**
- E2E `tests/e2e/m02/numbering-settings.spec.ts`: T5(c) on Beta, desktop-chrome only, format restored; live preview / errors on all browsers; manager redirected.
- E2E `tests/e2e/m02/company-defaults.spec.ts`: T5(e) on Beta, desktop-chrome only, everything restored; page validation on all browsers; manager redirected and keeps built-in defaults.

**Last results (2026-12-01, after F5)**
- unit **458 passed** (18 files) · int **308 passed** (21 files)
- api + security + e2e on 3 browsers in one run: **734 passed, 8 skipped** (3× KI-003, 1 mobile-only, 4 desktop-only save flows). api + security alone: 628 passed.
- tsc ok · lint ok

## 5. Deviations from the plan (Decision / Why). Parts 1–3 have D1–D33.
- **D34, list columns.** Decision: `customFieldColumns` returns tanstack-shaped column objects, but they are rendered by `CustomFieldHeads` / `CustomFieldCells` inside the existing plain shadcn tables. Why: none of the 5 lists uses `components/data-table.tsx` or tanstack; rewriting them would change existing behaviour.
- **D35, popover.** Decision: add `components/ui/popover.tsx` over the installed `radix-ui` package for the filter chips. Why: the plan asks for chips/popovers and no popover component existed; this adds no npm package.
- **D36, URL sync.** Decision: filters are read from `window.location` on mount and written with `history.replaceState`, not `useSearchParams`. Why: `useSearchParams` would need a Suspense boundary on 5 existing pages for `next build`.
- **D37, archived values.** Decision: detail pages (client, supplier, quote, invoice) show values with archived definitions included; forms show only active `showInForm` definitions. Catalogue has no detail page. Why: manual QA "archived field: the existing client still shows its value".
- **D38, export filters.** Decision: exports send the list's current search, status/type filter and `cf.*`; catalogue min/max price and sort are not applied by the export route. Why: the B3 export routes support only the filters listed in D9.
- **D39, T5(a) data.** Decision: T5(a) uses Alpha's seeded client fields; creating definitions through the UI is covered by the F2 spec. Why: extra client definitions would change export headers that API specs assert.
- **D40, numbering preview.** Decision: `GET /api/settings/numbering` gains an additive `nextSequence` per doc type. Why: the client-side preview needs the real next sequence to show the exact next number.
- **D41, settings E2E.** Decision: E2E flows that save company settings (T5c numbering, T5e defaults) run on **Beta**, on **desktop-chrome only**, and restore the original values in `finally`; mobile projects check the same pages without saving. Why: Alpha's API and regression specs expect default formats and 17 % VAT, and the 3 browser projects run in parallel against one company.
- **D42, send preview route.** Decision: `GET /api/{quotes,invoices}/[id]/send` returns `{ success, subject, body }` (null without a template), uses the POST's authorization, and answers 404 for malformed ids. Why: part 2 §9 (F5) asked for it; same permission as sending.
- **D43, send-modal prefill.** Decision: the template replaces the built-in default texts only until the user edits a field; `{{link}}` stays literal and is substituted at send (D18). Why: never overwrite what the user typed.
- **D44, form prefill.** Decision: forms fetch company defaults only when the user has settings:view (otherwise no request, built-in defaults). New quotes get terms text (UI locale), validity days and the VAT of new blank lines; catalogue lines keep the product VAT and free-text lines 0 %. New invoices get due date = date + paymentTermsDays until the user edits the due date. Why: D16 (non-admins have no settings:view) and "NEW documents only".
- **D45, texts layout.** Decision: EN/FR textareas sit side by side ≥ 640 px and stack on mobile (no language tabs); the PDF preview opens the latest quote PDF and is disabled while there are unsaved changes. Why: every field stays visible and labelled for E2E and a11y; the plan says "save first then open".

## 6. Plan files updated
None yet (end of milestone). Still pending from part 3 §6: M03 must call `registerWorkflowTaskCreator` and add Project/Task to `recordModelFor`.

## 7. Known issues & tech debt
KI-002 and KI-003 unchanged. No new known issue.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **F6 hooks already in place:**
  - Quote/invoice detail interfaces and `QuoteListItem` / `InvoiceListItem` already declare `workflowStep` / `workflowHistory`. The client detail `ClientRecord` and supplier `SupplierRecord` have `workflowStep`; add `workflowHistory` there.
  - Use `allowedNextSteps` (`lib/workflows/engine.ts`) for the step menu, with `hasEditPermission` from `modulePermissions[<module>].canEdit`. Readers of `GET /api/workflows?entity=<e>&activeOnly=true` need only entity view.
  - Seeded Alpha/Beta workflows: quote To approve → Approved → Sent (approval admin/manager + comment); supplier To check → Validated. **Never deactivate them in specs.**
  - Lists: add a Step column + filter. The list APIs do not accept a `workflowStep` filter yet. Either add an additive `workflowStep` query param to the 5 list routes (with tests) or filter client-side; record the decision as D46+.
  - Place the step control next to `components/quotes/StatusChanger.tsx` (label "Internal step" / "Étape interne"); don't alter StatusChanger.
- **Helpers to reuse:** filter UI → `CustomFieldsFilterBar` pattern; settings pages → `app/settings/numbering/page.tsx` (render-time "reinit drafts when server data changes" pattern, which satisfies the `react-hooks/set-state-in-effect` lint rule).
- **T3 still to add:** API contract tests for `GET /api/{quotes,invoices}/[id]/send` (401 / 403 technician / 404 unknown + Beta id / 200 shape; set an Alpha template and restore it in `finally`) and for `nextSequence` in the numbering GET.
- **T5:** (a), (c), (e) exist (see §4). (b) PDF with a showOnPdf quote field and (d) the workflow journey remain. For (d) use Alpha's seeded quote workflow, add an automation through the API in the test (and remove it afterwards), and check the bell as the notified user.
- **T6:** budgets and `seed-perf.ts` custom values not added yet. **T7:** the `a11y` project exists in `playwright.config.ts` (`testDir: "tests/a11y"`, Desktop Chrome) but the folder does not exist yet; `@axe-core/playwright` is installed (M00).
- **Running Playwright:** run `npx tsc --noEmit` first; don't edit sources during `next build` (≈1 min; editing is safe once test lines start printing). Full run (api + security + 3 browsers) ≈ 2 min.
- **End of milestone:** write `TESTING-GUIDE-M02.md` and the final `HANDOFF-M02.md` (covering parts 1–5), and update the M03 plan file.

## 10. Next
Continue M02 from **F6** (`docs/milestones/M02-custom-fields-numbering-workflows.md` §6 F6), then T1–T7, Gate, Handoff.
