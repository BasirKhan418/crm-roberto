# Master Prompt: CRM-ROBY Complete Excel Testing Checklist

> **Purpose of this file**  
> Paste this entire document into Claude (or open it as project context) and ask Claude to **generate a complete Excel (`.xlsx`) testing checklist** for CRM-ROBY / CRM Roberto.  
> Do **not** create a demo account, testing package, or seed script — **only the Excel QA checklist**.

---

## PROMPT FOR CLAUDE (copy from here)

```
You are a senior QA lead. Create a COMPLETE Excel testing checklist for CRM-ROBY (also known as CRM Roberto / ROBY CRM), similar in quality and structure to a full CEP project Excel QA workbook.

OUTPUT REQUIREMENTS
- Produce a real .xlsx workbook (or a fully structured CSV/TSV set of sheets that can be opened in Excel).
- The file must allow a junior tester (student in Luxembourg) to validate the ENTIRE CRM step by step, module by module, without forgetting anything.
- Use clear English. Keep Test Steps numbered and beginner-friendly.
- Every functional test row MUST include these columns:

  A. Test ID (e.g. AUTH-001, CLIENT-012)
  B. Module
  C. Sub-module / Feature
  D. Priority (P0 Critical / P1 High / P2 Medium / P3 Low)
  E. Role under test (which account to use)
  F. Prerequisites / Test data needed
  G. Test steps (numbered, actionable)
  H. Expected result
  I. Actual result (leave blank for tester)
  J. Status (dropdown: Passed / Failed / Blocked / Not Tested)
  K. Comments / Bug description (blank for tester)
  L. Screenshot reference (blank for tester, format e.g. SCR-AUTH-001.png)
  M. Environment (blank: URL / build / browser)
  N. Tester name (blank)
  O. Test date (blank)

WORKBOOK STRUCTURE (required sheets)

1. Cover
   - Product name: CRM-ROBY (CRM Roberto)
   - Document title: Master Manual Testing Checklist
   - Version, date, prepared for Luxembourg student tester
   - How to use this file (fill Actual result, Status, Comments, Screenshot)
   - Status legend: Passed / Failed / Blocked / Not Tested
   - Severity legend if bugs are logged

2. Test_Accounts
   - One row per role needed (see Roles section below)
   - Columns: Role, Portal, Login URL, Email, Password, Company, Notes
   - Leave Email/Password blank for the project owner to fill
   - Note: there is NO "student" app role — students are the testers, not a CRM role

3. Smoke_Suite
   - ~15–25 P0 tests: login all 3 portals, open each sidebar item, logout, language switch EN/FR

4. One sheet per major module (see Modules inventory below):
   - 00_Auth_Onboarding
   - 01_Shell_i18n_Notifications
   - 02_Dashboard
   - 03_Clients
   - 04_Suppliers
   - 05_Catalogue
   - 06_Quotes
   - 07_Invoices
   - 08_Expenses
   - 09_Tickets
   - 10_Notes
   - 11_Exports
   - 12_Settings
   - 13_Company_Profile
   - 14_Accountant_Portal
   - 15_Super_Admin
   - 16_RBAC_Matrix (role × module access matrix as executable tests)
   - 17_Feature_Flags
   - 18_Integrations (SMTP, Stripe, S3, OCR worker, Cron)
   - 19_Public_Links (quote sign / invoice pay)
   - 20_Cross_Cutting (company isolation, validation, mobile, empty states)

5. Bug_Log
   - Bug ID, linked Test ID, Module, Severity, Summary, Steps to reproduce, Status, Screenshot

6. Traceability (optional but preferred)
   - Module → count of tests → % executed / % passed (formulas OK)

COVERAGE RULES
- Cover ALL portals: Main CRM, Accountant Portal, Super Admin.
- Cover ALL roles with at least smoke + negative access tests.
- Cover complete happy-path workflows AND negative/edge cases.
- Include EN/FR language checks on key screens.
- Include desktop + mobile layout checks for Dashboard, Admin, Accountant portal.
- Reuse and expand scenarios from the product inventory below — do not invent WhatsApp/Google Calendar (they do not exist).
- Expand each bullet under "Test cases to generate" into concrete Excel rows with real steps and expected results.
- Aim for thorough coverage: roughly 250–450 test rows total across sheets (not thin smoke-only).
- Group Test IDs by module prefix.

PRODUCT CONTEXT AND FULL INVENTORY FOLLOWS — use it as the single source of truth.
```

