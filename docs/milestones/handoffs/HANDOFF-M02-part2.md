# Handoff: M02 Custom Fields, Numbering, Workflows & Company Defaults (part 2)

- Date: 2026-12-01   Branch: milestone/m02-fields-numbering-workflows   Tag: none (mid-milestone)
- Last step commit: 34e223c M02/B6: progress (the part-2 handoff commit follows it)
- Part 1 (B1–B4): `handoffs/HANDOFF-M02-part1.md`. Read it first; this file only adds B5–B6.

## 1. Status
Partial (part 2). B1–B6 are done and committed with their tests green. **B7 is next.**
The session stopped on purpose before B7 (workflow engine), which is a large step and should start in a fresh context.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1–B4 | ✅ | 8e331db … 965ded5 | see part 1 |
| B5 | ✅ | c65071b | numbering formats |
| B6 | ✅ | 34e223c (code in the commit before it) | company defaults, texts, email templates |
| B7, B8, F1–F6, T1–T7, Gate | ⬜ | – | start at **B7** |

## 3. What now exists (B5–B6, exact paths)

### Models
- `db/models/CompanySettings.ts`: one document per company, exactly M02 §4.3 (numbering, defaults, documentTexts, emailTemplates, updatedBy). `companyId` unique. Exports `CompanySettingsDocument`, `LocalizedText`.
- `db/models/Invoice.ts`: add-only field `invoiceNumberPattern` (String, default null). When set, `pre('validate')` keeps `invoiceNumber` exactly as allocated (no FAC canonicalisation) and only requires number + year + sequence.
- `db/models/Quote.ts`: add-only field `quoteNumberPattern`, same rule for `quoteNumber`.

### Lib (pure, client-safe)
- `lib/numbering/pattern.ts`:
  - `validatePattern(pattern, resetPolicy)` returns `{ ok }` or `{ ok:false, code }`. Codes: `patternRequired, patternTooLong, invalidToken, invalidCharacter, sequenceMissing, sequenceDuplicate, sequenceWidth, yearRequired, invalidResetPolicy`.
  - `renderNumber(pattern, { date, seq, year? })`, `counterKey(docType, pattern, resetPolicy, date|year)` → `invoice:<year>` / `invoice:all` (the pattern is ignored on purpose), `previewExamples(pattern, policy, { date?, fromSeq? })`.
  - Constants: `DEFAULT_NUMBERING_PATTERNS` (`DEV-{YYYY}-{SEQ:3}`, `FAC-{YYYY}-{SEQ:3}`), `PATTERN_TOKENS`, `RESET_POLICIES`, `MAX_PATTERN_LENGTH = 40`.
- `lib/company-settings/templates.ts`: `EMAIL_TEMPLATE_VARIABLES` (the 6 allowed), `EMAIL_TEMPLATE_KINDS` (`quoteSend`, `invoiceSend`), `findUnknownVariables`, `substituteTemplate(text, values, { html? })`, `escapeHtml`, `ensureBodyHasLink`, `templateIncludesLink`, `toPlainText`, `localizedOrNull`.

### Server lib / repositories
- `db/repository/company-settings.ts`:
  - `getCompanySettings(companyId)`: atomic upsert with defaults, retries on E11000.
  - `getNumberingConfig(companyId, docType)`, `previewNextNumber(companyId, docType, year)`, `getNumberingOverview(companyId)`.
  - `updateNumbering({ companyId, userId, payload, ipAddress })` returns 400 (pattern code) or 409 `numbering.resetPolicyLocked`. It appends `numbering.history` and audits.
  - `getCompanySettingsView(companyId)`.
  - `updateCompanySettingsSections({ companyId, userId, payload, ipAddress })`, which does partial `$set`, audits only changed fields, and answers 400 `defaults.defaultVatRate` when that rate is not allowed. Wrappers: `updateCompanyDefaults`, `updateDocumentTexts`, `updateEmailTemplates`.
- `lib/company-settings/server.ts`:
  - `loadCompanySettingsView` (React `cache`);
  - `newQuoteDefaults`, `defaultInvoiceDueDate`;
  - `documentTextExtras` (used by `buildPdfExtras`);
  - `renderSendEmailTemplate`, `resolveSendMessage` (used by the send routes);
  - `previewSendEmailTemplate`. This is for the F5 send-modal prefill; it renders everything except `{{link}}`, which stays literal. No route uses it yet.
- `lib/invoice-number.ts`:
  - `createInvoiceWithUniqueNumber` renders with the company pattern and uses the key from `counterKey`. It stores `invoiceNumberYear` (the allocator year), `invoiceNumberSequence` and `invoiceNumberPattern`.
  - Self-heal on E11000 applies to the yearly policy only. When the attempts run out it throws `NumberingConflictError`; `isNumberingConflictError` is exported too.
  - `previewNextInvoiceNumber` delegates to `previewNextNumber`.
