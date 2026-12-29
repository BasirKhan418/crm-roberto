/**
 * M01/B7: explicit map from every dynamic `company` / `company-self` route to the seed record each
 * of its params points at (tests/.seed-ids.json). tenant-isolation.spec.ts FAILS when a company
 * route has a param that is not mapped here, so every future milestone must register its params.
 *
 * Key: route URL template exactly as in route-classification.ts. Value: param name → seed id picker.
 */
import type { SeedCompany } from "../../scripts/seed-test";

type Picker = (company: SeedCompany) => string;

export const ID_PARAMS: Record<string, Record<string, Picker>> = {
  "/api/activity/[id]": { id: (c) => c.records.activity },
  "/api/catalogue/[id]": { id: (c) => c.catalogueItems[0] },
  "/api/clients/[id]": { id: (c) => c.clients[0] },
  "/api/clients/[id]/attachments": { id: (c) => c.clients[0] },
  "/api/clients/[id]/attachments/[attachmentId]": { id: (c) => c.clients[0], attachmentId: (c) => c.attachments.client },
  "/api/clients/[id]/attachments/[attachmentId]/file": { id: (c) => c.clients[0], attachmentId: (c) => c.attachments.client },
  "/api/clients/[id]/interactions": { id: (c) => c.clients[0] },
  "/api/clients/[id]/interactions/[interactionId]": { id: (c) => c.clients[0], interactionId: (c) => c.records.interaction },
  "/api/clients/[id]/notes": { id: (c) => c.clients[0] },
  "/api/clients/[id]/overview": { id: (c) => c.clients[0] },
  "/api/clients/[id]/projects": { id: (c) => c.clients[2] },
  "/api/custom-fields/[id]": { id: (c) => c.customFields.siteCode },
  "/api/custom-fields/[id]/archive": { id: (c) => c.customFields.siteCode },
  "/api/custom-fields/[id]/restore": { id: (c) => c.customFields.siteCode },
  "/api/document-categories/[id]": { id: (c) => c.m07.documentCategory },
  // No send is seeded: any id of another company answers 404.
  "/api/document-sends/[id]/attachments/[index]": { id: (c) => c.documents.sitePlan, index: () => "0" },
  "/api/documents/[id]": { id: (c) => c.documents.sitePlan },
  "/api/documents/[id]/versions": { id: (c) => c.documents.sitePlan },
  "/api/documents/[id]/versions/[versionId]/download": { id: (c) => c.documents.sitePlan, versionId: (c) => c.documents.sitePlanV1 },
  "/api/expenses/[id]": { id: (c) => c.expenses[0] },
  "/api/expenses/[id]/actions": { id: (c) => c.expenses[0] },
  "/api/expenses/[id]/attachments": { id: (c) => c.expenses[1] },
  "/api/expenses/attachments/[attachmentId]/file": { attachmentId: (c) => c.attachments.expense },
  "/api/invoices/[id]": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/payments": { id: (c) => c.invoices.partial_paid },
  "/api/invoices/[id]/paymentsDone": { id: (c) => c.invoices.partial_paid },
  "/api/invoices/[id]/pdf": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/recurrence": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/recurrence/generate": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/legal-notice/pdf": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/legal-recovery/eligibility": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/legal-recovery/payment-order/pdf": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/legal-recovery/recovery-file": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/legal-recovery/sent-to-court": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/logs": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/preview": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/pause": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/resume": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/send": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/reminders/skip": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/send": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/statement-template": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/statement-template/fill": { id: (c) => c.invoices.issued },
  "/api/invoices/[id]/issue": { id: (c) => c.invoices.issued },
  "/api/notes/[id]": { id: (c) => c.records.note },
  "/api/projects/[id]": { id: (c) => c.projects.draft },
  "/api/projects/[id]/decisions": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/decisions/[decisionId]": { id: (c) => c.projects.inProgress, decisionId: (c) => c.decisions.recent },
  "/api/projects/[id]/links": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/status": { id: (c) => c.projects.draft },
  "/api/projects/[id]/summary": { id: (c) => c.projects.inProgress },
  "/api/share-links/[id]": { id: (c) => c.share.active },
  "/api/share-links/[id]/email": { id: (c) => c.share.active },
  "/api/time-entries/[id]": { id: (c) => c.timeEntries.manager },
  // Garage sector: customer vehicles and their maintenance reminders.
  "/api/vehicles/[id]": { id: (c) => c.vehicles.car },
  "/api/vehicles/[id]/reminders": { id: (c) => c.vehicles.car },
  "/api/vehicles/[id]/reminders/[reminderId]": { id: (c) => c.vehicles.car, reminderId: (c) => c.vehicles.reminder },
  // M04/B2: tenders
  "/api/tenders/[id]": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/status": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/original": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/retry": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/rows": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/reset-row": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/validate": { id: (c) => c.tenders.review },
  // Client spec 21 Dec 2026 §2 (AO). The tender of the other company answers 404 before the attachment is looked up.
  "/api/tenders/[id]/attachments": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/attachments/[attachmentId]": { id: (c) => c.tenders.review, attachmentId: () => "00000000-0000-4000-8000-000000000000" },
  "/api/tenders/[id]/response-status": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/zones": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/pricing": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/priced-file": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/offer-letter": { id: (c) => c.tenders.review },
  "/api/tenders/[id]/answer": { id: (c) => c.tenders.review },
  // M04/B6
  "/api/quotes/[id]/create-project": { id: (c) => c.quoteProject.quote },
  "/api/projects/[id]/work-items": { id: (c) => c.quoteProject.project },
  "/api/work-items/[id]": { id: (c) => c.quoteProject.workItems[1] },
  // M05/B1
  "/api/projects/[id]/assignments": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/assignments/[assignmentId]": { id: (c) => c.projects.inProgress, assignmentId: (c) => c.planning.technicianToday },
  // M05/B2
  "/api/absences/[id]/approve": { id: (c) => c.absences.pending },
  "/api/absences/[id]/reject": { id: (c) => c.absences.pending },
  "/api/absences/[id]/cancel": { id: (c) => c.absences.pending },
  "/api/absences/[id]/attachment": { id: (c) => c.absences.sickNote },
  // M05/B3
  "/api/checklists/templates/[id]": { id: (c) => c.checklists.template },
  "/api/checklists/[checklistId]": { checklistId: (c) => c.checklists.today },
  "/api/checklists/[checklistId]/items/[itemId]": { checklistId: (c) => c.checklists.today, itemId: () => "default-helmets" },
  "/api/checklists/[checklistId]/items/[itemId]/photo": { checklistId: (c) => c.checklists.today, itemId: () => "default-helmets" },
  "/api/checklists/[checklistId]/complete": { checklistId: (c) => c.checklists.today },
  "/api/projects/[id]/checklists": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/reminder-rules": { id: (c) => c.projects.inProgress },
  // M06/B3
  "/api/materials/[id]": { id: (c) => c.materials.cement },
  "/api/materials/[id]/movements": { id: (c) => c.materials.cement },
  "/api/materials/[id]/adjust": { id: (c) => c.materials.cement },
  "/api/materials/[id]/receive": { id: (c) => c.materials.cement },
  "/api/projects/[id]/material-requirements": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/material-requirements/from-work-items": { id: (c) => c.quoteProject.project },
  "/api/projects/[id]/material-requirements/[reqId]": { id: (c) => c.projects.inProgress, reqId: (c) => c.requirements.stocked },
  "/api/projects/[id]/material-requirements/[reqId]/reserve": { id: (c) => c.projects.inProgress, reqId: (c) => c.requirements.partial },
  "/api/projects/[id]/material-requirements/[reqId]/release": { id: (c) => c.projects.inProgress, reqId: (c) => c.requirements.stocked },
  "/api/projects/[id]/material-requirements/[reqId]/consume": { id: (c) => c.projects.inProgress, reqId: (c) => c.requirements.stocked },
  "/api/projects/[id]/materials/overview": { id: (c) => c.projects.inProgress },
  // end M06/B3
  // M06/B4
  "/api/purchase-orders/[id]": { id: (c) => c.purchaseOrders.draft },
  "/api/purchase-orders/[id]/submit": { id: (c) => c.purchaseOrders.draft },
  "/api/purchase-orders/[id]/approve": { id: (c) => c.purchaseOrders.pendingApproval },
  "/api/purchase-orders/[id]/reject": { id: (c) => c.purchaseOrders.pendingApproval },
  "/api/purchase-orders/[id]/cancel": { id: (c) => c.purchaseOrders.draft },
  "/api/purchase-orders/[id]/send": { id: (c) => c.purchaseOrders.pendingApproval },
  "/api/purchase-orders/[id]/pdf": { id: (c) => c.purchaseOrders.sent },
  "/api/purchase-orders/[id]/receipts": { id: (c) => c.purchaseOrders.sent },
  "/api/purchase-orders/[id]/close-short": { id: (c) => c.purchaseOrders.sent },
  // end M06/B4
  // M06/B5: the seeded media live on the in-progress project.
  "/api/projects/[id]/media": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/media/presign": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/media/[mediaId]": { id: (c) => c.projects.inProgress, mediaId: (c) => c.media.before },
  "/api/projects/[id]/media/[mediaId]/file": { id: (c) => c.projects.inProgress, mediaId: (c) => c.media.before },
  "/api/projects/[id]/media/[mediaId]/reprocess": { id: (c) => c.projects.inProgress, mediaId: (c) => c.media.before },
  "/api/projects/[id]/timeline": { id: (c) => c.projects.inProgress },
  // end M06/B5
  // M06/B6: seeded chat of the in-progress project (internal thread + its first message, the active participant).
  "/api/projects/[id]/threads": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/threads/[threadId]": { id: (c) => c.projects.inProgress, threadId: (c) => c.chat.internalThread },
  "/api/projects/[id]/threads/[threadId]/messages": { id: (c) => c.projects.inProgress, threadId: (c) => c.chat.internalThread },
  "/api/projects/[id]/threads/[threadId]/messages/[messageId]": { id: (c) => c.projects.inProgress, threadId: (c) => c.chat.internalThread, messageId: (c) => c.chat.internalMessage },
  "/api/projects/[id]/threads/[threadId]/messages/[messageId]/attachments/[index]": { id: (c) => c.projects.inProgress, threadId: (c) => c.chat.internalThread, messageId: (c) => c.chat.internalMessage, index: () => "0" },
  "/api/projects/[id]/threads/[threadId]/read": { id: (c) => c.projects.inProgress, threadId: (c) => c.chat.internalThread },
  "/api/projects/[id]/threads/[threadId]/upload-presign": { id: (c) => c.projects.inProgress, threadId: (c) => c.chat.internalThread },
  "/api/projects/[id]/external-participants": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/external-participants/[participantId]": { id: (c) => c.projects.inProgress, participantId: (c) => c.chat.participant },
  "/api/projects/[id]/external-participants/[participantId]/revoke": { id: (c) => c.projects.inProgress, participantId: (c) => c.chat.participant },
  "/api/projects/[id]/external-participants/[participantId]/renew": { id: (c) => c.projects.inProgress, participantId: (c) => c.chat.participant },
  // end M06/B6
  // M07/B3: the seeded progress history lives on the multi-VAT project (projects.completed).
  "/api/projects/[id]/work-items/[workItemId]/progress": { id: (c) => c.m07.multiVatProject, workItemId: (c) => c.m07.multiVatItems[0] },
  "/api/projects/[id]/progress/batch": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/progress/summary": { id: (c) => c.m07.multiVatProject },
  // end M07/B3
  // M07/B4: the seeded field report (reported amendment) of the multi-VAT project.
  "/api/projects/[id]/amendments": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/amendments/report": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/amendments/[amendmentId]": { id: (c) => c.m07.multiVatProject, amendmentId: (c) => c.m07.reportedAmendment },
  "/api/projects/[id]/amendments/[amendmentId]/send": { id: (c) => c.m07.multiVatProject, amendmentId: (c) => c.m07.reportedAmendment },
  "/api/projects/[id]/amendments/[amendmentId]/cancel": { id: (c) => c.m07.multiVatProject, amendmentId: (c) => c.m07.reportedAmendment },
  "/api/projects/[id]/amendments/[amendmentId]/reopen": { id: (c) => c.m07.multiVatProject, amendmentId: (c) => c.m07.reportedAmendment },
  "/api/projects/[id]/amendments/[amendmentId]/pdf": { id: (c) => c.m07.multiVatProject, amendmentId: (c) => c.m07.reportedAmendment },
  // end M07/B4
  // M07/B6 (ids repointed to the seeded draft report SeedCompany.m07.completionReport and its
  // reservation on the multi-VAT project): Beta callers get 403 (construction OFF) / 404, never data.
  "/api/projects/[id]/completion-reports": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/completion-reports/[reportId]": { id: (c) => c.m07.multiVatProject, reportId: (c) => c.m07.completionReport },
  "/api/projects/[id]/completion-reports/[reportId]/sign-onsite": { id: (c) => c.m07.multiVatProject, reportId: (c) => c.m07.completionReport },
  "/api/projects/[id]/completion-reports/[reportId]/send-remote": { id: (c) => c.m07.multiVatProject, reportId: (c) => c.m07.completionReport },
  "/api/projects/[id]/completion-reports/[reportId]/new-version": { id: (c) => c.m07.multiVatProject, reportId: (c) => c.m07.completionReport },
  "/api/projects/[id]/completion-reports/[reportId]/pdf": { id: (c) => c.m07.multiVatProject, reportId: (c) => c.m07.completionReport },
  "/api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve": {
    id: (c) => c.m07.multiVatProject,
    reportId: (c) => c.m07.completionReport,
    reservationId: (c) => c.m07.completionReservation,
  },
  // end M07/B6
  "/api/projects/[id]/profitability": { id: (c) => c.projects.inProgress },
  "/api/settings/users/[id]/cost-rate": { id: (c) => c.users.technician!.id },
  "/api/settings/users/[id]/price-visibility": { id: (c) => c.users.technician!.id },
  "/api/calendar/[id]": { id: (c) => c.calendar.appointment },
  "/api/tasks/[id]": { id: (c) => c.tasks.overdue },
  "/api/tasks/[id]/comments": { id: (c) => c.tasks.overdue },
  "/api/tasks/[id]/comments/[commentId]": { id: (c) => c.tasks.overdue, commentId: (c) => c.tasks.comment },
  "/api/tasks/[id]/delegate": { id: (c) => c.tasks.overdue },
  "/api/tasks/[id]/status": { id: (c) => c.tasks.overdue },
  "/api/notifications/[id]/read": { id: (c) => c.records.notification },
  "/api/quotes/[id]": { id: (c) => c.quotes.draft },
  "/api/quotes/[id]/acknowledge": { id: (c) => c.quotes.sent },
  "/api/quotes/[id]/duplicate": { id: (c) => c.quotes.draft },
  "/api/quotes/[id]/pdf": { id: (c) => c.quotes.draft },
  "/api/quotes/[id]/reject-reply": { id: (c) => c.quotes.refused },
  "/api/quotes/[id]/send": { id: (c) => c.quotes.draft },
  "/api/quotes/[id]/status": { id: (c) => c.quotes.draft },
  "/api/suppliers/[id]": { id: (c) => c.suppliers[0] },
  "/api/suppliers/[id]/notes": { id: (c) => c.suppliers[0] },
  "/api/suppliers/[id]/overview": { id: (c) => c.suppliers[0] },
  "/api/suppliers/[id]/interactions": { id: (c) => c.suppliers[0] },
  "/api/suppliers/[id]/interactions/[interactionId]": { id: (c) => c.suppliers[0], interactionId: (c) => c.records.interaction },
  "/api/tickets/[id]": { id: (c) => c.tickets[0] },
  "/api/tickets/[id]/messages": { id: (c) => c.tickets[0] },
  "/api/tickets/[id]/read": { id: (c) => c.tickets[0] },
  "/api/tickets/[id]/status": { id: (c) => c.tickets[0] },
  "/api/tickets/attachments/[attachmentId]/file": { attachmentId: (c) => c.attachments.ticket },
  "/api/workflows/[id]": { id: (c) => c.workflows.quote },
  "/api/workflows/[id]/activate": { id: (c) => c.workflows.supplier },
  "/api/workflows/[id]/deactivate": { id: (c) => c.workflows.supplier },
  // M07/B5: billing routes on the project that carries the seeded schedule; credit note on an issued invoice.
  "/api/projects/[id]/billing/summary": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/billing/preview": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/billing/issue": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/billing/schedule": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/billing/schedule/[entryId]/skip": { id: (c) => c.m07.multiVatProject, entryId: (c) => c.m07.scheduleEntries[0] },
  "/api/projects/[id]/billing/retention/release": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/billing/retention/request-release": { id: (c) => c.m07.multiVatProject },
  "/api/invoices/[id]/credit-note": { id: (c) => c.invoices.issued },
  // end M07/B5
  // M07/F3: the credit-note dialog's read-only preview on an issued invoice.
  "/api/invoices/[id]/credit-note/preview": { id: (c) => c.invoices.issued },
  // end M07/F3
  // M09/B4: admin routes (Super Admin only; never company routes): the company id and catalogue keys.
  "/api/admin/modules/[key]": { key: () => "construction" },
  "/api/admin/plans/[key]": { key: () => "starter" },
  "/api/admin/subscriptions/[companyId]": { companyId: (c) => c.id },
  "/api/admin/subscriptions/[companyId]/preview": { companyId: (c) => c.id },
  // end M09/B4
  // M09/T4: the M09/B6 admin template routes ([key] = a seeded industry template key, platform-level) and the
  // Super Admin apply-template route ([id] = the company id). Admin-only routes; never company routes.
  "/api/admin/templates/[key]": { key: () => "construction" },
  "/api/admin/templates/[key]/duplicate": { key: () => "construction" },
  "/api/admin/templates/[key]/export": { key: () => "construction" },
  "/api/admin/companies/[id]/apply-template": { id: (c) => c.id },
  // end M09/T4
  // M10/B4: admin-only export routes ([id] = the company id; [exportId] = a well-formed id that matches no
  // export, the route answers 404 for it even with an admin session).
  "/api/admin/companies/[id]/exports": { id: (c) => c.id },
  "/api/admin/companies/[id]/exports/[exportId]/download": { id: (c) => c.id, exportId: () => "64b0000000000000000e1001" },
  // end M10/B4
  // Garage sector (a758fd3a) and construction daily reports (b5f2a8e0): real records of the company
  // (SeedCompany.isolation and the existing seed), so a 403 / 404 proves the company scoping.
  "/api/calendar/[id]/repair-order": { id: (c) => c.calendar.appointment },
  "/api/claims/[id]": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/billing": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/decision": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/documents": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/documents/[documentId]": { id: (c) => c.isolation.claim, documentId: (c) => c.isolation.claimDocument },
  "/api/claims/[id]/documents/upload-url": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/emails": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/invoices": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/invoices/preview": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/media": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/notes": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/portal": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/portal/[accessId]": { id: (c) => c.isolation.claim, accessId: (c) => c.isolation.claimPortalAccess },
  "/api/claims/[id]/send": { id: (c) => c.isolation.claim },
  "/api/claims/[id]/status": { id: (c) => c.isolation.claim },
  "/api/clients/[id]/fleet": { id: (c) => c.clients[0] },
  "/api/clients/[id]/portal": { id: (c) => c.clients[0] },
  "/api/clients/[id]/portal/[accessId]": { id: (c) => c.clients[0], accessId: (c) => c.isolation.customerPortalAccess },
  "/api/tyres/[id]": { id: (c) => c.isolation.tyreSet },
  "/api/tyres/[id]/actions": { id: (c) => c.isolation.tyreSet },
  "/api/tyres/[id]/storage-invoice": { id: (c) => c.isolation.tyreSet },
  "/api/workshop/resources/[id]": { id: (c) => c.isolation.fleetResource },
  "/api/projects/[id]/amendments/[amendmentId]/invoice": { id: (c) => c.m07.multiVatProject, amendmentId: (c) => c.m07.reportedAmendment },
  "/api/projects/[id]/assisted-report": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/dictation": { id: (c) => c.projects.inProgress },
  "/api/projects/[id]/reception": { id: (c) => c.projects.completed },
  "/api/projects/[id]/reception/pdf": { id: (c) => c.projects.completed },
  "/api/projects/[id]/reception/sign": { id: (c) => c.projects.completed },
  "/api/projects/[id]/client-reports": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/client-reports/settings": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/client-reports/[reportId]": { id: (c) => c.m07.multiVatProject, reportId: (c) => c.m07.clientReport },
  "/api/projects/[id]/client-reports/[reportId]/pdf": { id: (c) => c.m07.multiVatProject, reportId: (c) => c.m07.clientReport },
  "/api/projects/[id]/client-reports/[reportId]/send": { id: (c) => c.m07.multiVatProject, reportId: (c) => c.m07.clientReport },
  "/api/projects/[id]/loading-slips": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/site-sheet": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/site-sheet/pdf": { id: (c) => c.m07.multiVatProject },
  "/api/projects/[id]/site-sheet/send": { id: (c) => c.m07.multiVatProject },
  // Client spec 21 Dec 2026 §5: purchasing & stock.
  "/api/price-requests/[id]": { id: (c) => c.m07.priceRequest },
  "/api/price-requests/[id]/suppliers/[supplierId]/offer": { id: (c) => c.m07.priceRequest, supplierId: (c) => c.suppliers[0] },
  "/api/price-requests/[id]/suppliers/[supplierId]/offer/read": { id: (c) => c.m07.priceRequest, supplierId: (c) => c.suppliers[0] },
  "/api/price-requests/[id]/suppliers/[supplierId]/offer/file": { id: (c) => c.m07.priceRequest, supplierId: (c) => c.suppliers[0] },
  "/api/price-requests/[id]/suppliers/[supplierId]/accept": { id: (c) => c.m07.priceRequest, supplierId: (c) => c.suppliers[0] },
  "/api/price-requests/[id]/suppliers/[supplierId]/decline": { id: (c) => c.m07.priceRequest, supplierId: (c) => c.suppliers[0] },
  "/api/projects/[id]/material-check": { id: (c) => c.m07.multiVatProject },
  "/api/purchase-orders/[id]/goods-receipt": { id: (c) => c.purchaseOrders.sent },
  "/api/purchase-orders/[id]/receipts/[receiptId]/photo": { id: (c) => c.purchaseOrders.sent, receiptId: (c) => c.m07.poReceipt },
  "/api/purchase-orders/[id]/receipts/[receiptId]/signature": { id: (c) => c.purchaseOrders.sent, receiptId: (c) => c.m07.poReceipt },
  "/api/suppliers/[id]/catalogue": { id: (c) => c.suppliers[0] },
  "/api/suppliers/[id]/catalogue/import": { id: (c) => c.suppliers[0] },
  "/api/suppliers/[id]/catalogue/[itemId]": { id: (c) => c.suppliers[0], itemId: (c) => c.m07.supplierCatalogueItem },
  "/api/projects/[id]/daily-reports": { id: (c) => c.projects.completed },
  "/api/projects/[id]/daily-reports/pdf": { id: (c) => c.projects.completed },
  "/api/projects/[id]/daily-reports/[date]": { id: (c) => c.projects.completed, date: (c) => c.isolation.dailyReportDay },
  "/api/projects/[id]/daily-reports/[date]/pdf": { id: (c) => c.projects.completed, date: (c) => c.isolation.dailyReportDay },
  "/api/projects/[id]/daily-reports/[date]/unlock": { id: (c) => c.projects.completed, date: (c) => c.isolation.dailyReportDay },
  "/api/projects/[id]/daily-reports/[date]/validate": { id: (c) => c.projects.completed, date: (c) => c.isolation.dailyReportDay },
  "/api/purchase-orders/[id]/supplier-invoices": { id: (c) => c.purchaseOrders.sent },
  // end garage / daily reports
  // Universal Planning and Fleet & equipment (spec 18 Dec 2026).
  "/api/planning/bookings/[ref]": { ref: (c) => `assignment:${c.planning.technicianToday}` },
  "/api/settings/users/[id]/planning-profile": { id: (c) => c.users.technician?.id ?? "" },
  "/api/teams/[id]": { id: (c) => c.isolation.team },
  "/api/fleet/[id]": { id: (c) => c.isolation.fleetResource },
  "/api/fleet/[id]/assignments": { id: (c) => c.isolation.fleetResource },
  "/api/fleet/[id]/documents": { id: (c) => c.isolation.fleetResource },
  "/api/fleet/[id]/documents/[documentId]": { id: (c) => c.isolation.fleetResource, documentId: (c) => c.isolation.fleetDocument },
  "/api/fleet/[id]/documents/[documentId]/download": { id: (c) => c.isolation.fleetResource, documentId: (c) => c.isolation.fleetDocument },
  "/api/fleet/[id]/documents/upload-url": { id: (c) => c.isolation.fleetResource },
  // Human resources (client request 29 Dec 2026).
  "/api/hr/employees/[id]": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/absences": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/absences/[absenceId]": { id: (c) => c.isolation.employee, absenceId: (c) => c.isolation.employeeAbsence },
  "/api/hr/employees/[id]/accidents": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/accidents/[accidentId]": { id: (c) => c.isolation.employee, accidentId: (c) => c.isolation.employeeAccident },
  "/api/hr/employees/[id]/credentials": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/credentials/[credentialId]": { id: (c) => c.isolation.employee, credentialId: (c) => c.isolation.employeeCredential },
  "/api/hr/employees/[id]/documents": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/documents/[documentId]": { id: (c) => c.isolation.employee, documentId: (c) => c.isolation.employeeDocument },
  "/api/hr/employees/[id]/documents/[documentId]/download": { id: (c) => c.isolation.employee, documentId: (c) => c.isolation.employeeDocument },
  "/api/hr/employees/[id]/documents/upload-url": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/visits": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/visits/[visitId]": { id: (c) => c.isolation.employee, visitId: (c) => c.isolation.employeeVisit },
  "/api/hr/me/documents/[documentId]/download": { documentId: (c) => c.isolation.employeeDocument },
  "/api/hr/employees/[id]/admin": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/schedule": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/cost-rate": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/departure": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/leave": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/pay": { id: (c) => c.isolation.employee },
  "/api/hr/employees/[id]/pay/[payId]": { id: (c) => c.isolation.employee, payId: (c) => c.isolation.employeePay },
  "/api/hr/time/[shiftId]": { shiftId: (c) => c.isolation.employeeShift },
  "/api/hr/time/[shiftId]/reopen": { shiftId: (c) => c.isolation.employeeShift },
  // end Universal Planning
};

/** Param names in a URL template, e.g. "/api/clients/[id]/notes" → ["id"]. */
export function paramNames(url: string): string[] {
  return [...url.matchAll(/\[(?:\.\.\.)?([^\]]+)\]/g)].map((match) => match[1]);
}

/** Params of `url` that the map does not cover (empty = fully mapped). */
export function unmappedParams(url: string): string[] {
  const mapped = ID_PARAMS[url] ?? {};
  return paramNames(url).filter((name) => !(name in mapped));
}

/** Fills the URL template with `company`'s seed ids. Throws on an unmapped param or an empty id. */
export function fillWithSeedIds(url: string, company: SeedCompany): string {
  const mapped = ID_PARAMS[url] ?? {};
  return url.replace(/\[(?:\.\.\.)?([^\]]+)\]/g, (_whole, name: string) => {
    const picker = mapped[name];
    if (!picker) throw new Error(`Unmapped param [${name}] in ${url}: register it in tests/security/id-params.ts`);
    const value = picker(company);
    if (!value) throw new Error(`Seed has no id for [${name}] in ${url} (company ${company.key})`);
    return value;
  });
}
