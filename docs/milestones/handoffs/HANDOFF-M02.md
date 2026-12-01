# Handoff: M02 Custom Fields, Numbering, Workflows & Company Defaults

- Date: 2026-12-01   Branch: milestone/m02-fields-numbering-workflows (from tag m01-done)   Tag: m02-done
- Last step commit: 0a00a60 M02/T7: progress (the handoff commit follows it)
- This file covers the whole milestone. Parts 1–5 (`HANDOFF-M02-part1.md` … `-part5.md`) hold the step-by-step detail (testids, i18n keys, per-step test counts). Read them when you touch a specific area.

## 1. Status
Done, with manual QA pending (guide: `handoffs/TESTING-GUIDE-M02.md`).
- All steps B1–B8, F1–F6 and T1–T7 are committed. The full §8 gate is green: lint, tsc, build, unit, int, api, security, e2e on 3 browsers, a11y and perf (strict).
- **Custom fields** (6 types) work on clients, suppliers, products, quotes and invoices. They appear in forms, list columns and filters, detail pages, PDFs (quotes/invoices) and CSV/XLSX exports. Project/task definitions can already be created; their records arrive in M03.
- **Numbering:** formats are per company. Invoices stay continuous, issued documents are never renumbered, and the reset rule locks once documents are issued.
- **Workflows:** a builder, an internal step on records (separate from the statuses), role/comment rules, notify automations, a step column + filter, and a history.
- **Company defaults:** payment terms, VAT, document texts on PDFs, and email templates used when sending.
- No new known issue. KI-002 (dashboard/financial) was re-measured within budget in the gate. KI-003 is unchanged.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | 247c2ab | modules `customFields`/`workflows`, feature flags, notification types |
| B2 | ✅ | 7c33e7d | definitions model, validators, value helpers, repo, 5 routes, seed |
| B3 | ✅ | af7ec3f | values on 5 entities, `cf.*` filters, 5 list exports |
| B4 | ✅ | 41ffd70 | PDF rows + legal/footer props at every PDF call site |
| B5 | ✅ | 7a5dfe1 | numbering formats on the M01 Counter |
| B6 | ✅ | 1fb0879 | company defaults, document texts, email templates |
| B7 | ✅ | 942015d | workflow engine, repo, routes, initial step on create |
| B8 | ✅ | 740da30 | automations (notify users/roles, create_task hook) |
| F1 | ✅ | 392d3d2 | settings navigation |
| F2 | ✅ | f274368 | /settings/custom-fields |
| F3 | ✅ | 49bd4da | fields in forms, lists, filters, exports, detail pages |
| F4 | ✅ | 672f3e1 | /settings/numbering |
| F5 | ✅ | 91ae07f | /settings/company-defaults + form/send-modal prefill |
| F6 | ✅ | da8353a | workflow builder, step control, Step column/filter, history route |
| T1 | ✅ | 0901c60 | unit; 100 % branch on numbering + values + engine + list-filter |
| T2 | ✅ | 4e0619f | integration (step filter, history, index usage) |
| T3 | ✅ | cea0e62 | API contracts |
| T4 | ✅ | 9238aa7 | security (46 new checks) |
| T5 | ✅ | 6d90122 | E2E journeys (a)–(e) |
| T6 | ✅ | e12061c | perf budgets + perf seed + cycle runner |
| T7 | ✅ | ee60df0 | a11y (axe + keyboard) with code fixes |
| Gate | ✅ | – | see §4 |

## 3. What now exists (exact paths)

### Models (add-only)
- `db/models/CustomFieldDefinition.ts`: exactly M02 §4.1.
  - Indexes: `custom_field_company_entity_key` (unique) and `custom_field_company_entity_active_order`.
- `db/models/CompanySettings.ts`: one per company (`companyId` unique). Holds `numbering` (quote/invoice pattern + resetPolicy + history), `defaults`, `documentTexts`, `emailTemplates`, `updatedBy`.
- `db/models/WorkflowDefinition.ts`: M02 §4.4.
  - Indexes: `workflow_company_entity_active`, plus the partial unique `workflow_one_active_per_entity` (isActive: true).
- On `Client`, `Supplier`, `Catalogue` (`Catelogue.ts`), `Quote` and `Invoice`:
  - `customFields` (Mixed, `{}`), `workflowStep` (null), `workflowHistory[]` `{from,to,by,at,comment}`;
  - index `{companyId, workflowStep, updatedAt}`.