- `db/repository/quote.ts` `createQuoteWithNextNumber` follows the same rules. It mirrors QuoteSequence for the yearly policy, and `previewNextQuoteNumber` delegates to `previewNextNumber`.
- `lib/numbering/http.ts`: `numberingConflictResponse(error)` returns 409 `numbering.conflict`. Used by `POST /api/quotes`, `POST /api/invoices` and `POST /api/quotes/[id]/duplicate`.
- `db/repository/ensureInvoiceIndexes.ts`: the legacy normalizer now reads only `{ invoiceNumberPattern: null }` rows.
- `lib/i18n/messages.ts` `formatInvoiceDisplayNumber`: the FAC↔INV swap now applies only to legacy `^(FAC|INV)-YYYY-N$` numbers.
- `lib/custom-fields/pdf-server.ts` `buildPdfExtras` now also returns `legalMentions` (legal mentions + terms and conditions), `footerText` (quote or invoice footer) and `introText` (quotes only), in the document locale. `lib/pdf/QuotePdfTemplate.tsx` gained an optional `introText` block, rendered only when present.

### Validators
- `validators/numbering.schema.ts`: `updateNumberingSchema`.
- `validators/company-settings.schema.ts`: `companyDefaultsSchema`, `documentTextsSchema`, `emailTemplatesSchema`, `updateCompanySettingsSchema`, `collectUnknownTemplateVariables(body)`.

### API routes (class `company`)
| Method + path | Auth | Notes |
|---|---|---|
| GET /api/settings/numbering | settings:manage | `{ success, quote, invoice: { pattern, resetPolicy, nextNumber, examples[3] }, history[] }` |
| PUT /api/settings/numbering | settings:manage | `{ quote?, invoice? }` → same shape; 400 with a code; 409 `resetPolicyLocked` |
| GET /api/settings/company-defaults | settings:view | `{ success, defaults, documentTexts, emailTemplates, variables }` |
| PUT /api/settings/company-defaults | settings:manage | partial; a 400 with unknown variables also carries `unknownVariables: { "<path>": [names] }` |

**Changed behaviour of existing routes (shapes unchanged):**
- `POST /api/quotes`: when `paymentTerms` / `validityDays` are absent, they come from the company defaults. The payment terms use the request locale (body `locale` or Accept-Language, fallback fr).
- `POST /api/invoices`: `dueDate` is now optional and defaults to the date plus `paymentTermsDays`.
- `POST /api/quotes/[id]/send` and `POST /api/invoices/[id]/send`: an empty subject or message falls back to the company template; typed text gets its `{{variables}}` substituted.
- next-number routes: render with the company pattern.
- 409 on numbering conflict.

### Tests / infra
- `tests/security/route-classification.ts`: 2 new routes. No new `[param]`.
- i18n `lib/i18n/m02-messages.ts`: namespaces `numbering.*` and `companySettings.*` (EN+FR).

## 4. Tests
**Added**
- Unit: `tests/unit/numbering/pattern.test.ts` (45; 100 % branch coverage on `lib/numbering/pattern.ts`), `tests/unit/company-settings/templates.test.ts` (24).
- Integration: `tests/integration/numbering/allocation.test.ts` (15), `tests/integration/company-settings/defaults.test.ts` (10).
- API: `tests/api/numbering.spec.ts` (11), `tests/api/company-defaults.spec.ts` (7). Both leave Alpha's settings unchanged: no-op or refused PUTs, and the legal mention is restored.

**Last results (2026-12-01)**
- unit **411 passed** (17 files) · int **271 passed** (19 files)
- api + security **580 passed**
- api + security + e2e on 3 browsers (run during B6): green, except the one spec bug that was then fixed (644 passed, 4 skipped = 3× KI-003 + 1 mobile-only)
- tsc ok · lint ok