---

## 1. Product identity

| Item | Value |
|---|---|
| Repo / docs name | CRM Roberto (`crm-roberto`) |
| UI brand | Roby / ROBY CRM |
| Client-facing name for this checklist | **CRM-ROBY** |
| Stack | Next.js App Router, React, MongoDB, JWT cookies, Stripe, S3, SMTP, Redis/Valkey, Vercel Cron |
| Languages | English + French (i18n) |
| Theme | Light / dark |

### Three separate portals (separate cookies)

| Portal | Cookie | Base routes | Who |
|---|---|---|---|
| Main CRM | `token` | `/dashboard`, `/clients`, `/quotes`, … | Company users |
| Accountant Portal | `accountant-token` | `/accountant-portal/*` | `external_accountant` |
| Super Admin | `admin-token` | `/admin/*` | Platform super admin |

---

## 2. Roles (no "student" role)

Assignable company roles: `administrator`, `manager`, `standard_user`, `secretary`, `technician`, `read_only`, `external_accountant`  
Platform: `super_admin` (admin portal session)

### Default access (simplified for testers)

| Role | Typical access |
|---|---|
| `administrator` | Full company CRM: users, settings, sales, contacts, expenses, tickets, exports, restore archived expenses |
| `manager` | Operations + sales + financial dashboard + exports; users view |
| `standard_user` | Own expenses manage; own/assigned tickets; no sales by default |
| `secretary` | Clients/suppliers manage; sales **read**; expenses/tickets manage |
| `technician` | Tickets only (own/assigned) |
| `read_only` | View users/expenses/tickets/sales/contacts/financial; limited ticket scope |
| `external_accountant` | **Blocked from main CRM**; accountant portal only |
| `super_admin` | Platform admin portal; all permissions; permanent expense delete |

### Company feature flags (Super Admin per company)

| Flag | Default | Effect when OFF |
|---|---|---|
| `expenses` | on | Hide expenses module + APIs 403 |
| `tickets` | on | Hide tickets |
| `financialDashboard` | on | Hide dashboard |
| `accountantPortal` | on | Block accountant portal |
| `exports` | on | Hide exports |
| `advancedRoles` | **off** | Hide Role Matrix; no overrides |

---

## 3. Main CRM navigation

| Module | Route | Feature flag / permission |
|---|---|---|
| Dashboard | `/dashboard` | `financialDashboard` + view |
| Clients | `/clients` | clients view |
| Suppliers | `/suppliers` | suppliers view |
| Products & Services | `/catalogue` | catalogue view |
| Quotes | `/quotes` | quotes view; badges accepted/pending/rejected |
| Invoices | `/invoices` | invoices view; badges paid/pending/overdue |
| Tickets | `/tickets` | `tickets` flag |
| Expenses | `/expenses` | `expenses` flag; unpaid/overdue badges |
| Exports | `/exports` | `exports` + financialDashboard.export |
| Notes | `/notes` | notes view |
| Settings | `/settings/*` | settings/users/expenses/roles |
| Company profile | `/profile` | authenticated |

### Settings tabs

| Tab | Route |
|---|---|
| Overview | `/settings` |
| Reminders | `/settings/reminders` |
| Payments (Stripe) | `/settings/stripe` |
| Expenses (categories) | `/settings/expenses` |
| Users | `/settings/users` |
| Role Matrix | `/settings/roles` (`advancedRoles` + admin) |

---

## 4. Auth & public routes

| Area | Routes |
|---|---|
| CRM auth | `/login`, `/signup` (invite-only), `/forgot-password`, `/workspace-setup`, `/logout` |
| Onboarding | `/onboarding` |
| Public quote sign | `/sign/[token]` |
| Public invoice pay | `/pay/[token]`, `/payment/success` |
| Admin auth | `/admin/login`, `/admin/forgot-password` |
| Accountant auth | `/accountant-portal/login`, `/accountant-portal/forgot-password` |