- `Quote.quoteNumberPattern` and `Invoice.invoiceNumberPattern`: hooks keep pattern-allocated numbers as-is (D12).
- Enums (append-only):
  - `Notification` types: `workflow_step_changed`, `workflow_automation`.
  - `AuditLog`:
    - entityType: `client, quote, catalogue, customField, workflow, companySettings`;
    - actions: `restored, reordered, activated, deactivated, workflow.transition, workflow.automation`.
  - `Activity` action: `workflow_automation`.
- `Company.featureFlags`: `customFields`, `workflows` (default true; a missing key resolves to true).

### Lib
- Custom fields (`lib/custom-fields/`):
  - `constants.ts`: entities, types, `CUSTOM_FIELD_ENTITY_MODULE`, limit 50.
  - `values.ts`: `buildValueSchema`, `formatCustomValue`, `buildCustomFieldFilter`, `escapeRegex`, …
  - `server.ts`: `validateRecordCustomFields`, `parseCustomFieldListFilters`, `loadActiveDefinitions`.
  - `route-helpers.ts`: `customFieldsForCreate|ForUpdate`, `customFieldListConditions` (also carries the `workflowStep` filter), `withCustomFields`.
  - `entity-models.ts`: `recordModelFor` (project/task → null until M03).
  - `export.ts`, `pdf.ts`, `pdf-server.ts`: `buildPdfExtras` → rows + legal mentions + footer + intro.
  - `http.ts`.
- Exports: `lib/exports/table-export.ts` (CSV/XLSX writers, the accounting output is unchanged) and `lib/exports/list-export.ts` (`handleListExport`; env `LIST_EXPORT_MAX_ROWS`, default 10 000).
- Numbering:
  - `lib/numbering/pattern.ts`: `validatePattern`, `renderNumber`, `counterKey` (pattern-independent), `previewExamples`;
  - `lib/numbering/http.ts`: 409 `numbering.conflict`;
  - allocation in `lib/invoice-number.ts` `createInvoiceWithUniqueNumber` and `db/repository/quote.ts` `createQuoteWithNextNumber`.
- Company settings:
  - `lib/company-settings/templates.ts`: variables, `substituteTemplate`, `ensureBodyHasLink`;
  - `lib/company-settings/server.ts`: `newQuoteDefaults`, `defaultInvoiceDueDate`, `documentTextExtras`, `renderSendEmailTemplate`, `resolveSendMessage`, `previewSendEmailTemplate`.