## 5. Deviations from the plan (Decision / Why). Part 1 has D1–D10.
- **D11, numbering permission.** Decision: `GET` and `PUT /api/settings/numbering` both require settings:manage. Why: only the admin settings page reads it (F1 shows the nav with settings:manage). Forms keep using the next-number routes.
- **D12, pattern fields.** Decision: add-only fields `invoiceNumberPattern` / `quoteNumberPattern`. The model hooks and `ensureInvoiceIndexes` skip pattern-allocated numbers. `formatInvoiceDisplayNumber` localizes only legacy numbers. Why: the existing hooks and normalizer canonicalised any `FAC|INV|DEV-YYYY-N` string. They would have renumbered issued custom-format numbers (for example `INV-{YYYY}-{SEQ:4}`), which is illegal.
- **D13, quote reset policy.** Decision: the reset-policy lock also applies to quotes. Why: a mid-year switch restarts at 1 and collides with the `{user, year, seq}` unique index.
- **D14, `{PREFIX}`.** Decision: the `{PREFIX}` token is not supported; companies type the literal text instead. Why: the plan says "not needed if literal".
- **D15, numbering conflicts.** Decision: `NumberingConflictError` answers 409 `numbering.conflict`. The existing retry counts stay (invoice 3, quote 2), and the self-heal applies only to the yearly policy. The number year is still the current year, as before. Why: no behaviour change except the new 409.
- **D16, company-defaults permission.** Decision: `GET /api/settings/company-defaults` requires settings:view, which by default only administrators have. Manager, standard_user and read_only get 403. The plan expected manager to be view-only. Why: role defaults are fixed (lib/permissions.ts). A company can grant it in the role matrix.
- **D17, quote line VAT.** Decision: quote line `vatRate` stays required in the API, so there is no server-side default VAT. The default VAT is a UI prefill (F5). Why: the existing create and update schemas require it, and line recomputation depends on it.
- **D18, email templates.** Decision: the template is used when the send request's subject or message is empty, and typed text also gets `{{variables}}` substituted. Why: the send modals always send prefilled text. F5 must prefill the modals from the company template, using `previewSendEmailTemplate` behind a GET preview, where `{{link}}` stays literal until send. The link is always present: as the email's button/CTA, and as an appended paragraph when the body lacks it.
- **D19, PDF texts.** Decision: the PDF legal block holds legal mentions plus terms and conditions, the footer is the quote or invoice footer, and `quoteIntro` prints above the quote lines. There is no cross-language fallback. Why: every stored text appears somewhere the client can see.
- **D20, invoice due date.** Decision: `dueDate` is optional on invoice create and defaults to the invoice date plus the company's paymentTermsDays (default 30). Why: M02 §B6.4.

## 6. Plan files updated
None yet (end of milestone).

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- **Tech debt:** `ensureInvoiceIndexes.normalizeExistingInvoiceNumbers` still scans every invoice (across companies) once per process and can rewrite *legacy* duplicate numbers. This predates M01/M02. It now skips pattern numbers, but its existence should be reviewed in M10.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **B7, workflows:**
  - Fields `workflowStep` / `workflowHistory` and the index `{companyId, workflowStep, updatedAt}` already exist on Client, Supplier, Catalogue, Quote and Invoice.
  - The AuditLog actions `workflow.transition`, `workflow.automation`, `activated` and `deactivated` and the entity `workflow` exist.
  - Reuse `authorizeCompanyRouteAny` (`lib/route-access-fallback.ts`) for "workflows:view OR entity-module:view", and `CUSTOM_FIELD_ENTITY_MODULE` (`lib/custom-fields/constants.ts`) for the entity-to-module map.
  - Find `COMPANY_ASSIGNABLE_ROLES` before using it (grep).
  - Transactions need the in-memory **replica set**; `tests/setup/mongo.ts` already starts one.
  - Seed (`scripts/seed-test.ts`): Alpha gets the active quote workflow "To approve → Approved → Sent" (To approve→Approved allowed only for administrator/manager). Add its id to `tests/.seed-ids.json` via `SeedIds`, add the param to `tests/security/id-params.ts`, and add `PATCH /api/workflows/[id]` to `ID_BODIES` in `tests/security/tenant-isolation.spec.ts` if it validates the body before the lookup.
  - Feature-off checks go into `tests/api/m02-feature-flags.spec.ts` (Beta).
- **E2E T5(c) numbering change:** API specs assert Alpha keeps the default formats (`tests/api/numbering.spec.ts` "unchanged format → history []"). Run T5(c) on a company no other spec relies on (for example Beta through a dedicated spec that restores it, or a fresh company), or relax nothing and restore the format afterwards. Changing Alpha's format would break the API spec when both run against the same server.
- **F4:** reuse `lib/numbering/pattern.ts` client-side for the live preview. Map error codes to `numbering.<code>`.
- **F5:**
  - Forms prefill VAT and payment terms from `GET /api/settings/company-defaults`, but only administrators can read it (D16). Non-admin users get 403 and must fall back silently to the current behaviour.
  - Send modals: add `GET /api/quotes/[id]/send` and `GET /api/invoices/[id]/send` (same auth as POST, `?locale=`) that return `previewSendEmailTemplate`, then prefill subject and message. Both are new methods on existing paths, so the tenant-isolation matrix picks them up automatically.
- **Running Playwright:** `npx playwright test --project=api --project=security --project=desktop-chrome --project=mobile-chrome --project=mobile-safari` (~1–5 min). Run `npx tsc --noEmit` first, and don't edit sources during `next build`.
- **End of milestone:** write `docs/milestones/handoffs/TESTING-GUIDE-M02.md` (how to start, every login, click-by-click QA with expected results). The final handoff `HANDOFF-M02.md` covers parts 1–3.

## 10. Next
Continue M02 from **B7** (`docs/milestones/M02-custom-fields-numbering-workflows.md` §5 B7), then B8, F1–F6, T1–T7, Gate, Handoff.
