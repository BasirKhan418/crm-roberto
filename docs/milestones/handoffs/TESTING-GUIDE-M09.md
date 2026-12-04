# Testing Guide: M09 Modules, plans, licences & industry templates

Written for whoever runs the M09 manual QA (Khaled), **no developer knowledge needed**. Plan about 60 minutes.
You test on your own computer, against the **local test server**: it starts an empty database and fills it with the
known test companies, the module catalogue, the three plans (Starter, Pro, Business) and six industry templates.

Automation already runs every journey below on desktop Chrome, Android Chrome and iPhone Safari (see §7). This guide
is the human look: do the screens make sense to a Super Admin and to a company administrator, do they read well in
French and English, and do they feel right on a phone.

> **Safety:** the test server uses its own throw-away database in memory. Nothing you do there touches staging or
> production, and everything is reset when you stop it. You may change Beta, Gamma or any company you create freely.

---

## 1. Start the test server (once, about 5 minutes)

1. Open the Terminal app and go to the project folder:
   `cd /Users/basirkhan/Documents/crm-roberto`
2. Run:
   `npx tsx tests/setup/test-server.ts`
3. Wait until the last lines say **`Ready`** and show `http://localhost:3100`. Keep this window open.
4. To stop: press `Ctrl + C` in that window.

## 2. Logins

Company passwords are **`Test1234!`**. Log out (avatar menu → Log out) before switching users, or use a private
window per user.

| Where | Login | What it is |
|---|---|---|
| `http://localhost:3100/admin/login` | `admin@roby.test` / `Admin1234!` | Super Admin (platform) |
| `http://localhost:3100/login` | `administrator@alpha.test` | Alpha Bâtiment: plan **Business**, construction on |
| `http://localhost:3100/login` | `administrator@beta.test` | Beta Services: plan **Starter** + a few modules switched on by the platform |
| `http://localhost:3100/login` | `manager@alpha.test`, `standard_user@alpha.test` | other Alpha roles (no Modules page) |
| `http://localhost:3100/workspace-setup` | bootstrap code **`test-bootstrap-code`** | create a brand-new company (check 9) |

Gamma is a suspended company (its users cannot sign in). Delta Chantiers has no licence yet ("legacy": it keeps its
old switches; check 11).

## 3. Words used on the screens
- **Plan**: a package of modules with limits (Starter 3 users / 5 GB, Pro 10 / 25 GB, Business 30 / 100 GB).
- **Add-on**: one extra module sold on top of a plan.
- **Override**: the platform switches one module on or off for one company (a reason is required).
- **Hidden**: the company chose to remove a module from its menus. Its pages and data still work.
- **Disabled**: the company has no right to the module: menus hide it and its screens say "not available".
- **Template**: a ready-made setup for an industry (words, custom fields, workflows, units, dashboard widgets).

## 4. Checks (tick each line; note the result next to it)

**Super Admin: catalogue, plans, subscriptions** (log in as Super Admin)
1. [ ] Sidebar shows **Modules, Plans, Subscriptions, Templates**. Open **Modules**: the table lists every module with
   category, visibility, prices (e.g. "€ 29,00" in French, "€29.00" in English) and the number of companies using it.
   Edit one module, change its monthly price to `19,90` (French keyboard style) → Save → the table shows € 19,90.
   Core modules (Clients, Quotes…) cannot change category.
2. [ ] **Plans**: three plan cards. Click **New plan**, name it "Pro test", tick **Construction** → **Business
   Center** gets ticked by itself with a short explanation. Save. The new card appears. **Duplicate** another plan
   works too.
3. [ ] **Subscriptions**: KPIs at the top (companies per status, trials ending within 7 days, overdue, estimated
   monthly revenue labelled "estimated"), filters (status, plan, expiring in 7/30 days, search), usage bars, **Export
   CSV** downloads a file. Click a row → the company page.
4. [ ] Company page of **Beta**: the **Licence** card is above the old switches. Change the plan to "Pro test" →
   **Save** → a confirm window lists the modules Beta **gains / loses** and the limit changes → **Confirm**. Below:
   **Effective modules** with a reason chip per module; the old switches are inside a closed "Legacy flags (read
   only)" section and cannot be changed.
5. [ ] On Beta's Licence card, set **Construction → Force off** with a reason → Save → Confirm. Log in as
   `administrator@beta.test` (private window): no Construction menu; opening `/construction` shows "not available".
   Back as Super Admin: **Default** → Beta sees Construction again after a reload.

**Company administrator: Settings → Modules** (log in as `administrator@alpha.test`)
6. [ ] Settings → **Modules**: "Your plan" (name, status, dates, users x / y and storage x / y GB bars), "Active
   modules" (cards with a source badge: Included in plan / Add-on / Enabled by ROBY), "Discover more modules".
7. [ ] Switch **Show in menu** off for **Expenses** → the Expenses entry disappears from the left menu (and from the
   Settings sub-menu). Type `http://localhost:3100/expenses` in the address bar: the page still opens with its data.
   Switch it back on → the menu entry returns. The info tooltip says hiding only removes it from menus.