---

## 5. Modules → features → test cases to generate

For each subsection, Claude must create multiple Excel rows (happy path + validation + RBAC + empty/error states).

### 00 — Authentication & onboarding

**Features:** login, lockout, forgot/reset password, OTP/email verify, invitation accept, workspace setup, onboarding company profile, logout, suspended company/user, portal separation.

**Test cases to generate:**
1. Valid admin login → lands on allowed CRM page
2. Invalid password → error; repeated failures → lockout behavior
3. Suspended user / revoked access blocked
4. Suspended company user blocked
5. Forgot password email + valid reset token
6. Expired/invalid reset token rejected
7. Invitation accept: set password, role from invite
8. Expired/revoked/already-used invite rejected
9. Signup without invite fails
10. Workspace setup with setup code creates company/admin
11. Onboarding: fill company profile (VAT, address, banking, logo), draft save, complete → CRM
12. Unverified email gating if applicable
13. Logout clears session; protected URL redirects to login
14. External accountant clicking CRM login is guided/redirected to accountant portal
15. Admin forgot-password and accountant forgot-password are separate flows
16. EN/FR toggle on login screens

---

### 01 — Shell / i18n / notifications

**Test cases:**
1. Sidebar shows only modules allowed for role
2. Direct URL to forbidden module redirects to default landing
3. Language switch EN ↔ FR persists on key pages
4. Dark/light theme toggle
5. Notifications bell: list, mark one read, mark all read
6. Sidebar badges refresh (quotes/invoices/expenses/tickets)
7. Product tour restart from profile
8. Mobile: sidebar offcanvas usable on dashboard

---

### 02 — Dashboard

**Features:** financial cards, period selector, charts, smart alerts, My Expenses Today, activity, follow-ups, reminders widget, ticket summary.

**Test cases:**
1. Open dashboard as admin/manager; six cards visible (Total revenue, Total expenses, Gross profit, Collected VAT, Deductible VAT, VAT balance)
2. Period month / quarter / year / custom refresh without crash
3. Empty custom range → zeros, no error
4. Charts visible or clean empty states
5. **Draft expense excluded** from totals
6. **Archived expense excluded** from totals
7. Active unpaid/partial/paid expenses affect totals correctly
8. Issued invoices drive revenue + collected VAT
9. Smart alert: unpaid supplier invoices → deep-link `/expenses` filters
10. Smart alert: overdue suppliers
11. Smart alert: ticket waiting >48h
12. Potential duplicate expenses signal
13. My Expenses Today / due this week / tickets awaiting reply
14. Follow-ups due from notes
15. Role denial: technician / standard_user cannot open dashboard (default)
16. Feature flag off: dashboard hidden + blocked
17. Mobile layout checklist

---

### 03 — Clients

**Features:** list/search/pagination; create company/individual; edit; delete; notes; interactions (call/meeting/email/discussion); attachments; follow-ups; use on quotes/invoices.

**Test cases:**
1. List search by name/email/phone
2. Create company client with VAT/RCS/address/IBAN
3. Create individual client
4. Invalid email rejected
5. Edit and save
6. Delete (permission-gated; manager/admin)
7. Add/delete interaction + follow-up date
8. Upload/list/delete attachment (S3)
9. Client notes
10. Secretary can manage; read_only can view; technician cannot access
11. Client snapshot used when creating quote/invoice
12. Empty list / no search results states

---

### 04 — Suppliers

**Features:** CRUD, categories (`materials|logistics|services|technology|other`), tags (`important|pending|partner`), notes, used by expenses/duplicate detection.

**Test cases:**
1. Create/edit/delete supplier
2. Filter by category/tags; search
3. Supplier detail notes
4. Select supplier on expense create
5. RBAC: secretary manage; technician blocked
6. Validation for required/contact fields

---

### 05 — Catalogue (Products & Services)

**Features:** product/service, HT/TTC, VAT, EUR, attachments, reuse on quotes/invoices.

