# ROBY HUB: user guide (English)

Version 1.0 (M10 release, December 2026). French version: [guide-fr.md](guide-fr.md).

This guide has one page per role. Read "Before you start" first, then only your own page. Button and menu names are
written **in bold** exactly as they appear on screen in English. Switch the app to French to get the French names (see
[guide-fr.md](guide-fr.md)).

## Before you start (everyone)

### Which page is mine?

| Your job | Role in ROBY HUB (Settings → Users) | Your page |
|---|---|---|
| Manager / project manager / estimator | **Manager** | [Manager](#1-manager) |
| Site supervisor (chef de chantier) | **Technician**, named as the project's supervisor | [Supervisor](#2-supervisor) |
| Worker on site | **Technician** | [Worker](#3-worker) |
| Office assistant / secretary | **Secretary** | [Secretary](#4-secretary) |
| Company owner / IT contact | **Admin** | [Administrator](#5-administrator) |

Supervisors and workers have the same role (Technician). What makes you a supervisor is that the manager picks you
in the project's **Project manager** field (shown as "Supervisor" on **My day**) or plans you as supervisor on a site. Technicians only see the projects they work on and
never see prices or amounts.

### Menu names can differ in your company

Your company may use an industry template that renames some menus. With the **Construction** template:

| Standard name | Name with the Construction template |
|---|---|
| **Projects** | **Job sites** |
| **Tasks** | **Work orders** |
| **Clients** | **Clients** (French: "Maîtres d'ouvrage") |

The administrator can also hide modules from the menu. If you cannot find a menu, ask your administrator.

### Log in

1. Open the ROBY HUB address your company gave you. You arrive on the login page (`/login`).
2. Type your **Email Address** and **Password**, then click **Login**.
3. Forgot your password? Click **Forgot password?** and follow the email.
4. First time? You received an invitation email. Open the link in it (or click **Accept Invitation** on the login
   page) and choose your password.
5. After 5 wrong passwords in a row the account is locked for 15 minutes. Wait, or use **Forgot password?**.

Where you land: technicians land on **My day** (`/field`); the others on their first available page (often
**Dashboard**).

### Change the language

Click the **FR** button (or **EN** when the app is in French) in the top bar. The whole app switches at once.

### Notifications

The bell in the top bar shows your notifications (new task, approval needed, delivery received, signature received…).
Click one to open the related page.

### On your phone: install the app and turn on notifications

Field staff should do this on the first day.

1. Open ROBY HUB in the phone's browser (Chrome on Android, Safari on iPhone) and log in.
2. Install the app:
   - Android: on **My day**, tap **Install ROBY HUB**.
   - iPhone: tap **Share**, then **Add to Home Screen**.
3. Open ROBY HUB from the new icon on your home screen (on iPhone notifications only work from the installed icon).
4. On **My day**, tap **Enable notifications** and allow them when the phone asks. The card then says
   "Notifications are on for this device."
5. If it says "Notifications are blocked", allow notifications for the site in the browser settings, then reload.

### The full workflow in one view

| Step | Who | Where |
|---|---|---|
| 1. Import the tender (bill of quantities) | Manager | **Tenders** → **Import a tender** |
| 2. Check the lines and create the quote | Manager | **Tenders** → **Review** → **Validate and create quote** |
| 3. Price the quote, send it for signature | Manager | **Quotes** → the quote → **Send for signing** |
| 4. Customer signs online | Customer | link in the email |
| 5. Create the project from the signed quote | Manager | the quote → **Create project** |
| 6. Plan the team | Manager | **Planning** |
| 7. Order materials | Manager | project → **Materials**, then **Purchase orders** |
| 8. Daily work: checklist, photos, progress | Supervisor, workers | **My day**, project → **Progress** / **Photos** |
| 9. Extra work → amendment signed by the customer | Supervisor reports, manager prices and sends | project → **Amendments** |
| 10. Advance, progress and final invoices | Manager | project → **Billing** |
| 11. Completion report signed on site | Supervisor (or manager) | project → **Completion** |

---

## 1. Manager

You run the projects from the first tender to the last invoice. You see all projects and all amounts.

**Your menu:** **Dashboard**, **Construction** (dashboard of all sites), **Projects**, **Tasks**, **Calendar**,
**Documents**, **Clients**, **Suppliers**, **Products & Services**, **Tenders**, **Planning**, **Absences**,
**Quotes**, **Invoices**, **Tickets**, **Expenses**, **Exports**, **Notes**, and in the **Construction** group:
**Materials**, **Purchase orders**.

### Start of the day

Open **Construction** (`/construction`): active and upcoming projects, progress bars, alerts (**Delays**,
**Materials**), team assigned, people **Absent today**, and the money row (contract, completed, invoiced, remaining
to invoice). Use **Filters** to narrow by status, supervisor or client. Click a project to open it.

### From tender to signed quote

1. **Tenders** → **Import a tender**. Give a **Title**, optionally a **Client**, drop the file (PDF, Word, Excel, CSV,
   photo; 30 MB max) and click **Import**. The extraction runs in the background.
2. When the tender is ready, click **Review**. The **Original** is on one side, the extracted **Lines** on the other.
   Fix numbers, descriptions, units and quantities; use **Show only lines with issues** to go faster. Changes save
   on their own ("All changes saved").
3. Click **Validate and create quote**, then **Create the quote**. The quote is created as a draft with the same
   lines in the same order.
4. Click **Open the quote**, fill in the unit prices and save. Totals and VAT are computed for you.
5. Click **Send for signing**, check the client email, subject and message, then **Send to client**. The customer
   receives a link, reads the quote and signs online. The quote becomes accepted and you get a notification.

### Create the project

1. Open the accepted quote (**Quotes** → the quote) and click **Create project**.
2. Check **Project name**, **Starting status** and **Site address** (prefilled from the client). Optionally tick
   "Add the catalogue products of the quote to the materials plan". Click **Create project**.
3. The project opens with its **Work items** taken from the quote. Nothing is typed twice.
4. Click **Edit**: the **Project manager** field is the site supervisor (shown as "Supervisor" on **My day**); add
   the **Team** and the **Start date**. People in the team can see the project.

### Plan the team

1. **Planning** → choose **Day**, **Week** or **Month**.
2. Next to a person, click the person icon ("Assign … to a site"), choose the site, days and times, then **Plan**.
   You can also drag a person onto a site.
3. Absence requests: **Absences** → **Team requests** → **Approve** or **Refuse**.

### Materials and purchase orders

1. Project → **Materials** tab → **Add requirement** (what the site needs and by when). Stock is reserved
   automatically when available; a **Shortage** shows what is missing.
2. **Purchase orders** → **New purchase order** → **Create draft**, complete the lines, then
   **Submit for approval**. Another manager or an administrator clicks **Approve** (you cannot approve your own).
3. **Send to supplier** emails the order with its PDF.
4. When goods arrive: **Record delivery**, enter what was delivered per line (partial deliveries are fine).

### Follow the work

- Project → **Progress**: progress per work item, overall %, and money (contract, completed, not invoiced).
- Project → **Photos** and **History**: every photo with work item, user and time.
- Project → **Messages**: **New conversation**, internal or external (architect, client, supplier). External people
  only see what you share with them ("Share with external participants" on a photo).

### Extra work (amendments)

1. A supervisor reports extra work: you get a notification. Project → **Amendments** → **Open** the report.
2. Add the lines and their **Unit price excl. VAT (€)**. Changes to existing work items use the contract price.
3. **Send to the customer** → **Send**. The customer gets a secure link to accept (with signature) or refuse.
4. Once accepted, the contract total and the work items update. The original quote stays unchanged.
   **Download the signed PDF** keeps the proof.
5. You can also start one yourself: **New amendment** → **Create the draft**.

### Invoicing

1. Project → **Billing** → **New invoice**. Choose the type: **Advance (percentage)**, **Advance (fixed amount)**,
   **Progress invoice** (from the progress recorded since the last invoice) or **Final balance**.
2. Click **Next** and check the **Preview** (previously invoiced, this invoice, remaining to invoice afterwards).
   Nothing is issued yet.
3. Set the **Invoice date**, recipients, then **Issue only** or **Issue and send**.
4. An issued invoice cannot be changed. To correct it, use **Credit note** on that invoice.
5. **Invoicing schedule** → **Add a step** to plan the next invoices; ROBY proposes them on the planned date.
6. Payments: **Invoices** → **Add payment** on the invoice.

### Completion

Project → **Completion** → **Create the completion report** → check the completed work, photos and reservations →
**Sign on site** (the customer signs on the phone) or **Send for remote signature**. The signed PDF is archived in the
project (**Documents** tab) and appears in **Documents** for that client. Reservations: **Mark as resolved** when fixed.

---

## 2. Supervisor

You lead the site. You use the phone most of the time. You see your projects, never the prices.

**Your menu:** **My day**, **Construction**, **Projects**, **Tasks**, **Calendar**, **Documents**, **Planning**,
**Absences**, **Tickets**, and in the **Construction** group: **Materials**.

### Each morning

1. Open ROBY HUB from the home screen icon. **My day** shows today's sites with **Start** and **Departure** times,
   the address (tap to open the map), the **Instructions**, your tasks, your absences and your notifications.
2. Tap **Start the checklist**. Confirm each item; use **Add a note** or **Add photo** where useful. When all
   required items are confirmed, tap **Complete checklist**. The managers are notified.

### During the day

- **Photos:** project → **Photos** → **Add photos** → **Take a photo** (or **Choose files**). Choose the **Phase**
  (before / during / after), the **Category**, the **Work item (optional)** and a **Comment**, then **Upload**.
  To report a problem, use **Report a problem** and **Send report**.
- **Messages:** project → **Messages**: write to your team, or in an external conversation with the architect.
- **Materials:** project → **Materials** shows what is reserved, ordered and delivered. You are notified when a
  delivery is recorded.

### Record progress

1. Project → **Progress**. Tap a work item: **Record progress** opens.
2. Choose **Enter progress as** **%** or **Quantity**, type the value (or tap a **Quick values** button), add a
   **Note (optional)** or **Attach a photo**, then **Save**.
3. End of the day, faster: **End of day** → type the new % for each item that moved → **Save N items**.
4. You cannot go below what is already invoiced. More than the contract quantity is saved as an overrun: report it
   as extra work so the manager can price it.

### Extra work

Project → **Progress** or **Amendments** → **Report extra work**. Give a **Title**, describe the work, add photos and
optionally **Suggested lines (optional, no prices)**, then **Send the report**. The managers are notified; they price
it and send it to the customer.

### Completion report signed on site

1. When the work is finished: project → **Completion** → **Create the completion report** (or open the draft the
   manager prepared).
2. Tap **Sign on site** and hand the phone to the customer. They check the work, can **Add a reservation
   (optional)**, type the **Customer name**, sign in the box (turn the phone sideways for a bigger box) and tap
   **Confirm the signature**.
3. "Report signed" appears. The signed PDF is archived in the project and emailed to the customer.

### Absences

**Absences** → **Request an absence** → dates and type → **Send the request**. Your manager approves or refuses it;
you get a notification.

---

## 3. Worker

You work on site. Your phone shows your day. You never see prices.

**Your menu:** the same as the supervisor's. You mostly use **My day**, **Projects** (only your projects) and
**Absences**.

1. **Install the app and enable notifications** (see "Before you start"). You then get your site reminders.
2. **My day** each morning: site, **Start** time, address (tap to open the map), **Instructions**, supervisor
   (tap **Call** to phone them).
3. **Checklist:** if your supervisor asks you, tap **Start the checklist**, confirm each item, **Complete checklist**.
4. **Photos:** project → **Photos** → **Add photos** → **Take a photo** → choose the **Phase** → **Upload**.
5. **Progress:** if asked, project → **Progress** → tap your work item → enter % or quantity → **Save**.
6. **Problem or extra work:** project → **Progress** → **Report extra work**, with a photo → **Send the report**.
7. **Tasks:** **My tasks** on **My day**, or the **Tasks** menu. Tick a task when done.
8. **Absence:** **Absences** → **Request an absence** → **Send the request**.
9. **Offline:** if you see "You are offline. Changes can't be saved.", wait for the network and try again.

---

## 4. Secretary

You keep the office running: clients, suppliers, documents, expenses, the calendar. You can read quotes, invoices,
projects, tenders and orders, but not change prices or issue invoices.

**Your menu:** **Clients**, **Suppliers**, **Products & Services**, **Projects**, **Tasks**, **Calendar**,
**Documents**, **Tenders**, **Planning**, **Absences**, **Quotes**, **Invoices**, **Tickets**, **Expenses**, **Notes**,
and under **Construction**: **Materials**, **Purchase orders**.

1. **New client:** **Clients** → **Add Client** → fill in company, contact, billing email and address → save. The
   managers use it for quotes and projects.
2. **Suppliers:** **Suppliers** → add or update suppliers used in purchase orders.
3. **Documents:** **Documents** → **Upload a document** (link it to a project or a client). Use the client filter to
   find all documents of a customer, including signed completion reports.
4. **Calendar and tasks:** **Calendar** → **New appointment**; **Tasks** → type in "Add a task and press Enter".
5. **Expenses:** **Expenses** → add the receipt; uploaded receipts are read automatically and pre-filled for you.
6. **Follow quotes and invoices:** **Quotes** and **Invoices** show the status (sent, signed, paid, overdue). Ask a
   manager to send, convert or correct one.
7. **Purchase orders:** **Purchase orders** shows each order's status and deliveries (read only).
8. **Your absences:** **Absences** → **Request an absence** → **Send the request**.

---

## 5. Administrator

You set up the company and its users. You can do everything a manager does (see the [Manager](#1-manager) page) plus
the settings below.

**Your extra menu:** **Settings** (only administrators can open it) and **Company profile**.

### Users

1. **Settings** → **Users** → **Invite User**: email, name and role (**Admin**, **Manager**, **Standard user**,
   **Secretary**, **Technician**, **Read-only user**, **Accountant**) → **Send Invitation**. The person receives an
   email to choose a password.
2. Change a role or remove access from the same list. A removed user is logged out everywhere.
3. Fine-tune what each role may see and do: **Settings** → **Role Matrix** (when your plan includes advanced roles).
4. Hourly cost of technicians (used for profitability): in the **Users** list.

### Company setup

- **Company profile**: company details and logo printed on quotes and invoices.
- **Settings** → **Company defaults**: **Payments & VAT**, **Document texts**, **Email templates**.
- **Settings** → **Numbering**: number formats of quotes, invoices, amendments, credit notes, purchase orders.
- **Settings** → **Custom fields** and **Workflows**: extra fields and approval steps.
- **Settings** → **Reminders**: payment reminders of unpaid invoices.
- **Settings** → **Reminders (sites)** and **Checklists**: site reminders and the checklist templates used on
  **My day**.
- **Settings** → **Payments**: online card payments (Stripe).

### Modules, licence and industry template

**Settings** → **Modules**: see what your plan includes, use **Show in menu** to hide modules your team does not use,
and **Request this module** → **Send request** to ask for more. The **Industry template** section applies a ready-made
setup (terminology, custom fields, workflows) with **Apply template**.

### Exports for the accountant

**Exports** (page "Accounting exports", also open to managers): download accounting data. The external accountant uses their own portal (**Accountant Portal**
on the login page).

### Good practice

- Give each person their own account; never share a login.
- Use the lowest role that does the job (Technician for field staff).
- When someone leaves, remove their access the same day.

---

## Appendix: platform operator (Super Admin)

Only for the ROBY HUB platform team, at `/admin` (separate login).

- **Companies**: list, status (active / suspended), modules, quotas, apply an industry template.
- **Modules**, **Plans**, **Subscriptions**, **Templates**: commercial catalogue, prices, licences, templates.
- Company page → **Data export** card → **Export company data** → optionally **Include files** → **Start export**.
  When the status is **Ready**, click **Download** (the link is valid 7 days). The ZIP contains personal data: store
  it securely and never email it.
- **Logs**: audit and connection logs.