8. [ ] In "Discover more modules", **Request this module** on any card → write a message → Send → a confirmation
   appears. As Super Admin: the **Modules** menu entry shows a small blue count, and **Module requests** on the
   Modules page lists the request (company, module, who, message, date). "Open company" opens that company.

**New company with an industry** (private window, no login)
9. [ ] Open `/workspace-setup`. Step 1 **"Your business"** shows industry cards (Construction, …) and "Other / skip".
   Use the keyboard: arrows move, Space or Enter select. Choose **Construction** → Continue → fill the form with the
   bootstrap code `test-bootstrap-code` → finish onboarding. The menu says **"Job sites"** (English) / **"Chantiers"**
   (French) instead of Projects, and Settings → Custom fields already contains the construction fields. On a phone the
   cards stay in 2 columns.

**Templates** (Super Admin)
10. [ ] **Templates** → **Duplicate** "Construction" as "Renovation". In the editor tabs (General, Terminology,
    Custom fields, Workflows, Units, Dashboard widgets, Modules) change the word "Chantier" to "Rénovation" in
    Terminology, reorder two dashboard widgets (drag, or the up/down buttons), **Save**, then **Publish**.
    As `administrator@beta.test`: Settings → Modules → **Industry template** → choose Renovation → **Preview** lists
    what will be created / skipped / in conflict → **Apply**. Beta's menu now says "Rénovations" (French). Nothing
    Beta already had was changed or deleted.

**Licence states** (Super Admin, then the company)
11. [ ] Delta (`administrator@delta.test`) has no licence: everything works exactly as before M09.
12. [ ] On Beta's Licence card set status **Trial** with trial end = **yesterday** → Save/Confirm. Then in the
    Terminal run (a second window, server still running):
    `curl -s -X POST -H "Authorization: Bearer test-cron-secret" http://localhost:3100/api/cron/licences`
    As `administrator@beta.test`: an orange banner "Payment overdue, access ends on …" with **Contact us**. Dismiss
    it → it stays away for the rest of the day.
13. [ ] Set Beta's status **Suspended** → Beta's users are signed out and see "Your account is suspended". Set it
    back to **Active** → they can sign in again.
14. [ ] **User limit**: as Super Admin put the company you created in check 9 on plan **Starter** (3 users). As its
    administrator invite users until there are 3 (pending invitations count) → the next invitation is refused with a
    clear message. Adding "extra users: 1" on its Licence card allows one more. (Alpha and Beta have 1,000 extra
    users on purpose, so they never hit the limit.)

**Phone and language** (any page above on a phone, or the browser's phone view)
15. [ ] No sideways scrolling at 360 px; tables become cards; buttons are easy to tap; dialogs close with the X and
    return to where you were. Switch the language (avatar menu): every M09 screen is fully in French / English.

## 5. Optional: staging (M09 §8, ONLY with the project owner's go-ahead)
The data migration (old switches → licences) is prepared and was dry-run on test data with 0 differences
(`handoffs/M09-migration-dry-run/README.md`). On staging, after a backup: dry run → apply with the four pilot
companies → `npm run verify:subscriptions` → every existing company still sees exactly the same menus. Never on
production without the owner's explicit authorisation.

## 6. What to report
For every failed line: the check number, the login, the device (phone model + browser, or desktop browser), the
language, what you expected, what you saw, the page address and a screenshot. Send them to the developer.

**Known limitations (not bugs, no need to report):**
- Payments are manual in M09: prices are shown and stored, but nobody is charged. Self-service payment is M11.
- "Contact us" in the banner opens Settings → Modules (M11 turns it into "Manage billing").
- After a licence ends, the company can still **export** its data (Exports) while its other paid screens say "not
  available" (M09-D22, by design).
- A module change can take up to a few seconds to show on another open browser; a reload shows it at once.

## 7. What automation already proves (no need to test by hand)
- The entitlement rules (plan, add-on, override, dependency, visibility, retired, trial / overdue / grace / cancelled /
  suspended dates) with 100 % branch coverage, every legacy switch combination (24,576) — `tests/unit/modules/*`.
- The migration (dry run, apply, verify, rollback) on the full test data with 0 differences; the cache and its
  invalidation; the licence cron chain; template apply all-or-nothing — `tests/integration/{modules,migrations,templates}/*`.
- Every new API (Super Admin, company, public, cron), user and storage limits, hidden ≠ disabled, exports kept —
  `tests/api/m09/*`; security (CRM cookies refused on every admin route, no other company's licence or template,
  restricted modules never leak, suspended companies refused, cron secret) — `tests/security/m09-*`.
- Journeys 1–8 of M09 §7 on three browsers in English and French — `tests/e2e/m09/*`; accessibility of every M09
  screen (0 serious issues, keyboard, focus return, 360 px) — `tests/a11y/m09-*`; speed with 1,000 subscribed
  companies — `tests/perf/baseline-m09.json`.
