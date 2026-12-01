# Testing Guide: M03 Business Center (Projects, Tasks, Calendar, Documents, Sharing, Profitability)

Written for whoever runs the M03 manual QA (the developer locally, then Khaled on staging once M03 is deployed there).
Plan about 60 minutes. Every check below matches one line of the M03 manual QA checklist (`M03-business-center.md` §8).

> **Safety:** everything here runs on a throw-away in-memory database. Nothing real is touched, and all data is lost when you stop the app.

---

## 1. Start the app

1. Open a terminal in the repository folder.
2. Run `npm install` if you haven't since the last pull.
3. Run `PW_DEV=1 npx tsx tests/setup/test-server.ts`.
4. Wait for `[test-server] in-memory MongoDB ready and seeded`, then the Next.js "Ready" line. The first start takes 1–2 minutes, and the first visit to each page compiles it (a few seconds).
5. Open **http://localhost:3100** in Chrome.
6. **Emails** are not sent; they are captured. To read them, open **http://localhost:3100/api/__test__/outbox** (test server only, no login needed). The newest email is last.
7. **Reminders** are sent by a cron job every 15 minutes in production. Locally nothing runs it. You trigger it yourself (check 6 shows how) with the test secret `test-cron-secret`.
8. To stop, press `Ctrl+C`. To start again from clean data, run step 3 again.

**Language:** the header has a language button (it shows **FR** while the UI is English, and **EN** while it is French). The choice is saved per user.

## 2. Logins (seeded by `scripts/seed-test.ts`)

| Who | Where | Email | Password |
|---|---|---|---|
| CRM users, company **Alpha Bâtiment** | http://localhost:3100/login | `<role>@alpha.test` | `Test1234!` |
| CRM users, company **Beta Services** | http://localhost:3100/login | `<role>@beta.test` | `Test1234!` |
| Super admin | http://localhost:3100/admin/login | `admin@roby.test` | `Admin1234!` |

- `<role>` is one of `administrator`, `manager`, `standard_user`, `secretary`, `technician`, `read_only`.
- **What M03 already seeded in Alpha (and Beta):**
  - **Projects:**
    - `PRJ-2026-001`, *in progress*: client "Alpha Bâtiment Client 3", manager = the manager, team = technician + standard user, budget 25 000 €. The accepted quote, the paid invoice and one expense are linked.
    - `PRJ-2026-002`: *draft*.
    - `PRJ-2026-003`: *completed*.
  - **Tasks:** one *overdue* task and one *due today* for the technician, on PRJ-2026-001.
  - **Calendar:** an appointment tomorrow 09:00 (administrator + technician), a site visit in 3 days, an all-day meeting in 5 days.
  - **Documents:** "Site plan" (2 versions) on PRJ-2026-001, plus one active share link.
  - **Hourly costs:** technician 45 €/h, manager 60 €/h, standard user none. A few hours are already logged on PRJ-2026-001.
- **Tip:** use a private window for the second user so you don't have to log out each time.

---

## 3. Checks (tick each one)

### ✅ 1. Create a project for a client with a manager, 2 team members and a budget; number PRJ-2026-…

1. Log in as `manager@alpha.test`. In the sidebar, click **Projects**.
   - Expected: the 3 seeded projects are listed.
2. Click **New project**. Fill:
   - **Name** `QA site M03`;
   - **Client**: type `Client 1` and pick "Alpha Bâtiment Client 1";
   - **Start** = today, **End** = in one month;
   - **Project manager** = the manager;
   - **Team**: tick the technician and the standard user;
   - **Budget (excl. VAT, €)** `15000`, **Budget (hours)** `120`.
3. Click **Create project**.
   - Expected: you land on the project page. The title is **QA site M03** with the status *Draft*. Under it: **PRJ-2026-004 · Alpha Bâtiment Client 1** (the next free number after the 3 seeded ones).
