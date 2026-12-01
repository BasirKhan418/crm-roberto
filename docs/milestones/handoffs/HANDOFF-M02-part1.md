# Handoff: M02 Custom Fields, Numbering, Workflows & Company Defaults (part 1)

- Date: 2026-12-01   Branch: milestone/m02-fields-numbering-workflows (from tag m01-done)   Tag: none (mid-milestone)
- Last step commit: 965ded5 M02/B4 (the part-1 handoff commit follows it)

## 1. Status
Partial (part 1). B1–B4 are done and committed with their tests green. B5 is next.
The session stopped here on purpose: B5 (numbering) is legally sensitive and should start in a fresh context.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 | ✅ | 8e331db | modules, feature flags, notification types |
| B2 | ✅ | 68579d1 | definitions model, validators, value helpers, repository, 5 routes, seed |
| B3 | ✅ | 38d45a8 | values on 5 entities, cf.<key> filters, 5 list exports |
| B4 | ✅ | 965ded5 | PDF rows + legal mentions / footer props at every PDF call site |
| B5–B8, F1–F6, T1–T7, Gate | ⬜ | – | start at **B5** |

## 3. What now exists (exact paths)

### Registration (B1)
- `lib/permissions.ts`: `PermissionModuleKey` + `customFields`, `workflows`. Defaults: administrator/super_admin all actions; manager and read_only view only; everyone else nothing.
- `db/repository/role-matrix.ts`: both keys in `ROLE_MATRIX_MODULES`. A company without override rows falls back to the defaults (`getRoleMatrixOverride` returns null).
- `lib/company-features.ts`, `db/models/Company.ts`: feature keys `customFields`, `workflows` (default true, missing → true).
- Super Admin: `validators/super-admin.schema.ts` (the 2 keys are optional booleans), `db/repository/super-admin.ts` normalizer (default true), `lib/admin-presenters.ts` labels. The generic admin company page shows and toggles them.
- `db/models/Notification.ts`: `NOTIFICATION_TYPES` + `workflow_step_changed`, `workflow_automation`.
- `app/api/me/route.ts`: `modulePermissions` now includes both modules (additive).
- `app/settings/roles/page.tsx`: EN/FR labels.

### Custom fields (B2–B4)
- `lib/custom-fields/constants.ts` (pure, client-safe): entities, types, key pattern, `CUSTOM_FIELD_ENTITY_MODULE` (entity → role-matrix module), `MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY = 50`, value types.
- `db/models/CustomFieldDefinition.ts`: per §4.1. Indexes `custom_field_company_entity_key` (unique) and `custom_field_company_entity_active_order`.
- `validators/custom-field.schema.ts`:
  - `createCustomFieldSchema`, `updateCustomFieldSchema`, `reorderCustomFieldsSchema`, `listCustomFieldsQuerySchema`, `customFieldIdParamsSchema`;
  - `checkDefinitionRules(draft)` returns `{ path, message }[]`;
  - `customFieldsInputSchema` (raw record, validated server-side), now on the create/update schemas of client, supplier, catalogue, quote and invoice (and the invoice create schema inside `app/api/invoices/route.ts`).
- `lib/custom-fields/values.ts` (pure): `buildValueSchema(defs, existing)`, `formatCustomValue(def, value, locale)`, `buildCustomFieldFilter(def, {eq,min,max})`, `escapeRegex`, `isIsoDate`, `allowedUnitsOf`, `optionLabel`.
- `lib/custom-fields/server.ts`:
  - `loadActiveDefinitions` / `loadAllDefinitions` (React `cache` per request);
  - `validateRecordCustomFields({ companyId, entity, input, existing })` returns `{ value, changedKeys, definitions }`;
  - `parseCustomFieldListFilters`, `collectCustomFieldParams`, `loadRecordCustomFields`.
- `lib/custom-fields/route-helpers.ts`: `customFieldsForCreate`, `customFieldsForUpdate`, `customFieldListConditions`, `withCustomFields`.
- `lib/custom-fields/entity-models.ts`: `recordModelFor(entity)`. Project and task return null until M03.
- `lib/custom-fields/export.ts`: `appendCustomFieldColumns`, `customFieldExportHeaders`.
- `lib/custom-fields/pdf.ts`: `buildCustomFieldPdfRows`.
- `lib/custom-fields/pdf-server.ts`: `buildPdfExtras({ companyId, entity, customFields, locale })` returns `{ customFieldRows? }`. **B6 must add `legalMentions` and `footerText` here**, because every PDF call site already spreads its result.
- `lib/custom-fields/http.ts`: `repositoryFailure`, `internalError`, `readJson`.
- `lib/route-access-fallback.ts`: `authorizeCompanyRouteAny(options)` tries each option in turn and moves on only after a plain 403 "Forbidden". It is reusable for `GET /api/workflows?entity=` in B7.
- `db/repository/custom-field.ts`: `listDefinitions`, `getDefinition`, `createDefinition`, `updateDefinition`, `archiveDefinition`, `restoreDefinition`, `reorderDefinitions`. Each write is audited.
- Models `Client`, `Supplier`, `Catelogue` (Catalogue), `Quote`, `Invoice` gained:
  - `customFields` (Mixed, default `{}`);
  - `workflowStep` (default null);
  - `workflowHistory[]` (`{from,to,by,at,comment}`, no `_id`);
  - the index `{ companyId: 1, workflowStep: 1, updatedAt: -1 }`.
