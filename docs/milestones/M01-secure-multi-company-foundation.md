# M01: Secure Multi-Company Foundation

| | |
|---|---|
| Client day | Days 1–2 (part 1 of 2; M02 is part 2) |
| Addendum | §15 strict tenant isolation, data security; proposal "Every record belongs directly to its company" |
| Depends on | M00 (test harness) |
| Effort | ~6–8 h |
| Branch | `milestone/m01-tenant-foundation` |

## 1. Goal (what the client gets)

- Every record (clients, quotes, invoices, catalogue, suppliers, notes, payments, reminders, company settings…) **belongs directly to its company**, not to the person who created it.
- Existing data moves over safely: backup first, verified afterwards, with a way back.
- Documents and files are stored per company and only open after a permission check.
- Quote and invoice numbers are **unique and continuous per company** (legal requirement).
- Automatic security tests try to reach another company's data through every route, and run before every update.

## 2. Current reality (verified in code)

> **From M00:** see `docs/milestones/known-issues.md` **KI-001**: `Payment` declares the `invoiceId` index twice (field `index: true` + named `payment_invoice_lookup`), so on a fresh DB the later Payment indexes (incl. unique `stripePaymentId`) may not be created. Since M01 touches `Payment.ts` (adds `companyId`), fix it here: drop the field-level `index: true`, add a migration/verify step that the unique index exists, then remove the tolerance in `tests/setup/factories.ts` `persist()`.

- New-style models already have `companyId`: Expense, ExpenseAttachment, ExpenseCategory, ExpensePaymentLine, Ticket, TicketAttachment, TicketMessage, RoleMatrix, AuditLog, ConnectionLog, User.
- **Legacy models have NO `companyId`** and are owned by a user field:

| Model (file) | Owner field |
|---|---|
| Client (`Client.ts`) | `user` |
| Supplier (`Supplier.ts`) | `user` |
| CatalogueItem (`Catelogue.ts`, note the spelling) | `user` |
| Note (`Note.ts`) | `user` |
| Quote (`Quote.ts`) | `user` |
| QuoteSequence (`QuoteSequence.ts`) | `user` |
| QuoteSignature (`QuoteSignature.ts`) | `userId` |
| Invoice (`Invoice.ts`) | `userId` |
| Payment (`Payment.ts`) | `userId` |
| ReminderLog (`ReminderLog.ts`) | `userId` |
| ReminderSettings (`ReminderSettings.ts`) | `userId` |
| CompanyProfile (`CompanyProfile.ts`) | `user` |
| StripeConnect (`StripeConnect.ts`) | `userId` |
| Interaction (`Interaction.ts`) | `user` |
| ClientAttachment (`ClientAttachment.ts`) | `user` |
| Activity (`Activity.ts`) | `user` |
| Notification (`Notification.ts`) | `userId` (per-user by design: add `companyId` too, keep user ownership) |

- Legacy routes reach "company data" through `getCompanyUserObjectIds()` (`lib/company-scope.ts`) and `authorizeCompanyRoute()` (`lib/company-route-access.ts`), which returns `companyUserIds` and `scope(field)`.
- **Unique indexes are per user**: `Invoice {userId, invoiceNumber}` (`unique_user_invoice_number`) and `Quote {user, quoteNumber}` (`unique_user_quote_number`). Two users of the same company may already have the **same invoice number**. The migration must detect this.
- `lib/invoice-number.ts` allocates numbers by scanning invoices of the company's users (max + 1), which is not concurrency-safe.
- An older script `scripts/migrate-company-owner-records.ts` moves company-level records to the owner. Read it: it is the style reference for migrations.

## 3. Read before coding

`00-GROUND-RULES.md` §2, §3, §6, §9; `lib/company-scope.ts`; `lib/company-route-access.ts`; `lib/company-features.ts`; `lib/role-matrix.ts`; `lib/invoice-number.ts`; `lib/price.ts` (`nextQuoteNumber`); `db/models/*` listed above; `db/repository/{client,supplier,catalogue,note,quote,cprofile,company-owner,interaction,attachment,dashboard,financial-dashboard,accountant-portal,accountant-exports}.ts`; `app/api/{clients,suppliers,catalogue,notes,quotes,invoices,reminders,cprofile,upload,sign,pay,stripe}/**`; `scripts/migrate-company-owner-records.ts`; `scripts/export-mongodb-json.ts`; `tests/security/findbyid-allowlist.json`.

## 4. Data model changes

For every legacy model in the table above, add:

```ts
companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", default: null, index: true },
```

`required` stays **false** during the transition (M10 flips it to `required: true` after production verification). Keep the owner field unchanged (it is still "created by").

