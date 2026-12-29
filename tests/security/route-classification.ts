/**
 * Every API route MUST be classified here. tests/unit/security/route-classification.test.ts fails
 * when a route is missing or when a classified URL no longer exists, which forces every new
 * route to be consciously classified (01-TESTING-STRATEGY.md §4.4).
 *
 * Classes:
 *  company       authenticated CRM route on company data (must use authorizeCompanyRoute from M01 on)
 *  company-self  the caller's own data (profile, own session, own preferences): authorizeSelfRoute (M05)
 *  admin         Super Admin (admin-token cookie, app/api/admin/*)
 *  accountant    external accountant portal (accountant-token cookie)
 *  public-token  public, authorised by a token in the URL/body (sign, pay, invitation)
 *  public        no auth (login, password reset, health)
 *  cron          CRON_SECRET protected
 *  webhook       signature or shared-secret protected machine-to-machine endpoint
 *  test-only     /api/__test__/*: 404 unless NODE_ENV=test or ENABLE_TEST_ROUTES=1
 */
import type { HttpMethod } from "./route-manifest";

export type RouteClass =
  | "company"
  | "company-self"
  | "admin"
  | "accountant"
  | "public-token"
  | "public"
  | "cron"
  | "webhook"
  | "test-only";

export const ROUTE_CLASSIFICATION: Record<string, RouteClass> = {
  // ── test-only ───────────────────────────────────────────────────────────
  "/api/__test__/outbox": "test-only",
  "/api/__test__/storage/[...key]": "test-only",
  // M05-D17: in-process push outbox (PUSH_TRANSPORT=memory).
  "/api/__test__/push-outbox": "test-only",

  // ── public: CRM auth (app/api/(auth)) ──────────────────────────────────
  // M05/deploy: liveness + MongoDB ping for load balancers / Docker / PM2 (no data).
  "/api/health": "public",
  "/api/login": "public",
  "/api/signup": "public",
  "/api/forgot": "public",
  "/api/reset": "public",
  "/api/verify-otp": "public",
  "/api/workspace-setup": "public",
  "/api/hello": "public",
  // Stub that returns 501 without touching data or auth (app/api/stripe/deposit/route.ts).
  "/api/stripe/deposit": "public",

  // ── company-self: the caller's own session / profile ───────────────────
  "/api/me": "company-self",
  "/api/me/events": "company-self",
  // The companies of the signed-in account (session cookie → account → its own memberships only, lib/session.ts).
  "/api/workspaces": "company-self",
  "/api/workspaces/switch": "company-self",
  // Joins an invitation waiting for the signed-in account (its session proves the account; the row's email must match).
  "/api/workspaces/join": "company-self",
  "/api/change-password": "company-self",
  "/api/logout": "company-self",
  "/api/onboarding/guide": "company-self",

  // ── public-token ───────────────────────────────────────────────────────
  "/api/sign/[token]": "public-token",
  "/api/sign/[token]/pdf": "public-token",
  "/api/calendar/ics/[token]": "public-token",
  // M03/B5: public share links (company resolved from the token record)
  "/api/share/[token]": "public-token",
  "/api/share/[token]/download": "public-token",
  "/api/sign/[token]/reply": "public-token",
  "/api/pay/[token]": "public-token",
  "/api/pay/[token]/confirm": "public-token",
  // Garage portal (automotive requirements §18): customer and insurer / expert magic links.
  "/api/portal/[token]": "public-token",
  "/api/portal/[token]/amendments/[amendmentId]": "public-token",
  "/api/portal/[token]/files/[kind]/[fileId]": "public-token",
  "/api/invitations/accept": "public-token",
  "/api/invitations/lookup": "public-token",

  // ── cron / webhook ─────────────────────────────────────────────────────
  "/api/cron/reminders": "cron",
  "/api/cron/calendar-reminders": "cron",
  // M05/B5: site reminder dispatcher (every 5 minutes).
  "/api/cron/construction-reminders": "cron",
  "/api/stripe/webhook": "webhook",
  "/api/expenses/email-ingest": "webhook",

  // ── admin ──────────────────────────────────────────────────────────────
  "/api/admin/login": "public",
  "/api/admin/forgot": "public",
  "/api/admin/reset": "public",
  "/api/admin/logout": "admin",
  "/api/admin/me": "admin",
  "/api/admin/audit-logs": "admin",
  "/api/admin/companies": "admin",
  "/api/admin/companies/[id]": "admin",
  "/api/admin/connection-logs": "admin",
  "/api/admin/sidebar/badges": "admin",
  "/api/admin/stats": "admin",
  "/api/admin/users": "admin",

  // ── accountant portal ──────────────────────────────────────────────────
  "/api/accountant/auth/login": "public",
  "/api/accountant/auth/forgot": "public",
  "/api/accountant/auth/reset": "public",
  "/api/accountant/auth/logout": "accountant",
  "/api/accountant/auth/me": "accountant",
  "/api/accountant/dashboard": "accountant",
  "/api/accountant/exports/accounting-rows": "accountant",
  "/api/accountant/exports/general-ledger": "accountant",
  "/api/accountant/exports/vat-summary": "accountant",
  "/api/accountant/lookups": "accountant",
  "/api/accountant/purchase-invoices": "accountant",
  "/api/accountant/purchase-invoices/[id]/processed": "accountant",
  "/api/accountant/purchase-invoices/attachments-zip": "accountant",
  "/api/accountant/purchase-invoices/attachments/[attachmentId]/file": "accountant",
  "/api/accountant/sales-invoices": "accountant",
  "/api/accountant/sales-invoices/[id]/pdf": "accountant",
  "/api/accountant/sales-invoices/[id]/processed": "accountant",
  "/api/accountant/sidebar/badges": "accountant",
  "/api/accountant/tickets": "accountant",
  "/api/accountant/tickets/[id]": "accountant",
  "/api/accountant/tickets/[id]/messages": "accountant",
  "/api/accountant/tickets/[id]/status": "accountant",
  "/api/accountant/tickets/attachments/[attachmentId]/file": "accountant",
  "/api/accountant/tickets/upload-presign": "accountant",

  // ── company ────────────────────────────────────────────────────────────
  "/api/activity": "company",
  "/api/activity/[id]": "company",
  "/api/activity/events": "company",
  "/api/activity/read-all": "company",
  "/api/catalogue": "company",
  "/api/catalogue/[id]": "company",
  "/api/catalogue/search": "company",
  "/api/catalogue/export": "company", // M02/B3 list export
  "/api/clients": "company",
  "/api/clients/options": "company",
  // Garage sector: customer vehicles and maintenance reminders (clients permissions).
  "/api/vehicles": "company",
  "/api/vehicles/[id]": "company",
  "/api/vehicles/[id]/reminders": "company",
  "/api/vehicles/[id]/reminders/[reminderId]": "company",
  "/api/vehicles/reminders": "company",
  "/api/vehicles/lookup": "company",
  "/api/vehicles/identify": "company",
  "/api/vehicles/maintenance-presets": "company",
  "/api/workshop/resources": "company",
  "/api/workshop/resources/[id]": "company",
  "/api/workshop/availability": "company",
  "/api/workshop/board": "company",
  "/api/workshop/orders": "company",
  "/api/claims": "company",
  "/api/tyres": "company",
  "/api/clients/[id]/fleet": "company",
  "/api/clients/[id]/portal": "company",
  "/api/clients/[id]/portal/[accessId]": "company",
  "/api/claims/[id]/portal": "company",
  "/api/claims/[id]/portal/[accessId]": "company",
  "/api/tyres/swap": "company",
  "/api/tyres/[id]": "company",
  "/api/tyres/[id]/actions": "company",
  "/api/tyres/[id]/storage-invoice": "company",
  "/api/claims/[id]": "company",
  "/api/claims/settings": "company",
  "/api/claims/[id]/status": "company",
  "/api/claims/[id]/decision": "company",
  "/api/claims/[id]/notes": "company",
  "/api/claims/[id]/documents": "company",
  "/api/claims/[id]/documents/[documentId]": "company",
  "/api/claims/[id]/documents/upload-url": "company",
  "/api/claims/[id]/emails": "company",
  "/api/claims/[id]/media": "company",
  "/api/claims/[id]/send": "company",
  "/api/claims/[id]/billing": "company",
  "/api/claims/[id]/invoices": "company",
  "/api/claims/[id]/invoices/preview": "company",
  "/api/clients/[id]": "company",
  "/api/clients/export": "company", // M02/B3 list export
  "/api/clients/import": "company", // client report 16 Dec 2026: contact import (clients:create)
  "/api/catalogue/import": "company", // client report 17 Dec 2026 (F1): catalogue import (catalogue:create)
  "/api/clients/[id]/attachments": "company",
  "/api/clients/[id]/attachments/[attachmentId]": "company",
  "/api/clients/[id]/attachments/[attachmentId]/file": "company",
  "/api/clients/[id]/interactions": "company",
  "/api/clients/[id]/interactions/[interactionId]": "company",
  "/api/clients/[id]/notes": "company",
  "/api/clients/[id]/overview": "company",
  "/api/contacts": "company",
  "/api/contacts/match": "company",
  "/api/cprofile": "company",
  "/api/cprofile/logo": "company",
  "/api/dashboard/activity": "company",
  "/api/dashboard/financial": "company",
  "/api/dashboard/followups": "company",
  "/api/dashboard/reminders": "company",
  "/api/dashboard/smart-actions": "company",
  "/api/dashboard/smart-alerts": "company",
  "/api/dashboard/stats": "company",
  "/api/dashboard/tickets/summary": "company",
  "/api/expenses": "company",
  "/api/expenses/[id]": "company",
  "/api/expenses/[id]/actions": "company",
  "/api/expenses/[id]/attachments": "company",
  "/api/expenses/attachments/[attachmentId]/file": "company",
  "/api/expenses/categories": "company",
  "/api/expenses/drafts": "company",
  "/api/expenses/lookups": "company",
  "/api/expenses/lookups/options": "company",
  "/api/expenses/upload-presign": "company",
  "/api/exports/accounting-rows": "company",
  "/api/exports/general-ledger": "company",
  "/api/exports/lookups": "company",
  "/api/exports/vat-summary": "company",
  "/api/exports/vat-summary/file": "company",
  "/api/invoices": "company",
  "/api/invoices/[id]": "company",
  "/api/invoices/export": "company", // M02/B3 list export
  "/api/invoices/[id]/payments": "company",
  "/api/invoices/[id]/paymentsDone": "company",
  "/api/invoices/[id]/pdf": "company",
  "/api/invoices/[id]/recurrence": "company",
  "/api/invoices/[id]/recurrence/generate": "company",
  "/api/invoices/[id]/reminders/legal-notice/pdf": "company",
  "/api/invoices/[id]/reminders/legal-recovery/eligibility": "company",
  "/api/invoices/[id]/reminders/legal-recovery/payment-order/pdf": "company",
  "/api/invoices/[id]/reminders/legal-recovery/recovery-file": "company",
  "/api/invoices/[id]/reminders/legal-recovery/sent-to-court": "company",
  "/api/invoices/[id]/reminders/logs": "company",
  "/api/invoices/[id]/reminders/pause": "company",
  "/api/invoices/[id]/reminders/resume": "company",
  "/api/invoices/[id]/reminders/send": "company",
  // Client report 18 Dec 2026 (I14): the reminder exactly as it will be sent (same access as the send route).
  "/api/invoices/[id]/reminders/preview": "company",
  "/api/invoices/[id]/reminders/skip": "company",
  "/api/invoices/[id]/send": "company",
  "/api/invoices/[id]/statement-template": "company",
  "/api/invoices/[id]/statement-template/fill": "company",
  "/api/invoices/[id]/issue": "company",
  "/api/invoices/credit-notes": "company",
  "/api/invoices/kpis": "company",
  "/api/invoices/next-number": "company",
  "/api/notes": "company",
  "/api/notes/[id]": "company",
  "/api/notifications": "company",
  "/api/notifications/[id]/read": "company",
  "/api/notifications/read-all": "company",
  "/api/quotes": "company",
  "/api/quotes/[id]": "company",
  "/api/quotes/export": "company", // M02/B3 list export
  "/api/quotes/[id]/acknowledge": "company",
  "/api/quotes/[id]/duplicate": "company",
  "/api/quotes/[id]/pdf": "company",
  "/api/quotes/[id]/reject-reply": "company",
  "/api/quotes/[id]/send": "company",
  "/api/quotes/[id]/status": "company",
  "/api/quotes/action-counts": "company",
  "/api/quotes/kpis": "company",
  "/api/quotes/next-number": "company",
  // M02/B2: custom field definitions
  "/api/custom-fields": "company",
  "/api/custom-fields/[id]": "company",
  "/api/custom-fields/[id]/archive": "company",
  "/api/custom-fields/[id]/restore": "company",
  "/api/custom-fields/reorder": "company",
  "/api/workflows": "company",
  "/api/workflows/[id]": "company",
  "/api/workflows/[id]/activate": "company",
  "/api/workflows/[id]/deactivate": "company",
  "/api/workflows/transition": "company",
  "/api/workflows/history": "company",
  // M02/B5–B7: company settings and workflows
  "/api/settings/numbering": "company",
  "/api/settings/company-defaults": "company",
  // Client report 27 Dec 2026: default notes that prefill a new quote / invoice / credit note.
  "/api/document-notes": "company",
  "/api/reminders/settings": "company",
  "/api/reminders/settings/reset": "company",
  "/api/settings/role-matrix": "company",
  "/api/settings/users": "company",
  "/api/sidebar/badges": "company",
  "/api/sidebar/mark-read": "company",
  "/api/stripe/checkout": "company",
  "/api/stripe/checkoutDone": "company",
  "/api/stripe/connect": "company",
  "/api/stripe/connect/callback": "company",
  "/api/stripe/connect/status": "company",
  "/api/suppliers": "company",
  "/api/suppliers/options": "company",
  "/api/suppliers/[id]": "company",
  "/api/suppliers/export": "company", // M02/B3 list export
  "/api/suppliers/[id]/notes": "company",
  "/api/suppliers/[id]/overview": "company",
  "/api/suppliers/[id]/interactions": "company",
  "/api/suppliers/[id]/interactions/[interactionId]": "company",
  "/api/tickets": "company",
  "/api/tickets/[id]": "company",
  "/api/tickets/[id]/messages": "company",
  "/api/tickets/[id]/read": "company",
  "/api/tickets/[id]/status": "company",
  "/api/tickets/attachments/[attachmentId]/file": "company",
  "/api/tickets/lookups": "company",
  "/api/tickets/upload-presign": "company",
  "/api/upload": "company",
  // M03/B1: Business Center projects
  "/api/projects": "company",
  "/api/projects/[id]": "company",
  "/api/projects/[id]/status": "company",
  "/api/projects/[id]/summary": "company",
  "/api/projects/[id]/links": "company",
  // M03/B2: tasks
  "/api/tasks": "company",
  "/api/tasks/supervision": "company",
  "/api/tasks/assignees": "company",
  "/api/tasks/[id]": "company",
  "/api/tasks/[id]/status": "company",
  "/api/tasks/[id]/delegate": "company",
  "/api/tasks/[id]/comments": "company",
  "/api/tasks/[id]/comments/[commentId]": "company",
  // M03/B3: calendar (the ICS feed is public-token, the reminder cron is cron, both above)
  "/api/calendar": "company",
  "/api/calendar/[id]": "company",
  "/api/calendar/[id]/repair-order": "company",
  "/api/calendar/feed-token": "company",
  // M03/B4: documents + project decision log
  "/api/document-categories": "company",
  "/api/document-categories/[id]": "company",
  "/api/documents": "company",
  "/api/documents/upload-url": "company",
  "/api/documents/[id]": "company",
  "/api/documents/[id]/versions": "company",
  "/api/documents/[id]/versions/[versionId]/download": "company",
  "/api/projects/[id]/decisions": "company",
  "/api/projects/[id]/decisions/[decisionId]": "company",
  // M03/B5: share links
  "/api/share-links": "company",
  "/api/share-links/[id]": "company",
  "/api/share-links/[id]/email": "company",
  // M03/B6: time entries, cost rates, profitability
  "/api/time-entries": "company",
  "/api/time-entries/[id]": "company",
  "/api/settings/users/[id]/cost-rate": "company",
  "/api/settings/users/[id]/price-visibility": "company",
  "/api/projects/[id]/profitability": "company",
  "/api/profitability": "company",
  // M04/B2: tenders (bills of quantities)
  "/api/tenders": "company",
  "/api/tenders/upload-presign": "company",
  "/api/tenders/duplicate": "company",
  "/api/tenders/signatories": "company",
  "/api/tenders/[id]": "company",
  "/api/tenders/[id]/status": "company",
  "/api/tenders/[id]/original": "company",
  "/api/tenders/[id]/retry": "company",
  // M04/B5: review (rows, reset-row) and validation → quote
  "/api/tenders/[id]/rows": "company",
  "/api/tenders/[id]/reset-row": "company",
  "/api/tenders/[id]/validate": "company",
  // Client spec 21 Dec 2026 §2 (AO): attachments and the answer status.
  "/api/tenders/[id]/attachments": "company",
  "/api/tenders/[id]/attachments/[attachmentId]": "company",
  "/api/tenders/[id]/response-status": "company",
  "/api/tenders/[id]/zones": "company",
  "/api/tenders/[id]/pricing": "company",
  "/api/tenders/[id]/priced-file": "company",
  "/api/tenders/[id]/offer-letter": "company",
  "/api/tenders/[id]/answer": "company",
  // M04/B6: accepted quote → project, work items
  "/api/quotes/[id]/create-project": "company",
  "/api/projects/[id]/work-items": "company",
  // M05/B1: planning + dated assignments (feature construction)
  "/api/planning": "company",
  // Universal Planning spec (18 Dec 2026): planner board, multi-resource bookings, conflict pre-check, teams,
  // Settings → Planning and the planning profile of a member.
  "/api/planning/board": "company",
  "/api/planning/bookings": "company",
  "/api/planning/bookings/[ref]": "company",
  "/api/planning/conflicts": "company",
  "/api/teams": "company",
  "/api/teams/[id]": "company",
  "/api/settings/planning": "company",
  "/api/settings/planning/people": "company",
  "/api/settings/users/[id]/planning-profile": "company",
  // Fleet & equipment (client request 18 Dec 2026).
  "/api/fleet": "company",
  "/api/fleet/[id]": "company",
  "/api/fleet/[id]/assignments": "company",
  "/api/fleet/[id]/documents": "company",
  "/api/fleet/[id]/documents/[documentId]": "company",
  "/api/fleet/[id]/documents/[documentId]/download": "company",
  "/api/fleet/[id]/documents/upload-url": "company",
  // Client report 29 Dec 2026: files missing from the storage.
  "/api/settings/files": "company",
  "/api/settings/files/upload-url": "company",
  "/api/settings/files/restore": "company",
  // Human resources (client request 29 Dec 2026).
  "/api/hr/dashboard": "company",
  "/api/hr/members": "company",
  "/api/hr/employees": "company",
  "/api/hr/employees/[id]": "company",
  "/api/hr/employees/[id]/absences": "company",
  "/api/hr/employees/[id]/absences/[absenceId]": "company",
  "/api/hr/employees/[id]/accidents": "company",
  "/api/hr/employees/[id]/accidents/[accidentId]": "company",
  "/api/hr/employees/[id]/credentials": "company",
  "/api/hr/employees/[id]/credentials/[credentialId]": "company",
  "/api/hr/employees/[id]/documents": "company",
  "/api/hr/employees/[id]/documents/[documentId]": "company",
  "/api/hr/employees/[id]/documents/[documentId]/download": "company",
  "/api/hr/employees/[id]/documents/upload-url": "company",
  "/api/hr/employees/[id]/visits": "company",
  "/api/hr/employees/[id]/visits/[visitId]": "company",
  "/api/hr/employees/[id]/admin": "company",
  "/api/hr/employees/[id]/schedule": "company",
  "/api/hr/employees/[id]/cost-rate": "company",
  "/api/hr/employees/[id]/departure": "company",
  "/api/hr/employees/[id]/leave": "company",
  "/api/hr/employees/[id]/pay": "company",
  "/api/hr/employees/[id]/pay/[payId]": "company",
  "/api/hr/payslips": "company",
  "/api/hr/time": "company",
  "/api/hr/time/[shiftId]": "company",
  "/api/hr/time/[shiftId]/reopen": "company",
  "/api/hr/time/approve": "company",
  "/api/hr/time/export": "company",
  // The caller's own employee file: found from the session, never from an id.
  "/api/hr/me": "company-self",
  "/api/hr/me/time": "company-self",
  "/api/hr/me/expenses": "company-self",
  "/api/hr/me/expenses/upload-url": "company-self",
  "/api/hr/me/accidents": "company-self",
  "/api/hr/me/documents": "company-self",
  "/api/hr/me/documents/[documentId]/download": "company-self",
  "/api/hr/me/documents/upload-url": "company-self",
  "/api/projects/[id]/assignments": "company",
  "/api/projects/[id]/assignments/[assignmentId]": "company",
  // M05/B2: absence requests (feature construction; the attachment is private to its owner and absences:manage)
  "/api/absences": "company",
  "/api/absences/days": "company",
  "/api/absences/upload-presign": "company",
  "/api/absences/[id]/approve": "company",
  "/api/absences/[id]/reject": "company",
  "/api/absences/[id]/cancel": "company",
  "/api/absences/[id]/attachment": "company",
  // M05/B3: checklists (templates, per project/day checklists, mobile confirmation, private photos)
  "/api/checklists/templates": "company",
  "/api/checklists/templates/[id]": "company",
  "/api/checklists/upload-presign": "company",
  "/api/checklists/[checklistId]": "company",
  "/api/checklists/[checklistId]/items/[itemId]": "company",
  "/api/checklists/[checklistId]/items/[itemId]/photo": "company",
  "/api/checklists/[checklistId]/complete": "company",
  "/api/projects/[id]/checklists": "company",
  // M05/B5: reminder rules (company defaults + project overrides; planning:manage, feature construction)
  "/api/reminder-rules": "company",
  "/api/projects/[id]/reminder-rules": "company",
  "/api/work-items/[id]": "company",
  // M03/B7: sidebar entries, dashboard widgets, client projects
  "/api/sidebar": "company-self",
  // M05/B4: the caller's own push subscriptions, test push and reminder channel preferences (authorizeSelfRoute).
  "/api/push/subscribe": "company-self",
  "/api/push/test": "company-self",
  "/api/me/notification-prefs": "company-self",
  // M05/B6: the caller's own work (assignments, today's checklists, tasks, absences); no money.
  "/api/me/work": "company-self",
  "/api/me/work/today": "company-self",
  // M06/B3: materials, stock ledger, project material requirements (feature construction)
  "/api/materials": "company",
  "/api/materials/[id]": "company",
  "/api/materials/[id]/movements": "company",
  "/api/materials/[id]/adjust": "company",
  "/api/materials/[id]/receive": "company",
  "/api/projects/[id]/material-requirements": "company",
  "/api/projects/[id]/material-requirements/from-work-items": "company",
  "/api/projects/[id]/material-requirements/[reqId]": "company",
  "/api/projects/[id]/material-requirements/[reqId]/reserve": "company",
  "/api/projects/[id]/material-requirements/[reqId]/release": "company",
  "/api/projects/[id]/material-requirements/[reqId]/consume": "company",
  "/api/projects/[id]/materials/overview": "company",
  // end M06/B3
  // M06/B4: purchase orders (feature construction) + the delivery-risk cron (CRON_SECRET, scheduler only)
  "/api/purchase-orders": "company",
  "/api/purchase-orders/from-shortages": "company",
  "/api/purchase-orders/[id]": "company",
  "/api/purchase-orders/[id]/submit": "company",
  "/api/purchase-orders/[id]/approve": "company",
  "/api/purchase-orders/[id]/reject": "company",
  "/api/purchase-orders/[id]/cancel": "company",
  "/api/purchase-orders/[id]/send": "company",
  "/api/purchase-orders/[id]/pdf": "company",
  "/api/purchase-orders/[id]/receipts": "company",
  "/api/purchase-orders/[id]/supplier-invoices": "company",
  "/api/purchase-orders/[id]/close-short": "company",
  "/api/cron/delivery-risks": "cron",
  // end M06/B4
  // M06/B5: project media (presigned upload, finalisation, files, reprocess) + project timeline
  "/api/projects/[id]/media": "company",
  "/api/projects/[id]/media/presign": "company",
  "/api/projects/[id]/media/[mediaId]": "company",
  "/api/projects/[id]/media/[mediaId]/file": "company",
  "/api/projects/[id]/media/[mediaId]/reprocess": "company",
  "/api/projects/[id]/timeline": "company",
  // end M06/B5
  // M06/B6: project threads, messages, external participants (feature construction, projectChat) and the
  // public external portal (company resolved ONLY from the participant record, no session).
  "/api/projects/[id]/threads": "company",
  "/api/projects/[id]/threads/[threadId]": "company",
  "/api/projects/[id]/threads/[threadId]/messages": "company",
  "/api/projects/[id]/threads/[threadId]/messages/[messageId]": "company",
  "/api/projects/[id]/threads/[threadId]/messages/[messageId]/attachments/[index]": "company",
  "/api/projects/[id]/threads/[threadId]/read": "company",
  "/api/projects/[id]/threads/[threadId]/upload-presign": "company",
  "/api/projects/[id]/external-participants": "company",
  "/api/projects/[id]/external-participants/[participantId]": "company",
  "/api/projects/[id]/external-participants/[participantId]/revoke": "company",
  "/api/projects/[id]/external-participants/[participantId]/renew": "company",
  "/api/external/[token]": "public-token",
  "/api/external/[token]/threads/[threadId]/messages": "public-token",
  "/api/external/[token]/threads/[threadId]/upload-presign": "public-token",
  "/api/external/[token]/files/[messageId]/[index]": "public-token",
  "/api/external/[token]/media/[mediaId]": "public-token",
  // end M06/B6
  // M07/B3: progress per work item (feature construction, module progress)
  "/api/projects/[id]/work-items/[workItemId]/progress": "company",
  "/api/projects/[id]/progress/batch": "company",
  "/api/projects/[id]/progress/summary": "company",
  // Site journal (daily site reports): progress permissions + project gate.
  "/api/projects/[id]/client-reports": "company",
  "/api/projects/[id]/client-reports/settings": "company",
  "/api/projects/[id]/client-reports/[reportId]": "company",
  "/api/projects/[id]/client-reports/[reportId]/pdf": "company",
  "/api/projects/[id]/client-reports/[reportId]/send": "company",
  "/api/projects/[id]/loading-slips": "company",
  "/api/projects/[id]/site-sheet": "company",
  "/api/projects/[id]/site-sheet/pdf": "company",
  "/api/projects/[id]/site-sheet/send": "company",
  // Client spec 21 Dec 2026 §5: purchasing & stock.
  "/api/price-requests": "company",
  "/api/price-requests/email-template": "company",
  "/api/price-requests/[id]": "company",
  "/api/price-requests/[id]/suppliers/[supplierId]/offer": "company",
  "/api/price-requests/[id]/suppliers/[supplierId]/offer/read": "company",
  "/api/price-requests/[id]/suppliers/[supplierId]/offer/file": "company",
  "/api/price-requests/[id]/suppliers/[supplierId]/accept": "company",
  "/api/price-requests/[id]/suppliers/[supplierId]/decline": "company",
  "/api/projects/[id]/material-check": "company",
  "/api/purchase-orders/open-for-receipt": "company",
  "/api/purchase-orders/delivery-preview": "company",
  "/api/purchase-orders/[id]/goods-receipt": "company",
  "/api/purchase-orders/[id]/receipts/[receiptId]/photo": "company",
  "/api/purchase-orders/[id]/receipts/[receiptId]/signature": "company",
  "/api/suppliers/[id]/catalogue": "company",
  "/api/suppliers/[id]/catalogue/import": "company",
  "/api/suppliers/[id]/catalogue/[itemId]": "company",
  "/api/projects/[id]/daily-reports": "company",
  "/api/projects/[id]/daily-reports/pdf": "company",
  "/api/projects/[id]/daily-reports/[date]": "company",
  "/api/projects/[id]/daily-reports/[date]/pdf": "company",
  "/api/projects/[id]/daily-reports/[date]/validate": "company",
  "/api/projects/[id]/daily-reports/[date]/unlock": "company",
  // end M07/B3
  // M07/B4: amendments (feature construction, module amendments) + the customer's public link (token only)
  "/api/projects/[id]/amendments": "company",
  "/api/projects/[id]/amendments/report": "company",
  "/api/projects/[id]/amendments/[amendmentId]": "company",
  "/api/projects/[id]/amendments/[amendmentId]/send": "company",
  "/api/projects/[id]/amendments/[amendmentId]/cancel": "company",
  "/api/projects/[id]/amendments/[amendmentId]/invoice": "company",
  "/api/projects/[id]/amendments/[amendmentId]/reopen": "company",
  "/api/projects/[id]/amendments/[amendmentId]/pdf": "company",
  // Client report 17 Dec 2026 (I16): company logos and catalogue files read from storage (public-area keys only).
  "/api/public/asset/[...key]": "public",
  // Client spec 21 Dec 2026 §1.3 (G3): shared send window — history, pre-fill, per-recipient "opened" image.
  "/api/document-sends": "company",
  // Client report 24 Dec 2026 P1-04: the exact copy of a file sent.
  "/api/document-sends/[id]/attachments/[index]": "company",
  "/api/send/prefill": "company",
  "/api/public/mail-open/[token]": "public-token",
  "/api/public/amendment/[token]": "public-token",
  "/api/public/amendment/[token]/pdf": "public-token",
  "/api/public/amendment/[token]/accept": "public-token",
  "/api/public/amendment/[token]/refuse": "public-token",
  // end M07/B4
  "/api/dashboard/today-tasks": "company",
  "/api/dashboard/upcoming": "company",
  "/api/dashboard/operations": "company-self",
  "/api/dashboard/garage": "company-self",
  "/api/feedback": "company-self",
  "/api/feedback/upload-presign": "company-self",
  "/api/clients/[id]/projects": "company",
  // M06/B7 (lead): Super Admin quotas + paid chat options; the company's own usage card (settings:view).
  "/api/admin/companies/[id]/quotas": "admin",
  "/api/settings/usage": "company",
  // end M06/B7
  // M07/B5: project billing (feature construction; money behind projectFinancials:view), credit notes
  // (invoices:manage, not feature-gated for standard invoices) and the invoice-schedule cron (CRON_SECRET).
  "/api/projects/[id]/billing/summary": "company",
  "/api/projects/[id]/billing/preview": "company",
  "/api/projects/[id]/billing/issue": "company",
  "/api/projects/[id]/billing/schedule": "company",
  "/api/projects/[id]/billing/schedule/[entryId]/skip": "company",
  // Test report C6: release of the retenue de garantie.
  "/api/projects/[id]/billing/retention/release": "company",
  "/api/projects/[id]/billing/retention/request-release": "company",
  "/api/invoices/[id]/credit-note": "company",
  "/api/cron/invoice-schedule": "cron",
  // end M07/B5
  // M07/F3: read-only credit-note dialog context + preview (same access as the credit-note route).
  "/api/invoices/[id]/credit-note/preview": "company",
  // end M07/F3
  // M07/B6: completion reports (feature construction, moduleKey completion) and the customer's public
  // acceptance link (company resolved ONLY from the report found by its token hash, no session).
  "/api/projects/[id]/completion-reports": "company",
  "/api/projects/[id]/reception": "company",
  "/api/projects/[id]/dictation": "company",
  "/api/projects/[id]/assisted-report": "company",
  "/api/projects/[id]/reception/sign": "company",
  "/api/projects/[id]/reception/pdf": "company",
  "/api/projects/[id]/completion-reports/[reportId]": "company",
  "/api/projects/[id]/completion-reports/[reportId]/sign-onsite": "company",
  "/api/projects/[id]/completion-reports/[reportId]/send-remote": "company",
  "/api/projects/[id]/completion-reports/[reportId]/new-version": "company",
  "/api/projects/[id]/completion-reports/[reportId]/pdf": "company",
  "/api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve": "company",
  "/api/public/completion/[token]": "public-token",
  "/api/public/completion/[token]/preview": "public-token",
  "/api/public/completion/[token]/sign": "public-token",
  "/api/public/completion/[token]/refuse": "public-token",
  // end M07/B6
  // M08/B3: global construction dashboard (feature construction, constructionDashboard:view; money only
  // with projectFinancials:view, field staff restricted to their projects). No id params.
  "/api/construction/dashboard": "company",
  // end M08/B3
  // M09/B5: company module settings (settings:view / settings:manage, PATCH administrator only), module
  // discovery + module requests, and the Super Admin list of module requests (M09-D13). No id params.
  "/api/settings/modules": "company",
  "/api/settings/modules/catalogue": "company",
  "/api/settings/modules/request": "company",
  "/api/admin/module-requests": "admin",
  // end M09/B5
  // M09/B4: Super Admin commercial APIs (getAdminSession; CRM cookies refused) + the daily licence cron.
  "/api/admin/modules": "admin",
  "/api/admin/modules/[key]": "admin",
  "/api/admin/plans": "admin",
  "/api/admin/plans/[key]": "admin",
  "/api/admin/subscriptions": "admin",
  "/api/admin/subscriptions/[companyId]": "admin",
  "/api/admin/subscriptions/[companyId]/preview": "admin",
  "/api/cron/licences": "cron",
  // end M09/B4
  // M09/B6: industry templates. Super Admin CRUD / duplicate / export / import + apply to a company (admin-token
  // only, [key] = template key, [id] = company id from the URL); the company's preview / apply (settings, apply =
  // administrator only, company from the session; no id params); the workspace-setup industry list (public, rate limited,
  // key / name / description / icon only).
  "/api/admin/templates": "admin",
  "/api/admin/templates/[key]": "admin",
  "/api/admin/templates/[key]/duplicate": "admin",
  "/api/admin/templates/[key]/export": "admin",
  "/api/admin/templates/import": "admin",
  "/api/admin/companies/[id]/apply-template": "admin",
  "/api/settings/templates": "company",
  "/api/settings/templates/preview": "company",
  "/api/settings/templates/apply": "company",
  "/api/public/templates": "public",
  // end M09/B6
  // Universal trial + public registration: the /signup wizard (public, rate limited, emailed 6-digit code; verify sets
  // the session cookie of the new owner), the Super Admin trial / registration settings, registrations review, company
  // provisioning and commercial dashboard (admin-token only), and the CRM trial status / subscription request
  // (company from the session; the request is administrator only).
  "/api/register": "public",
  "/api/register/options": "public",
  "/api/register/resend": "public",
  "/api/register/verify": "public",
  "/api/admin/platform-settings": "admin",
  "/api/admin/registrations": "admin",
  // Account recovery: email lookup and release of accounts without a live workspace.
  "/api/admin/accounts": "admin",
  "/api/admin/accounts/[id]/release": "admin",
  "/api/admin/registrations/[id]/approve": "admin",
  "/api/admin/registrations/[id]/reject": "admin",
  "/api/admin/companies/provision": "admin",
  "/api/admin/commercial": "admin",
  "/api/trial": "company-self",
  "/api/settings/subscription-request": "company-self",
  // end universal trial
  // M10/B4: Super Admin per-company data export (admin-token only; [id] = company id from the URL,
  // [exportId] must belong to that company → else 404; download = 302 to a 300 s presigned URL).
  "/api/admin/companies/[id]/exports": "admin",
  "/api/admin/companies/[id]/exports/[exportId]/download": "admin",
  // end M10/B4
};