4. Open the **Overview** tab.
   - Expected: the manager and the 2 team members are listed, and the site address has an "Open in Maps" link (if you filled one).

### ✅ 2. Link a quote, an invoice and an expense of that client; another client's quote is refused

1. On **QA site M03**, open the **Links** tab → **Link existing**.
   - Expected: the dialog says that only records of "Alpha Bâtiment Client 1" not linked elsewhere are listed.
2. Link one **quote** and one **invoice** of Client 1.
   - If Client 1 has none: in another tab create a quote for Client 1 (Quotes → New quote), then come back. To get an invoice, convert that quote.
3. Link one **expense**. Expenses → New expense lets you create one first; pick Client 1 or no client.
   - Expected: each linked record appears under its section, and the toast "… linked to the project." is shown.
4. Refused case: the dialog never lists another client's quotes. To prove the server refuses too, open DevTools → Console and run the command below. Replace `<projectId>` with the id in the address bar, and `<otherQuoteId>` with the id of a quote of Client 2 (open it from Quotes; the id is in its URL).
   ```js
   await (await fetch('/api/projects/<projectId>/links', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({type:'quote', id:'<otherQuoteId>'})})).json()
   ```
   - Expected: `success: false`, and the message key `projects.linkOtherClient` ("This record belongs to another client."). Nothing is added to the Links tab.

### ✅ 3. Technician: only their projects, no amounts and no Finance tab

1. In a private window, log in as `technician@alpha.test` → **Projects**.
   - Expected: only the projects where the technician is in the team (PRJ-2026-001 and your PRJ-2026-004). There is no **Budget** column.
2. Open PRJ-2026-001.
   - Expected: there is no **Finance** tab. No amount (no "€") appears anywhere on the page, including Overview, Links and Time.
3. Open **http://localhost:3100/profitability** directly.
   - Expected: you are sent away (no access).

### ✅ 4. Tasks: quick add, assign, delegate, comment, bell; overdue in red with "Overdue / En retard"

1. As the **manager**: **Tasks** → type `Call the tiler` in **Add a task and press Enter**, then press Enter.
   - Expected: the toast "Task created." The task appears under **My tasks**.
2. Click the task to open its panel:
   1. Set **Due date** = yesterday and **Assignee** = the technician, then click **Save**.
   2. Add the comment `Please confirm the date` and send it.
3. As the **technician** (private window), click the bell.
   - Expected: "Task assigned to you" and "New comment on a task".
4. Open **Tasks**.
   - Expected: the task is in the **Overdue** group, with a red "Overdue · <date>" badge.
5. Switch the UI to **FR**.
   - Expected: the same badge reads "En retard · <date>".
6. Back in EN: open the task → **Delegate** → **New assignee** = the standard user, **Note** `Can you take it?` → **Delegate**.
   - Expected: the toast "Task delegated to …". The panel closes, because the technician no longer sees the task.
7. As `standard_user@alpha.test`, click the bell.
   - Expected: "Task delegated to you". The task is under **My tasks** → Overdue.

### ✅ 5. Supervision view (manager): numbers per person look right

1. As the **manager**: **Tasks** → **Supervision**.
   - Expected: one row per person with Open / In progress / Blocked / Overdue / Due today / Done in period. The technician shows at least 1 overdue (the seeded task), and the standard user at least 1 (the delegated one).
   - The **Overdue** list below the table names those tasks.
2. Switch **This week** / **This month**.
   - Expected: the "done in period" numbers change accordingly.
3. Click the standard user.
   - Expected: **All tasks**, filtered "Assigned to <name>", with the delegated task.

### ✅ 6. Calendar: quote expiry, invoice due, supplier payment, follow-up; 15-minute email reminder

1. As `administrator@alpha.test`: **Calendar**, **Month** view. Use **Next period** to go to **December 2026**.
   - Expected: chips "Quote DEV-2026-… expires" (the sent quote) and "Invoice FAC-2026-… due" (the issued invoice), next to the seeded appointments.