- List repositories accept custom conditions:
  - `listClients(scope, options, clientType, customFilters = [])`;
  - `listSuppliers(..., { customFilters })`;
  - `listCatalogueItems(..., { customFilters })`;
  - `listQuotes(scope, { customFilters })`. The quotes list now also selects and returns `customFields` and `workflowStep`.
  - The invoices list route appends the conditions to `query.$and` and selects `customFields workflowStep`.
- `lib/exports/table-export.ts`: CSV/XLSX writers extracted unchanged from `db/repository/accountant-exports.ts` (which now imports them), plus `buildTableCsvBuffer(headers, rows)` (UTF-8 BOM, headers even when empty).
- `lib/exports/list-export.ts`: `handleListExport`, `listExportMaxRows()` (env `LIST_EXPORT_MAX_ROWS`, default 10 000), `isoDate`, `euros`.
- PDF templates `lib/pdf/QuotePdfTemplate.tsx` and `lib/pdf/InvoicePdfTemplate.tsx`:
  - `QuoteData` / `InvoiceData` gained `customFieldRows?`, `legalMentions?`, `footerText?`;
  - new blocks "Additional information / Informations complémentaires" and "Legal mentions / Mentions légales" render only when non-empty.
- PDF call sites now spread `buildPdfExtras`, and their invoice projections include `customFields` (and `companyId` where it was missing):
  - `app/api/quotes/[id]/{pdf,send}`, `app/api/invoices/[id]/{pdf,send}`;
  - `app/api/accountant/sales-invoices/[id]/pdf` (and `db/repository/accountant-portal.ts`);
  - `lib/recurrence/core.ts`, `lib/reminders/formal-notice.ts`;
  - callers `app/api/invoices/[id]/reminders/{send,legal-recovery/recovery-file,legal-recovery/payment-order/pdf}`, `lib/cron/reminder-pass.ts`, `lib/payments/sendPaymentReceiptForSucceededPayment.ts`.
- `db/models/AuditLog.ts` + `db/repository/audit.ts` (add only):
  - entityType + `client, quote, catalogue, customField, workflow, companySettings`;
  - action + `restored, reordered, activated, deactivated, workflow.transition, workflow.automation`.
- `lib/money.ts`: `roundToDecimals(value, 0..3)`.
- i18n: `lib/i18n/m02-messages.ts` (`m02Messages.en/fr`, namespaces `customFields`, `invoice`, `exports`), spread into `messages` in `lib/i18n/messages.ts`. Add the B5+ namespaces there.

### API routes (all class `company`)
| Method + path | Auth |
|---|---|
| GET /api/custom-fields?entity=&includeArchived= | customFields:view, or (with an entity) view on that entity's module; feature customFields |
| POST /api/custom-fields | customFields:manage (201 `{ item }`) |
| PATCH /api/custom-fields/[id] | customFields:manage (`{ item }`) |
| POST /api/custom-fields/[id]/archive, /restore | customFields:manage |
| PUT /api/custom-fields/reorder | customFields:manage (`{ items }`) |
| GET /api/{clients,suppliers,catalogue,quotes,invoices}/export?format=csv\|xlsx&locale=&search=&…&cf.* | entity module `export` |
| Existing list routes | accept `cf.<key>`, `cf.<key>.min`, `cf.<key>.max` (400 unless filterable) |
| Existing create/update routes of the 5 entities | accept `customFields` |

### Seed / tests infrastructure
- `scripts/seed-test.ts`: Alpha and Beta each get client definitions `site_code` (text, list, filter), `segment` (list private/pro, list, filter) and `surface` (amount_unit m², filter). `SeedCompany.customFields = { siteCode, segment, surface }`; Gamma's are empty.
- `tests/setup/factories.ts`: `makeCustomFieldDefinition`.
- `tests/security/route-classification.ts`: 5 custom-field routes and 5 export routes. `tests/security/id-params.ts`: 3 custom-field `[id]` routes. `tests/security/tenant-isolation.spec.ts` `ID_BODIES`: `PATCH /api/custom-fields/[id]`.
- `tests/api/helpers.ts` (first API specs in the repo): `as()`, `send()`, `expectValidationError()`, `expectStatus()`, `setFeatureFlags()` (through the Super Admin API). **Contract specs use Alpha only; Beta is reserved for `tests/api/m02-feature-flags.spec.ts`**, which turns features off and back on.

### Env vars
- `LIST_EXPORT_MAX_ROWS`: export row cap, default 10000, in `.env.example`.

### npm packages
None.