**Test cases:**
1. Create product and service with VAT rates
2. Edit/delete
3. Attachment upload
4. Reuse line item in quote and invoice editors
5. Delete item already used — observe referential handling
6. RBAC: manager manage; secretary read; standard_user blocked

---

### 06 — Quotes

**Statuses:** `draft|sent|accepted|refused|rejected` · signed: `not_signed|signed` · numbering `DEV-YYYY-###`

**Test cases:**
1. Create quote with client + ≥1 line (catalogue + custom)
2. Validation: no lines blocked; qty≥1; validity 1–365; discount/VAT bounds
3. Save draft → edit → send email with signature link
4. PDF generate/download
5. Duplicate quote
6. Resend when draft/sent/rejected and not signed
7. Acknowledge accepted/rejected clears sidebar badge
8. Convert accepted/**signed** quote → invoice
9. Manual status change where allowed
10. Delete draft rules
11. Reject → client reply conversation → admin reply
12. Filters/KPIs/list tabs
13. RBAC matrix for create/view

---

### 07 — Invoices

**Statuses:** `unpaid|partial_paid|paid|overdue` · numbering `FAC-YYYY-###`

**Test cases:**
1. Create invoice from scratch and from quote
2. Line items, due date, deposit %, subject, notes, PDF
3. Send email with payment link
4. Manual payment ledger: add/update/delete; partial → paid
5. Overdue status when past due
6. Sidebar badges paid/pending/overdue + mark-read
7. Reminder: manual send, pause/resume/skip, history
8. Late fees config impact
9. Formal legal notice PDF
10. Legal recovery eligibility / file / payment-order PDF / sent-to-court
11. Recurrence: monthly/quarterly/yearly/custom; auto-generate/auto-send; end date; stop; generate next
12. Validation next occurrence / end ≥ next
13. RBAC secretary read-only vs manager edit

---

### 08 — Expenses

**Statuses:** `draft|active|archived` · payment `paid|unpaid|partial` · VAT rates `[0,3,8,14,17]` · OCR upload max 25MB PDF/JPEG/PNG/HEIC

**Test cases:**
1. List filters: status, payment, supplier, category, dates, sort; URL deep-links
2. Manual create (no OCR queue): supplier_expense / manual_expense_note
3. Activate vs leave draft
4. Upload → draft OCR: pending→processing→completed/failed; review fields; activate
5. OCR must not overwrite user-filled fields
6. Manual create must not enqueue OCR
7. Mark paid / partial payment fields required
8. Archive / restore (restore admin/super_admin)
9. Duplicate expense
10. Permanent delete **super_admin only**
11. Attachments add/remove/download + delete reasons
12. Duplicate detection similar supplier+amount
13. Categories CRUD in `/settings/expenses`
14. Standard user sees **own expenses only**
15. Feature flag off blocks module
16. File type/size rejection (>25MB, wrong MIME)

---

### 09 — Tickets

**Statuses:** `open|waiting|replied|resolved|archived` · types `accounting|validation|document|dispute`

**Test cases:**
1. Create ticket + initial message; link expense/invoice/supplier/client
2. Assign users; status transitions
3. Reply with attachments (PDF/images/DOCX, 25MB)
4. Mark read/unread; sidebar unread badge
5. Email notification to participants (if SMTP configured)
6. Filter active/resolved/all; search; assignee
7. Scope: standard_user/technician/read_only see own/assigned only
8. Cross-portal: accountant replies on accounting ticket visible in CRM
9. Feature flag off

---

### 10 — Notes

**Test cases:**
1. CRUD note linked to client or supplier
2. Follow-up date appears on dashboard follow-ups
3. Search/filter by linked entity
4. RBAC for notes module

---

### 11 — Exports (company)

**Datasets:** accounting rows, VAT summary, general ledger — CSV/XLSX

**Test cases:**
1. Access only with exports flag + export permission (admin/manager default)
2. Each dataset download CSV and XLSX
3. Filters period/type/status/category
4. Audit trail entry created (admin logs)
5. Flag off: hidden + API blocked
6. Read_only / technician denied

---

### 12 — Settings

**Test cases:**
1. Overview hub links: Payments, Reminders, Templates, Recurrence, Company
2. Reminders: timing, templates customize/reset, late fees, legal notice, legal recovery courts/representative
3. Stripe Connect onboarding connect/disconnect/callback status
4. Users: list, invite with role, resend invite, change role, suspend/revoke
5. Cannot change own role; cannot manage super_admin as administrator
6. Role Matrix (advancedRoles on): toggle module actions; nav updates; API enforces; super_admin unaffected by overrides
7. Expense categories CRUD
8. Non-admin cannot open settings pages

---

### 13 — Company profile (`/profile`)

**Test cases:**
1. Edit company legal/contact/banking
2. Logo upload JPEG/PNG/WebP/SVG max 5MB; replace/delete; appears on PDF
3. Change password
4. Locale preference
5. Restart platform tour
6. Invalid logo type/size rejected

---

### 14 — Accountant portal

**Routes:** `/accountant-portal`, `/purchase-invoices`, `/sales-invoices`, `/tickets`, `/exports`

**Test cases:**
1. Login with external_accountant; CRM login blocked/redirected
2. Cannot open `/dashboard`, `/expenses` with accountant session
3. Dashboard metrics + period; unpaid sales/purchases; open tickets
4. Purchase invoices: search/filter/sort; **read-only** (no edit/pay/archive)
5. Attachment download; multi-select ZIP (max 50)
6. Sales invoices: filters, PDF download, no mutate
7. Cross-company ID access denied
8. Tickets: list/reply/attachments/resolve; unread badges; sync to CRM
9. Exports CSV/XLSX same datasets; hidden if exports flag off
10. Suspended accountant / accountantPortal flag off
11. EN/FR + mobile layout
12. Forgot password for accountant portal

---

### 15 — Super Admin

**Routes:** `/admin`, `/admin/companies`, `/admin/companies/[id]`, `/admin/logs`

**Test cases:**
1. CRM administrator cannot use `/admin` without admin session
2. Admin login / logout / forgot password
3. Platform dashboard: company/user/accountant counts, charts, suspended badge, failed sign-ins 24h, recent audit
4. Companies list search/status/pagination
5. Create company (slug lowercase/hyphen rules)
6. Company detail: users, toggle all feature flags, suspend/activate
7. After suspend: company users cannot login
8. Logs: connection + audit filters/pagination
9. Out of scope (mark N/A unless required): 2FA/TOTP, impersonation, platform notification composer

---

### 16 — RBAC matrix sheet (executable)

Create rows that for **each role** verify sidebar visibility + open + create/edit/delete/export where relevant:

Roles × modules: Dashboard, Clients, Suppliers, Catalogue, Quotes, Invoices, Expenses, Tickets, Notes, Exports, Settings, Users, Role Matrix, Profile, Accountant Portal, Admin Portal.

Minimum: one positive and one negative test per role for their characteristic restriction (e.g. technician tickets-only; external_accountant portal-only; read_only no create; standard_user own-expense scope).

---

### 17 — Feature flags sheet

For each flag OFF then ON: UI hidden/shown + API 403 then restored. Cover expenses, tickets, financialDashboard, accountantPortal, exports, advancedRoles.

---

### 18 — Integrations

| Integration | Tests |
|---|---|
| SMTP | Invitation, forgot password, quote send, invoice send, reminders, tickets, payment receipt |
| Stripe | Connect, Checkout full/deposit/balance, webhook updates invoice + receipt, already-paid, invalid token |
| Apple/Google Pay | Visible when Connect + device support (informational; device-dependent) |
| S3 | Logo, expense, ticket, client, catalogue upload/download |
| OCR worker | Requires worker running; draft fields filled; no auto-activate |
| Cron reminders | Reminder + recurrence passes (document as Blocked if CRON_SECRET/env not available to student) |

**Do NOT invent:** WhatsApp, Google Calendar, Google Workspace OAuth, full mailbox email ingest (placeholder only — negative/smoke if exposed).

---

### 19 — Public links

**Quote sign `/sign/[token]`:**
1. Valid token accept / reject / sign
2. Expired/invalid token — no data leak
3. Already signed locked
4. Client reply
5. Owner gets notification/email

**Invoice pay `/pay/[token]`:**
1. Full / deposit / balance checkout
2. Success return page
3. Expired/invalid token
4. Already paid invoice
5. Stripe Connect required message if not connected

---

### 20 — Cross-cutting

1. Company isolation: guessing other company IDs → 403/404
2. Cookie/portal mismatch denied
3. Token after logout/revoke/suspend invalid
4. Form validation matrix (quotes, invoices, expenses, clients, admin slug)
5. List empty states, pagination, sort, filter restore from URL
6. ZIP max 50 expenses
7. PDF numbers/logos correct after profile update
8. Concurrent two portals in separate windows do not leak sessions
9. Mobile layout for dashboard, admin, accountant portal

---

## 6. Recommended test data checklist (put on Cover or Test_Accounts)

| Data | Why |
|---|---|
| 1 supplier | Expenses |
| 1 expense category | Expenses |
| Draft / active unpaid / partial / archived expenses | Dashboard inclusion rules |
| Issued + overdue invoice | Revenue + overdue |
| Quote draft + sent + signed | Quote lifecycle |
| Ticket waiting >48h | Smart alert |
| Accountant ticket | Cross-portal |
| Expense with attachment | ZIP download |
| Recurring invoice | Recurrence |
| Second company (admin) | Isolation tests |

---

## 7. Excel formatting guidelines for Claude

1. Freeze header row on every sheet.
2. Enable AutoFilter on all data sheets.
3. Status column = data validation dropdown: `Not Tested,Passed,Failed,Blocked`.
4. Priority column = dropdown: `P0,P1,P2,P3`.
5. Color-code Status (conditional formatting): green Passed, red Failed, orange Blocked, gray Not Tested.
6. Cover sheet with instructions in French-friendly note: "Tester may write Comments in English or French".
7. Keep Test Steps concise but complete (3–8 steps typical).
8. Expected results must be observable (UI text, status badge, email received, file downloaded, redirect URL).
9. Do not leave modules empty — every module sheet needs real rows.
10. Add a final row count summary on Cover.

---

## 8. Existing docs to align with (do not contradict)

When generating tests, stay consistent with:

- `docs/milestone-2-beginner-manual-qa-guide.md` (expand beyond Milestone 2 to **full product**)
- `docs/sprint-6-ticket-dashboard-manual-qa.md` (if present)
- `README.md` product scope
- `lib/permissions.ts` role defaults
- `lib/company-features.ts` flags
- Sidebar files: `components/app-sidebar.tsx`, `components/admin-sidebar.tsx`, `components/accountant-portal/accountant-portal-sidebar.tsx`

Milestone 2 optional exclusions (mark as N/A unless client requires): Super Admin 2FA/TOTP, impersonation, platform-wide notification composer.

---

## 9. Final acceptance criteria for the Excel file

The workbook is ready when:

- [ ] All three portals are covered  
- [ ] All 8 roles appear in Test_Accounts and RBAC tests  
- [ ] Every sidebar module has a dedicated sheet with ≥10 test rows (Smoke may be fewer)  
- [ ] Quote → Invoice → Pay and Expense OCR and Accountant ZIP flows exist as end-to-end tests  
- [ ] Required columns include Actual result, Status, Comments, Screenshot reference  
- [ ] Student can execute without reading source code  
- [ ] No request for new demo package / accounts beyond a blank credentials table  

---

## 10. One-line instruction to finish

**Claude: Using everything above, generate the complete CRM-ROBY Excel testing checklist workbook now.**

---

## END OF MASTER PROMPT

---

### How to use this file (for Aniket / team)

1. Open Claude (or Claude Code / Cursor with Claude).
2. Attach or paste this markdown file.
3. Add: *"Generate the `.xlsx` file as specified. Name it `CRM-ROBY-Complete-Testing-Checklist.xlsx`."*
4. Optionally attach `docs/milestone-2-beginner-manual-qa-guide.md` for extra step wording.
5. Fill the **Test_Accounts** sheet with real URLs and credentials before giving the file to the Luxembourg student.
6. You do **not** need a new demo account or testing package for this deliverable — only this Excel file.
)