2. Supplier payment:
   1. In another tab create an **expense** with a supplier, **Payment status** = unpaid and a **due date** this month.
   2. Back in the Calendar, reload.
   - Expected: a "Supplier payment due: <supplier>" chip on that day.
3. Follow-up: on a client page, add an interaction with a **follow-up date** this month. Reload the Calendar.
   - Expected: a "Follow-up: <title>" chip.
4. Click a quote/invoice chip.
   - Expected: it opens that quote/invoice.
5. Source chips at the top (Appointments, Quotes, Invoices, Tasks, Supplier payments, Follow-ups, Projects): untick one.
   - Expected: its items disappear.
6. Email reminder:
   1. Click **New appointment**.
   2. Set **Title** `QA reminder`, **Start** = today, about 10 minutes from now, **End** = 30 minutes later.
   3. Under **Reminders**, keep or add a reminder **15 minutes before**, ticking **By email** and **In the app**.
   4. Click **Create appointment**.
   5. Run the reminder cron yourself in a terminal:
      ```bash
      curl -s -H "Authorization: Bearer test-cron-secret" http://localhost:3100/api/cron/calendar-reminders
      ```
   - Expected: the JSON shows `"emails": 1` (or more). **http://localhost:3100/api/__test__/outbox** has a new email "Reminder: QA reminder…". The bell shows a "Calendar reminder" entry.
   - Running the curl again sends nothing new (`"emails": 0`).

### ✅ 7. Subscribe to the ICS link in Google Calendar or Outlook; revoke stops the feed

Google and Outlook cannot reach `localhost`, so locally you check the feed itself. On staging (public URL), do the real subscription.

1. **Calendar** → **Subscribe in Google / Outlook** → **Create my calendar link**.
   - Expected: the link is shown once, with **Copy**, the Google steps ("From URL") and the Outlook steps ("Subscribe from web"), and the read-only warning.
2. Paste the link into a new browser tab.
   - Expected: a `roby-calendar.ics` file downloads (or shows as text). It starts with `BEGIN:VCALENDAR` and contains `SUMMARY:` lines for your appointments and deadlines.
3. **Staging only:** add the link in Google Calendar (Other calendars → + → From URL) or Outlook web (Add calendar → Subscribe from web).
   - Expected: the events appear (Google can take several hours to refresh).
4. Back in the dialog, click **Revoke the link**, then open the copied link again.
   - Expected: "Not found" (404). On staging, Google stops updating that calendar.

### ✅ 8. Documents: upload a PDF, upload v2 with a note, download v1; history shows who and when

1. As the **administrator**: **Documents** → **Upload a document** → choose (or drag) any PDF.
2. Set **Name** `QA contract`, **Category** "Contract", link it to **QA site M03** if offered, then click **Upload**.
   - Expected: the progress bar, then "Document uploaded." The row shows version 1, by you, now.
3. Open the document → **Upload a new version** → pick another PDF, **Note (what changed?)** `Signed version` → **Upload**.
   - Expected: "Version 2 uploaded."
4. Open **Versions**.
   - Expected: v2 on top with your name, date, size and the note "Signed version", then v1 below.
5. Click **Download** on **v1**.
   - Expected: the first PDF downloads.
6. The seeded "Site plan" shows the same history: v1 by the administrator, v2 by the manager ("Updated dimensions").

### ✅ 9. Share a quote PDF on a phone: WhatsApp, opens without login, expires, revoke works

Best done on a real phone on the same Wi-Fi as staging. Locally, use Chrome's device toolbar instead; the native Share sheet only exists on real phones.

1. As the **administrator**, open a quote → **Share link**. Choose **Link expires after** = **24 hours** → **Create link**.
   - Expected: the "Secure link" box with **Copy**, **Share…** (phones) and **Open WhatsApp**.