## 4. Tests
**Added**
- Unit: `tests/unit/permissions/m02-defaults.test.ts`, `tests/unit/company-features.test.ts`, `tests/unit/custom-fields/{values,filters}.test.ts`, `tests/unit/pdf/custom-field-rows.test.ts`.
- Integration:
  - `tests/integration/custom-fields/{repository,record-values,filtering}.test.ts` plus `helpers.ts`;
  - `tests/integration/pdf/quote-pdf.test.ts`;
  - `tests/integration/seed.test.ts` (+1 assertion block).
- API: `tests/api/{custom-fields,exports-custom-fields,m02-feature-flags}.spec.ts`.

**Last results**
- unit **342 passed** (16 files) · int **246 passed** (18 files).
- api + security + e2e on 3 browsers (run after B3): **617 passed, 4 skipped** (3× KI-003 fixme + 1 mobile-only).
- tsc ok · lint ok.

## 5. Deviations from the plan (Decision / Why)
- **D1, immutable definition fields.** Decision: PATCH `/api/custom-fields/[id]` *ignores* (strips) `key`, `type`, `entity` and `multiple`; it does not reject them. Why: the update schema simply has no such fields, so they can never change. The test asserts they stay unchanged.
- **D2, required fields.** Decision: a required field must be shown in the form (`customFields.requiredMustShowInForm`). Why: a hidden required field would block every create.
- **D3, the 50-field limit.** Decision: the limit answers 409 `customFields.limitReached`, and restoring an archived field is limited too. Why: the limit is a state conflict, not a validation error.
- **D4, error paths.** Decision: value errors are reported at field level (`customFields.surface`, never `customFields.surface.unit`). Why: forms map errors per field.
- **D5, issued invoices.** Decision: "issued invoice" for the immutability rule means `sentAt` is set **or** the invoice comes from a quote. Why: this is the rule the existing invoice PATCH already uses to lock lines. Such invoices only accept changes to `showOnPdf=false` values; otherwise they answer 409 `invoice.immutable`.
- **D6, locked quotes.** Decision: accepted or refused quotes stay locked, including their custom fields (existing 403). Why: signed quotes must never change (ground rules §12).
- **D7, export permissions.** Decision: export permission follows the role defaults, and `read_only` *has* `clients:export` by default. Tests therefore use `technician` for the 403. The 413 case runs in integration with `LIST_EXPORT_MAX_ROWS=2`. Why: the shared test server keeps the 10 000 default.
- **D8, CSV format.** Decision: list-export CSVs carry a UTF-8 BOM and always have headers. Why: Excel reads French accents correctly. Accounting exports are byte-identical to before (the writers were moved, not changed).
- **D9, export filters.** Decision: exports support `search` (escaped regex), `clientType`, `category`, `type`, `status`, `clientId` and `cf.*`. Why: these mirror the main list filters without reusing the heavy list aggregations.
- **D10, i18n file.** Decision: M02 strings live in `lib/i18n/m02-messages.ts`, merged into `messages`. Why: ground rules §8 allows module files. Only new namespaces are used.

## 6. Plan files updated
None yet (end of milestone).

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- No new known issue.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **B5 builds on the M01 Counter.**
  - `lib/invoice-number.ts` `createInvoiceWithUniqueNumber` (self-heal on E11000) and `db/repository/quote.ts` `createQuoteWithNextNumber` (QuoteSequence mirrored) must keep their keys `invoice:<year>` and `quote:<year>` for the default "yearly" policy.
  - The key must never depend on the pattern text.
  - `lib/i18n/messages.ts` `formatInvoiceDisplayNumber` swaps FAC→INV for the English display. Check that it leaves custom patterns alone.
- **CompanySettings (B5/B6):** `buildPdfExtras` in `lib/custom-fields/pdf-server.ts` is the one place to add `legalMentions` / `footerText` for every PDF.
- **Workflows (B7):**
  - the `workflowStep` and `workflowHistory` fields and the index already exist on the 5 models;
  - reuse `authorizeCompanyRouteAny` for "workflows:view OR entity-module:view";
  - `CUSTOM_FIELD_ENTITY_MODULE` maps entity to module;
  - the AuditLog actions `workflow.transition`, `workflow.automation`, `activated` and `deactivated` exist.
- **New company routes:** add them to `route-classification.ts` and every `[param]` to `id-params.ts`. A PATCH that validates its body before the lookup needs an `ID_BODIES` entry in `tenant-isolation.spec.ts`.
- **API specs:** use `tests/api/helpers.ts`, Alpha only. Feature-off checks for new routes go into `tests/api/m02-feature-flags.spec.ts` (Beta).
- **Running Playwright:** `npx playwright test --project=api --project=security --project=desktop-chrome --project=mobile-chrome --project=mobile-safari` builds once and runs everything (~5 min). Don't edit sources while `next build` runs.
- **End of milestone:** the user wants `docs/milestones/handoffs/TESTING-GUIDE-M02.md` (how to start the app, every login, click-by-click QA steps with expected results).

## 10. Next
Continue M02 from **B5** (`docs/milestones/M02-custom-fields-numbering-workflows.md` §5 B5), then B6, B7, B8, F1–F6, T1–T7, Gate, Handoff.