/**
 * Explicit, reasoned exceptions to the unauthenticated-request baseline (auth-baseline.spec.ts).
 * Key: "<METHOD> <url>". Only add an entry after reading the route and writing the reason.
 */
export type AuthBaselineException = {
  expectedStatuses: number[];
  /** For redirects: the Location path must start with this (e.g. a login page). */
  redirectTo?: string;
  reason: string;
};

const BROWSER_DOWNLOAD =
  "Opened by browser navigation (download link); unauthenticated callers are redirected to the login page instead of receiving JSON 401. No file data is returned.";
const STRIPE_CONNECT_FLOW =
  "Stripe Connect onboarding is a browser redirect flow; unauthenticated callers are redirected to /login. No data is returned.";
const LOGOUT =
  "Logout is idempotent: it only clears the session cookie and returns 200 whether or not a session exists. It reads and returns no data.";

export const AUTH_BASELINE_EXCEPTIONS: Record<string, AuthBaselineException> = {
  "GET /api/expenses/attachments/[attachmentId]/file": { expectedStatuses: [307], redirectTo: "/login", reason: BROWSER_DOWNLOAD },
  "GET /api/tickets/attachments/[attachmentId]/file": { expectedStatuses: [307], redirectTo: "/login", reason: BROWSER_DOWNLOAD },
  "GET /api/clients/[id]/attachments/[attachmentId]/file": { expectedStatuses: [307], redirectTo: "/login", reason: BROWSER_DOWNLOAD },
  "GET /api/accountant/purchase-invoices/attachments/[attachmentId]/file": {
    expectedStatuses: [307],
    redirectTo: "/accountant-portal/login",
    reason: BROWSER_DOWNLOAD,
  },
  "GET /api/accountant/tickets/attachments/[attachmentId]/file": {
    expectedStatuses: [307],
    redirectTo: "/accountant-portal/login",
    reason: BROWSER_DOWNLOAD,
  },
  "GET /api/stripe/connect": { expectedStatuses: [307], redirectTo: "/login", reason: STRIPE_CONNECT_FLOW },
  "POST /api/stripe/connect": { expectedStatuses: [307], redirectTo: "/login", reason: STRIPE_CONNECT_FLOW },
  "GET /api/stripe/connect/callback": { expectedStatuses: [307], redirectTo: "/login", reason: STRIPE_CONNECT_FLOW },
  "POST /api/logout": { expectedStatuses: [200], reason: LOGOUT },
  "POST /api/admin/logout": { expectedStatuses: [200], reason: LOGOUT },
  "POST /api/accountant/auth/logout": { expectedStatuses: [200], reason: LOGOUT },
};

export function exceptionFor(method: HttpMethod, url: string): AuthBaselineException | undefined {
  return AUTH_BASELINE_EXCEPTIONS[`${method} ${url}`];
}