- Workflows:
  - `lib/workflows/constants.ts`;
  - `engine.ts`: `validateDefinition`, `canTransition`, `effectiveStep`, `allowedNextSteps`;
  - `automations.ts`: `runAutomations`, **`registerWorkflowTaskCreator`**;
  - `list-filter.ts`;
  - `builder-draft.ts` (the builder's pure draft model).
- `lib/route-access-fallback.ts`: `authorizeCompanyRouteAny`, `isRoleMatrixModule`.
- `lib/route-access.ts` `canAccessCrmPath`: rules for the 4 settings pages.

### Repositories
- `db/repository/custom-field.ts`: list/get/create/update/archive/restore/reorder. Every write is audited.
- `db/repository/company-settings.ts`: `getCompanySettings` (upsert), `getNumberingOverview` (+ additive `nextSequence`), `updateNumbering`, `updateCompanySettingsSections`.
- `db/repository/workflow.ts`: list/get/create (inactive by default)/update/activate/deactivate, `transitionRecord` (optimistic, audited, runs automations), `applyInitialWorkflowStep`, `getRecordWorkflowHistory`.

### API routes (all class `company`, in `tests/security/route-classification.ts`)
| Method + path | Auth |
|---|---|
| GET /api/custom-fields?entity=&includeArchived= | customFields:view, or view on the entity's module |
| POST /api/custom-fields · PATCH /api/custom-fields/[id] · POST …/[id]/archive · …/[id]/restore · PUT /api/custom-fields/reorder | customFields:manage |
| GET /api/{clients,suppliers,catalogue,quotes,invoices}/export?format=csv\|xlsx&locale=&…filters | entity module `export` |
| GET/PUT /api/settings/numbering | settings:manage |
| GET /api/settings/company-defaults · PUT | settings:view · settings:manage |
| GET /api/{quotes,invoices}/[id]/send?locale= | same as the POST (quotes/invoices manage) |
| GET /api/workflows?entity=&activeOnly= · GET /api/workflows/[id] | workflows:view (or entity view with `entity`) |
| POST /api/workflows · PATCH /api/workflows/[id] · POST …/[id]/activate · …/[id]/deactivate | workflows:manage |
| POST /api/workflows/transition | entity module **edit**, then workflow role rule |
| GET /api/workflows/history?entity=&recordId= | entity module view |

Existing routes (shapes unchanged, additive behaviour):
- The 5 entity list routes accept `cf.<key>[.min|.max]`; clients, suppliers, quotes and invoices also accept `workflowStep` (400 on an unknown step).
- Create/update routes accept `customFields`.
- `POST /api/quotes` / `POST /api/invoices` apply company defaults when fields are absent.
- The send routes use the company template when subject/message are empty.
- The next-number routes render the company pattern.

### Pages / components / hooks
- **Settings pages:**
  - `app/settings/{custom-fields,numbering,workflows,company-defaults}/page.tsx`;
  - nav entries in `app/settings/layout.tsx` and cards in `app/settings/page.tsx`.
- **Custom-field components** (`components/custom-fields/`): `CustomFieldInput`, `CustomFieldDefinitionForm`, `CustomFieldsSection`, `CustomFieldsFilterBar`, `customFieldColumns`, `CustomFieldValuesList`, `ListExportMenu`.
- **Workflow components** (`components/workflows/`): `WorkflowBuilder`, `WorkflowStepControl`, `WorkflowStepColumn`, `workflow-ui`.
- **Other UI:**
  - `components/dnd/sortable-accessibility.ts` (T7: localized dnd-kit announcements);
  - `components/ui/popover.tsx`.
- **Hooks:** `hooks/{useCustomFields,useCustomFieldFilters,useNumberingSettings,useCompanyDefaults,useSendTemplatePreview,useWorkflows,useBusinessCenterAvailable}.ts`.
- **Integrations:** custom fields and the step control/column were added to the client, supplier, catalogue, quote and invoice forms, lists and detail pages (table in part 4 §3, placements in part 5 §3).

### Seed / test infra
- `scripts/seed-test.ts`, for Alpha and Beta:
  - client fields `site_code`, `segment`, `surface`;
  - an active quote workflow (to_approve → approved → sent; approve = administrator/manager + comment);
  - an active supplier workflow (to_check → validated).
- `tests/setup/factories.ts`: `makeCustomFieldDefinition`, `makeWorkflowDefinition`.
- `tests/api/helpers.ts`: the first API spec helpers (Alpha for contracts, Beta for feature flags).
- `tests/perf/seed-perf.ts` (T6), for the Perf company:
  - 5 client fields with values on all 10k clients;
  - deterministic quote ids (`tests/perf/perf-ids.ts`);
  - a quote workflow with a rework edge and a notify automation.
- `tests/perf/run-latency.ts`: `cycle` budgets (D54).
- `tests/perf/baseline-m02.json`.
- `tests/a11y/m02-settings.a11y.spec.ts` (first a11y spec).

### Env vars / npm packages
- `LIST_EXPORT_MAX_ROWS` (default 10000, in `.env.example`).
- No npm package added.

### i18n (`lib/i18n/m02-messages.ts`, EN + FR, merged into `messages`)
Namespaces: `customFields.*`, `invoice.*`, `exports.*`, `numbering.*`, `companySettings.*`, `workflow.*`, `sortable.*` (T7).

## 4. Tests
**Added in M02**
- Unit (7 new areas): permissions/m02-defaults, company-features, custom-fields/{values,filters,values-branches}, pdf/custom-field-rows, numbering/{pattern,http}, company-settings/templates, workflows/{engine,list-filter,builder-draft,engine-fallbacks}.
- Integration:
  - custom-fields/{repository,record-values,filtering};
  - pdf/quote-pdf;
  - numbering/allocation;
  - company-settings/defaults;
  - workflows/{repository,automations,step-filter-history};
  - seed (+2).
- API: custom-fields, exports-custom-fields, m02-feature-flags, numbering, numbering-next-sequence, company-defaults, send-preview, workflows, workflow-history.
- Security: m02-security (46). The isolation matrix also covers every new `[id]` route.
- E2E `tests/e2e/m02/`: custom-fields-settings, custom-fields-records, numbering-settings, company-defaults, workflows-settings, quote-pdf-custom-field, workflow-journey.
- A11y: `tests/a11y/m02-settings.a11y.spec.ts`. Perf: 4 budgets.

**Gate output (2026-12-01, `01-TESTING-STRATEGY.md` §8)**
- lint ok · tsc ok · build ok (146 pages)
- unit **516 passed** (23 files) · int **325 passed** (22 files)
- api **91 passed** · security **605 passed**
- e2e (desktop-chrome + Pixel 7 + iPhone 14) **132 passed, 12 skipped**. The 12 skips are 3× KI-003 fixme, 1 mobile-only check, and 8 desktop-only flows that save shared settings or check the bell (D41, D53).
- a11y **20 passed** (axe 0 serious/critical on 9 views × desktop and 360 px; keyboard drawer; keyboard reorder)
- perf (strict, 20 connections × 15 s, `PERF_SEED=1` server):

| Route | p50 | p95 | p99 | Budget p95/p99 | Result |
|---|---|---|---|---|---|
| GET /api/custom-fields?entity=client | 11.3 | 16.6 | 22.2 | 150/300 | PASS |
| GET /api/clients?cf.segment=pro&page=1&limit=20 (10k clients × 5 fields) | 104.4 | 132 | 184.4 | 300/600 | PASS |
| POST /api/workflows/transition (10 420 req, 0 non-2xx) | 28.5 | 42.2 | 56.4 | 300/600 | PASS |
| GET /api/settings/numbering | 21.9 | 29.4 | 41.3 | 150/300 | PASS |
| 7 existing routes (clients, quotes, invoices, expenses, tickets, dashboard stats, dashboard financial 185 ms) | | | | | 7× PASS |

## 5. Deviations from the plan (Decision / Why)
Full wording is in the part files: D1–D10 part 1, D11–D20 part 2, D21–D33 part 3, D34–D45 part 4, D46–D53 part 5. Short form:

**Custom fields**
- **D1** PATCH on a custom field ignores `key`, `type`, `entity` and `multiple`.
- **D2** A required field must be shown in the form.
- **D3** The 50-field limit answers 409, and restore counts toward it.
- **D4** Value errors are reported at field level (`customFields.<key>`).
- **D5** "Issued invoice" means `sentAt` is set or the invoice came from a quote. Such invoices accept changes only to `showOnPdf=false` values (otherwise 409 `invoice.immutable`).
- **D6** Accepted/refused quotes stay locked.
- **D7** Export permission follows role defaults (read_only has clients:export), so tests use technician for the 403. The 413 case is tested in integration.
- **D8** List CSVs have a BOM and always carry headers.
- **D9** Supported export filters: search, clientType, category, type, status, clientId, `cf.*`.
- **D10** M02 strings live in `lib/i18n/m02-messages.ts`.

**Numbering and company defaults**
- **D11** Both numbering GET and PUT require settings:manage.
- **D12** Add-only pattern fields; hooks and the normalizer skip pattern-allocated numbers.
- **D13** The reset-policy lock also applies to quotes.
- **D14** No `{PREFIX}` token.
- **D15** `NumberingConflictError` → 409; retry counts unchanged.
- **D16** company-defaults GET needs settings:view (administrators by default).
- **D17** No server-side default VAT on quote lines; it is a UI prefill.
- **D18** The email template applies when subject/message are empty, and `{{variables}}` are substituted in typed text too. The link is always present.
- **D19** PDF legal block = legal mentions + T&C; footer; quote intro; no cross-language fallback.
- **D20** Invoice `dueDate` is optional and defaults to date + paymentTermsDays.

**Workflows (engine)**
- **D21** Transitions need the entity's edit permission first, so a secretary approving a quote gets 403 Forbidden.
- **D22** Workflows are created inactive.
- **D23** Status codes: 403 roleNotAllowed, 400 commentRequired, 409 invalidTransition / noActiveWorkflow / concurrentChange / stepInUse.
- **D24** A record with no step or an unknown step counts as being in the initial step.
- **D25** A partial unique index guards "one active workflow".
- **D26** The initial step is written on create, and a client-sent step or history is replaced.
- **D27** Seeded approval needs a comment; a supplier workflow is seeded too.
- **D28** Project/task workflows can be defined; their transitions answer 404 until M03. Self-transitions and more than 30 steps are rejected.
- **D29** The bell reads ActivityLog, so automations write both ActivityLog and Notification.
- **D30** `create_task` goes through `registerWorkflowTaskCreator`.
- **D31** Automations run on transitions only, for active recipients; the actor is notified when listed.

**Settings UI and records**
- **D32** F2 built `CustomFieldInput` early.
- **D33** The settings nav scrolls inside itself; landing-path fallbacks; `settings-card-*` testids.
- **D34** Tanstack-shaped columns rendered inside the existing shadcn tables.
- **D35** `components/ui/popover.tsx` over the installed radix-ui.
- **D36** URL sync through `history.replaceState`.
- **D37** Detail pages show archived definitions' values.
- **D38** Exports send search, status/type and `cf.*`.
- **D39** T5(a) uses the seeded client fields.
- **D40** Numbering GET gains an additive `nextSequence`.
- **D41** Settings-saving E2E runs on Beta, desktop-only, with values restored.
- **D42** Send preview GET routes (404 on a malformed id).
- **D43** The template prefills the send modal until the user edits it.
- **D44** Forms fetch company defaults only with settings:view.
- **D45** EN/FR texts sit side by side; the PDF preview needs a save first.

**Builder, step control, test data**
- **D46** `workflowStep` list/export filter.
- **D47** `GET /api/workflows/history` with user names.
- **D48** The builder uses a controlled draft validated with `createWorkflowSchema`.
- **D49** Saved step keys are read-only.
- **D50** Project/task workflows can be edited, with a note; create_task is disabled until `/api/projects` exists.
- **D51** Step control placement; no optimistic UI.
- **D52** The notify-users picker needs users:view and hides external accountants.
- **D53** Shared test data: desktop-only flows restore what they change, and specs delete the records they create.

**This session (T6–T7)**
- **D54, perf of a state-changing POST.**
  - Decision: `tests/perf/run-latency.ts` accepts an optional budget `cycle` `{ records, bodies }` (a `{{recordId}}` placeholder; the record sets live in `tests/perf/perf-ids.ts`).
  - The runner primes every record with bodies[0] (2xx or 409), warms up on one extra record, then runs `connections` autocannon instances of **one connection each**.
  - Each instance owns its own quotes (about 52) and walks them through `to_approve` then `approved`. Every request is a valid transition and no two requests race on a record; any 409 still fails the route. Response times are merged into one percentile set.
  - Why:
    - one record per transition would need tens of thousands of records;
    - a shared record would race (409s);
    - one record per connection would grow `workflowHistory` (returned in the response) by hundreds of entries during the run and distort the latency.
  - The priming makes runs repeatable (proven by consecutive runs).
- **D55, accessibility fixes in the shared shell.**
  - Decision: fix the serious axe findings on the M02 pages even where they come from the shared shell or the legacy client form:
    - header "Back" / "Back to Dashboard" now use their visible text as the name (the longer text moved to `title`);
    - the avatar menu trigger uses an sr-only user name with the initials aria-hidden;
    - the language toggle's name starts with its visible code ("FR – Toggle language");
    - avatar and fallback contrast (`text-foreground`);
    - `AddClientModal` labels are tied to their inputs (`htmlFor`/`id` `client-field-*`);
    - the clients list's card footer text and avatar colours are darkened (teal/sky/emerald/amber/cyan 600 → 700);
    - flag chips, the builder's key hints and the custom-field key help use `text-foreground/75–80`.
  - Why: the T7 rule is 0 serious/critical on these pages, and the shell is part of every page. Behaviour is unchanged, and the regression suite is unchanged and green (the i18n spec still finds "Toggle language").
- **D56, localized drag-and-drop announcements.**
  - Decision: both sortable lists (custom fields, workflow steps) pass `accessibility={sortableAccessibility(locale, labelOf)}` (`components/dnd/sortable-accessibility.ts`, i18n namespace `sortable.*`).
  - Why: dnd-kit's defaults are English-only and announce internal ids ("Draggable item 6b0e… was moved over…"), which breaks the EN/FR rule and is useless to screen-reader users.
- **D57, a11y spec design.**
  - Decision: the `a11y` project (Desktop Chrome) scans every view at 1440×900 and 360×780 (the phone width renders the mobile Drawer variants).
  - Before each scan it waits for **finite** animations to finish (colours read mid-transition are not what users see; infinite spinners are skipped).
  - The keyboard reorder uses two temporary Alpha **catalogue** fields that are archived in `finally`. It retries ArrowDown until dnd-kit announces the move: the droppables are measured asynchronously after pickup, and only 2 rows exist, so it cannot overshoot.
  - Why: deterministic results, and Alpha's seeded client field order, which exports and API specs rely on, is never touched. `npm run test:a11y` runs alone in the gate, so no other spec edits the catalogue list concurrently.
- **D58, perf seed data.**
  - Decision: Perf quotes get deterministic ids. The Perf quote workflow has the rework edge `approved → to_approve` and a `notify_users` automation (the perf admin) on entering `approved`, so the measured transition includes automation cost (Notification + ActivityLog writes).
  - Why: a realistic, repeatable measurement of the heaviest write path.

## 6. Plan files updated
- `docs/milestones/M03-business-center.md`:
  - new §2.1 "Hooks left by M02". It covers `recordModelFor` for project/task (which enables values, filters, transitions, history and step filters), `OWNER_FIELD`, module registration, `applyInitialWorkflowStep`, `registerWorkflowTaskCreator` with the `WorkflowTaskRequest` shape, `ACTIVITY_ENTITY_TYPES` for the bell, the placeholders that disappear once `/api/projects` exists, and reusable UI/tests.
  - B2 step 5 now says to register the creator instead of removing the skip path.
- `docs/milestones/00-GROUND-RULES.md` §5: M02's extra routes/params and the add-only fields on legacy models.
- `docs/milestones/known-issues.md`: KI-002 M02 re-measure.

## 7. Known issues & tech debt
- **KI-002**, dashboard/financial: within budget in the gate (p95 185 ms), but one non-gate run under load reached 311 ms. Keep it open until M10.
- **KI-003**, expense VAT-inclusive 1-cent drift: unchanged, waiting for the client's decision.
- **Tech debt:**
  - `ensureInvoiceIndexes.normalizeExistingInvoiceNumbers` scans all invoices once per process. It predates M02 and now skips pattern numbers; review it in M10.
  - Test data: specs that create Alpha quotes, suppliers or clients must delete them (D53). The regression specs expect seeded records on page 1.
  - `workflowHistory` grows without bound and is returned whole by `POST /api/workflows/transition`. That's fine at real-world volumes; the M10 hardening could cap the returned slice.

## 8. Manual QA result
Not run yet. Guide: `docs/milestones/handoffs/TESTING-GUIDE-M02.md` (9 checks, one per §8 line). Paste the ✅/❌ list here when done.

## 9. What the next session must know
- **Read `M03-business-center.md` §2.1 first.** M03's project/task records plug into M02 through `recordModelFor`, `applyInitialWorkflowStep` and `registerWorkflowTaskCreator`. Nothing in M02 needs to be deleted.
- **Business Center detection:** `/settings/custom-fields` and `/settings/workflows` switch on project/task as soon as `GET /api/projects` stops answering 404 (`hooks/useBusinessCenterAvailable.ts`). Update the F2/F6 E2E expectations then ("Available once the Business Center is enabled").
- **Seeded workflows:** never deactivate Alpha/Beta's seeded quote and supplier workflows in specs. API contract specs use Alpha and restore it; feature-off checks use Beta (`tests/api/m02-feature-flags.spec.ts`). Settings-saving E2E runs desktop-only and restores (D41, D53).
- **Security registration:** add new company routes to `tests/security/route-classification.ts`, `[param]`s to `id-params.ts`, and body-validated PATCHes to `ID_BODIES` in `tenant-isolation.spec.ts`. `tests/security/findbyid-allowlist.json` must only shrink.
- **Perf:** run `PERF_SEED=1 npx tsx tests/setup/test-server.ts`, then `npm run test:perf`. Use a `cycle` budget for any state-changing POST (D54). Add `projects`/`tasks` data to `seed-perf.ts` for the M03 budgets.
- **A11y:** new pages go in `tests/a11y/` (pattern in `m02-settings.a11y.spec.ts`). Any new dnd-kit list must pass `sortableAccessibility(...)` (D56).
- **Playwright:** run `npx tsc --noEmit` first, and don't edit sources during `next build`. The full api + security + 3 browsers run takes about 2 min; a11y takes about 1 min.

## 10. Next
M03: Business Center (`docs/milestones/M03-business-center.md`).