New indexes (add, don't drop the old ones yet):

```ts
// Invoice
InvoiceSchema.index({ companyId: 1, invoiceNumber: 1 }, { unique: true, name: "unique_company_invoice_number", partialFilterExpression: { companyId: { $type: "objectId" } } });
InvoiceSchema.index({ companyId: 1, status: 1, createdAt: -1 });
// Quote
QuoteSchema.index({ companyId: 1, quoteNumber: 1 }, { unique: true, name: "unique_company_quote_number", partialFilterExpression: { companyId: { $type: "objectId" } } });
QuoteSchema.index({ companyId: 1, status: 1, createdAt: -1 });
// Client, Supplier, CatalogueItem, Note, Payment, Interaction, ClientAttachment, Activity
<Schema>.index({ companyId: 1, createdAt: -1 });
```

New model `db/models/Counter.ts`:

```ts
{ companyId: ObjectId (required, index), key: String (required) /* "invoice:2026", "quote:2026", later "project:2026", "po:2026", "amendment:2026" */, seq: Number (default 0) }
unique index { companyId: 1, key: 1 }
```

## 5. Backend steps

### B1: Money helpers and atomic counter

```
Implement M01/B1.
1. Create lib/money.ts: roundMoney(n), roundQty(n) (3 decimals), sumMoney(values), percentOf(amount, pct), all using Math.round((x + Number.EPSILON) * f) / f. JSDoc on each.
2. Create db/models/Counter.ts exactly as in M01 §4.
3. Create db/repository/counter.ts: nextSequence({ companyId, key }): Promise<number> using findOneAndUpdate({ companyId, key }, { $inc: { seq: 1 } }, { upsert: true, new: true, setDefaultsOnInsert: true }); peekSequence({ companyId, key }); ensureSequenceAtLeast({ companyId, key, value }) using $max (used by the migration to seed counters).
Tests:
- tests/unit/money.test.ts: table-driven: 0.005→0.01, 1.005→1.01, 2.675→2.68, negative values, large numbers, roundQty(12.3456)=12.346.
- tests/integration/counter.test.ts: 100 parallel nextSequence calls for the same company+key return exactly 1..100 with no duplicates; two companies are independent; ensureSequenceAtLeast never decreases.
Run: npm run test:unit && npm run test:int.
```

### B2: `companyId` on legacy models + write path

```
Implement M01/B2.
1. Add the companyId field and the new indexes from M01 §4 to every legacy model listed in M01 §2. Do not remove or rename any existing field or index.
2. In every repository/route that CREATES a legacy record (clients, suppliers, catalogue, notes, quotes, quote sequences, signatures, invoices, payments, reminder logs/settings, company profile, stripe connect, interactions, client attachments, activity, notifications), set companyId from the authenticated session's companyId. For public-token flows (quote signing in app/api/sign, payment in app/api/pay and stripe webhook/checkoutDone), copy companyId from the parent document (quote/invoice) instead.
3. Where a record is created by background jobs (cron reminders in lib/cron/*, lib/recurrence/*), copy companyId from the parent invoice/quote; if the parent has none yet, resolve it via the owner user's companyId.
4. Add a helper lib/tenant.ts: requireCompanyObjectId(companyId: string | null | undefined): mongoose.Types.ObjectId (throws a typed TenantContextError when missing/invalid) and toObjectId().
Tests: tests/integration/tenant-write-path.test.ts: for each create path, create a record as a company user and assert companyId equals the user's company. Include the quote→sign→invoice→payment chain.
Run: npm run test:int && npm run test:e2e -- tests/e2e/regression (regression must stay green).
```

### B3: Backfill migration (backup → dry run → apply → verify → rollback)

```
Implement M01/B3 following 00-GROUND-RULES.md §9 and the style of scripts/migrate-company-owner-records.ts.
Create scripts/migrations/20261130-backfill-company-id.ts:
1. Safety: print DB host; refuse a production host unless --i-know-this-is-production; default dry run; --apply writes; --rollback <reportFile> undoes.
2. Build userId → companyId from users. For each legacy collection (use raw collection names via mongoose.connection.db, as the existing script does), find docs with companyId null/missing, resolve company via the owner field, and $set companyId. Batch with bulkWrite (1000 per batch).
3. Orphans: docs whose owner has no company, or whose owner user no longer exists → do NOT modify; list them in the report under "orphans" with collection, _id, owner.
4. Number conflicts: after computing companyId for invoices and quotes, detect duplicates of (companyId, invoiceNumber) and (companyId, quoteNumber). Do NOT modify them; list under "numberConflicts" with both ids, numbers, owners and dates. If conflicts exist, the script still backfills companyId EXCEPT for the conflicting docs (so the unique partial index can be built), and exits with code 2 and a clear message: "Number conflicts need a human decision. See report."
5. Counters: for each company, set Counter "invoice:<year>" and "quote:<year>" to at least the max existing sequence for that year (parse with parseInvoiceNumber / quote number regex), using ensureSequenceAtLeast.
6. Indexes: after apply, call syncIndexes() on Invoice and Quote models only if there are no conflicts; otherwise skip and report.
7. Report JSON to exports/migrations/backfill-company-id-<timestamp>.json: counts per collection (scanned, updated, alreadySet, orphans), numberConflicts, counters seeded, backup path (require --backup-path <path> on --apply; refuse without it), durationMs.
8. Rollback: --rollback <report> unsets companyId ONLY for the _ids recorded as updated in that report (store them in the report, chunked).
9. Add npm scripts: "migrate:company-id": "tsx scripts/migrations/20261130-backfill-company-id.ts".
Integration test tests/integration/migrations/backfill-company-id.test.ts on the in-memory DB: seed legacy docs WITHOUT companyId for 2 companies + 1 orphan + 1 invoice number conflict → dry run changes nothing and reports correct counts → apply sets companyId everywhere except orphan and conflict → running apply again changes 0 docs (idempotent) → counters equal max sequence → rollback restores the exact previous state (deep-compare snapshot).
Run: npm run test:int.
```

### B4: Shared authorizer with company context and feature gate

```
Implement M01/B4. Extend lib/company-route-access.ts authorizeCompanyRoute WITHOUT breaking existing callers:
- New signature: authorizeCompanyRoute({ moduleKey, action, feature?: CompanyFeatureKey }).
- Flow: getMe(true) → 401; user.companyId missing → 400 "Company context missing"; load company (status, deletedAt, featureFlags) ONCE; deleted → 404; status !== "active" → 403 "Company suspended"; feature provided and disabled → 403 "Feature disabled"; requireModulePermission → 403.
- Return { success: true, user, companyId: string, companyObjectId: ObjectId, company: { id, name, status, featureFlags }, permissions: ModulePermissionSet, companyUserIds, scope } (keep companyUserIds and scope for legacy callers, mark them @deprecated in JSDoc).
- Add a tiny per-request memo (React cache() from "react" or a WeakMap keyed by the request) so multiple authorizations in one request don't reload the company.
- Also export authorizeCompanyRead/Write sugar only if it removes duplication; otherwise skip.
Unit/integration tests tests/integration/company-route-access.test.ts: 401, 400, 403 suspended, 403 feature disabled, 403 role matrix, success returns companyId; company loaded once per call.
Run: npm run test:int && npm run test:security.
```

### B5: Read path: legacy repositories query by `companyId` (with a safe transition fallback)

```
Implement M01/B5.
1. Add to lib/tenant.ts: companyScopeFilter({ companyId, companyUserIds, ownerField }): returns { companyId } when process.env.LEGACY_SCOPE_FALLBACK !== "true"; otherwise returns { $or: [ { companyId }, { companyId: null, [ownerField]: { $in: companyUserIds } } ] }. Document the env var in .env.example (default "true" until M10 verification, then "false").
2. Replace every read/update/delete query in the legacy repositories and routes (clients, suppliers, catalogue, notes, quotes, invoices, payments, reminders, cprofile, interactions, client attachments, dashboard, financial-dashboard, accountant-portal, accountant-exports, exports, smart-alerts, followups, search/lookups) that currently uses scope(...)/buildUserScopeQuery/getCompanyUserObjectIds to use companyScopeFilter.
3. Replace findById/findByIdAndUpdate/findByIdAndDelete on these tenant models with findOne/findOneAndUpdate/findOneAndDelete including the company filter. Remove the corresponding entries from tests/security/findbyid-allowlist.json (the static test must stay green with the SMALLER allow-list).
4. Aggregations: make companyScopeFilter the first $match.
5. Invoice/quote numbering: rewrite lib/invoice-number.ts allocation and quote number allocation (lib/price.ts nextQuoteNumber callers / QuoteSequence) to use nextSequence({ companyId, key: "invoice:<year>" }) and "quote:<year>", formatted with the existing formatCanonicalInvoiceNumber / quote formatter (FAC-YYYY-NNN / DEV-YYYY-NNN stay unchanged). Keep /api/invoices/next-number and /api/quotes/next-number returning a PREVIEW via peekSequence (+1) without consuming.
6. Do not change any response shape.
Tests:
- tests/integration/tenant-read-path.test.ts: for each legacy repository list/get/update/delete: company B cannot see/modify company A records with fallback on AND off.
- tests/integration/invoice-numbering.test.ts: 50 concurrent invoice issues for one company (users mixed) produce FAC-2026-001..050 continuous, unique; another company starts at 001.
Run: npm run test:int && npm run test:security && npm run test:e2e.
```

### B6: Files stored and served per company

```
Implement M01/B6.
1. Use lib/storage/driver.ts (from M00/B2) for all NEW uploads. Key format: companies/<companyId>/<area>/<yyyy>/<mm>/<uuid>-<sanitizedName> (sanitize: lowercase, a-z0-9.-_, max 80 chars).
2. Migrate the existing presign/upload routes (app/api/upload, expenses upload-presign + attachments, tickets upload-presign, accountant tickets upload-presign, cprofile/logo, client attachments) to build keys with this format for NEW files. Old keys keep working (do not move existing S3 objects in this milestone).
3. Create a generic authorized download helper lib/storage/authorize-file.ts: given (companyId, fileRecord) → verifies fileRecord.companyId === companyId (404 otherwise) and returns a presigned GET URL valid 300 s with Content-Disposition from the original filename. Refactor the existing private file URL routes to use it.
4. Presigned PUT: limit content-type to an allow-list per area and max size (images/pdf/office docs, 25 MB default; constants in lib/storage/limits.ts).
Tests: tests/integration/storage-keys.test.ts (key format, sanitization, company prefix); tests/security/files.spec.ts (company B cannot get a download URL for company A's expense/ticket/client attachment; URL expiry ≤ 300 s; disallowed content-type rejected; oversize rejected).
Run: npm run test:int && npm run test:security.
```

### B7: Tenant isolation matrix for all existing company routes

```
Implement M01/B7. Create tests/security/tenant-isolation.spec.ts:
- Using route-manifest + classification, for every "company" route that has an [id] (or other id) param, call it as each Beta role with Alpha's seeded ids (from tests/.seed-ids.json) for GET/PATCH/PUT/DELETE. Expect 404 or 403, and assert the response body contains none of Alpha's ids or names.
- For list routes, call as Beta admin and assert no Alpha id appears.
- For create routes that accept references (clientId, supplierId, quoteId, invoiceId, categoryId…), send Alpha's ids as Beta → expect 400/404 and no record created (check DB count).
- Mass assignment: POST/PATCH with body.companyId = Alpha's id as Beta → resulting record has Beta's companyId (or request rejected).
- Suspended company Gamma: every company route → 403.
Maintain an explicit map tests/security/id-params.ts that tells the test which seed id to use for each [param] name. The test FAILS if a company route has a param not present in the map (forces future milestones to register their params).
Run: npm run test:security. Fix every leak found in application code (not in the test).
```

## 6. Frontend steps

### F1: No visual changes. Verify only.

```
Implement M01/F1. Run the full regression E2E on all three browser projects. If any screen broke because of B5 (e.g. a list is empty because records lack companyId in the test seed), fix the seed or the code path, not the assertion. Confirm with screenshots in the Playwright report: clients list, quotes list, invoices list, dashboard, accountant portal sales invoices.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | money helpers, storage key builder, route classification (all new routes classified) |
| T2 | Integration | counter concurrency, write path, read path (fallback on/off), invoice numbering concurrency, migration full cycle with rollback |
| T3 | Security | tenant-isolation matrix (all legacy routes), files.spec, mass assignment, suspended company, static findById allow-list shrunk |
| T4 | E2E | full regression baseline on desktop + Pixel 7 + iPhone 14 |
| T5 | Perf | re-run `test:perf`; list routes must be **≤ M00 baseline + 10%** and within budget; new `{companyId,…}` indexes must be used (`expectIndexUsed` on clients/quotes/invoices list queries) |

## 8. Manual QA checklist (staging copy only)

- [ ] Take a backup (`npm run export:mongodb-json` or mongodump). Note its path.
- [ ] `npm run migrate:company-id` (dry run): read the report: orphans and number conflicts. **Send any number conflicts to the client/Khaled before applying.**
- [ ] `npm run migrate:company-id -- --apply --backup-path <path>` → exit 0 (or 2 with conflicts listed).
- [ ] Run again → 0 updates (idempotent).
- [ ] Log in as two different users of the same company: both see the same clients/quotes/invoices.
- [ ] Log in as a user of another company: sees none of them.
- [ ] Create an invoice: number continues from the previous highest (FAC-YYYY-NNN).
- [ ] Download an expense attachment: works; copy the URL, wait 6 minutes, and it has expired.
- [ ] Test rollback on staging once: `--rollback <report>`, check the counts, then apply again.

## 9. Pitfalls

- Don't drop the old per-user unique indexes in this milestone. M10 does it after production verification.
- `Catelogue.ts` is misspelled; the model name inside may be `CatalogueItem`. Check `mongoose.model("…")` for the real collection name before raw-collection migrations.
- Quote public signing and payment flows have **no session**. Resolve company from the document.
- `Notification` stays per user; `companyId` is added only for filtering and cleanup.
- Keep `LEGACY_SCOPE_FALLBACK=true` in production until the migration report is verified; M10 switches it off.

## 10. Gate

01-TESTING-STRATEGY.md §8, all green. Tag `m01-done`.