2. On a phone, tap **Share…** and choose WhatsApp.
   - Expected: WhatsApp opens with the link. Elsewhere, **Open WhatsApp** opens `wa.me` with the text.
3. Open the link in a private window (not logged in).
   - Expected: the public page "Shared file" with the company name, the file name, the expiry date, and **Download**. The PDF downloads.
4. Expiry:
   1. Create another link with **Custom** = `1` hour.
   2. The list "Links already created" shows **Expires on <date + 1 h>**.
   3. After that time, the link shows the "unavailable" page. You can come back later, or trust the automated expiry test.
5. Click **Revoke** on the first link, then reload the private window.
   - Expected: the public page says the link is no longer available.
6. **Send by email:** create a link, add a recipient (your address) → **Send**.
   - Expected: "Email sent to 1 recipient(s)." An email with the link is in the outbox.

### ✅ 10. Time: 7.5 h on a project; hourly cost in settings; Finance tab shows labour cost and margin

1. As the **administrator**, open **Settings → Users**.
   - Expected: an **Hourly cost** column.
2. Set your own hourly cost to `50` and click **Save**.
   - Expected: "Hourly cost saved."
3. Open **QA site M03** → **Time** tab. In **My week**, type `7,5` (or `7.5`) in today's cell → **Save hours**.
   - Expected: "Hours saved." The week total shows 7.5 h, and the entry is listed below.
4. Open the **Finance** tab.
   - Expected:
     - **Total cost** includes labour of **375,00 €** (7.5 × 50).
     - **Margin** and **Margin %** are shown; "Estimated" appears if only quotes, not invoices, are linked.
     - "Labour per person" lists you with 7.5 h.
5. **Projects → Profitability**: group by **Client**, then by **Month**.
   - Expected: Client 1 / this month shows the same labour cost. **Export CSV** downloads a file that opens in Excel.
6. Catalogue: open an item → **Cost price (excl. VAT)** `6` with a sale price of `10`.
   - Expected: the form previews a 40 % margin, and the list shows a **Margin %** column.
7. Log in as the secretary, then open the catalogue.
   - Expected: no cost price and no margin anywhere.

### ✅ 11. Everything readable and usable at 360 px

1. In Chrome, open DevTools (`F12`) → device toolbar (`Ctrl/Cmd + Shift + M`) → **Responsive**, width **360**, height 780. Reload.
2. Open each page:
   - **Projects** (cards, the **Filters** drawer);
   - a project with each tab (the tab bar scrolls inside itself);
   - **Tasks** (quick add, Supervision as cards);
   - **Calendar** (Agenda is the default on a phone; buttons are big enough to tap);
   - **Documents** (cards, upload drawer);
   - the public share page;
   - **Profitability** (cards).
   - Expected: no horizontal scrolling on any page, everything readable and tappable.

---

## 4. What the automated suites already prove (for reference)

- **Unit:** 1036. **Integration:** 455.
- **API + security + E2E (desktop, Pixel 7, iPhone 14):** 1323 passed / 16 skipped. The skips are 3× KI-003, desktop-only flows that save shared settings or per-user tokens, and 1 mobile-only check.
- **Accessibility:** 70 passed (axe 0 serious/critical on every Business Center page and tab at 1440 px and 360 px; keyboard: calendar buttons, task quick add → detail → comment → Escape, project form).
- **Performance:** 19/19 within budget on the perf dataset (300 projects, 20k tasks, 5k appointments, 3k documents, 30k time entries).
- The E2E suite already runs most of the flows above, including the reminder cron, share-link revoke and the technician's "no €" check. The manual pass checks what automation can't judge: wording, French texts, the real Google/Outlook subscription, WhatsApp on a phone, and comfort on a real phone.

## 5. Reporting

For each check write ✅ or ❌. For ❌, add what you did, what you saw, and a screenshot. Paste the list into `HANDOFF-M03.md` §8 (or send it to the developer).
