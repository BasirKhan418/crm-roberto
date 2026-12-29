/**
 * M10/B4: central registry of every tenant collection (a Mongoose model with a `companyId` path), used by the
 * per-company export (lib/exports/company-export.ts). Legacy models (M01 §2) and every M02–M09 model.
 *
 * tests/unit/exports/tenant-collections.test.ts imports every file of db/models and FAILS when a model with a
 * `companyId` path is neither listed here nor in TENANT_COLLECTION_EXCLUSIONS (with a reason). Adding a model with a
 * companyId therefore forces a decision: export it (add a row) or exclude it (add a reason).
 *
 * Secrets never leave the platform: lib/exports/export-format.ts redactSecrets() drops every key that looks like a
 * secret (password, token, secret, session, OTP, *Hash, push keys) at any depth of every document; `omitFields` lists
 * the extra top-level fields of one model that are dropped as well (e.g. a push endpoint, a capability URL).
 */
import type { Model } from "mongoose";

import AbsenceRequest from "@/db/models/AbsenceRequest";
import ActivityLog from "@/db/models/Activity";
import Amendment from "@/db/models/Amendment";
import AuditLog from "@/db/models/AuditLog";
import CalendarEvent from "@/db/models/CalendarEvent";
import Catalogue from "@/db/models/Catelogue";
import ChecklistTemplate from "@/db/models/ChecklistTemplate";
import Client from "@/db/models/Client";
import ClientAttachment from "@/db/models/ClientAttachment";
import PortalAccess from "@/db/models/PortalAccess";
import TyreSet from "@/db/models/TyreSet";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import WorkshopResource from "@/db/models/WorkshopResource";
import Team from "@/db/models/Team";
import VehicleReception from "@/db/models/VehicleReception";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Company from "@/db/models/Company";
import CompanyProfile from "@/db/models/CompanyProfile";
import CompanySettings from "@/db/models/CompanySettings";
import CompanySubscription from "@/db/models/CompanySubscription";
import CompanyUsage from "@/db/models/CompanyUsage";
import CompletionReport from "@/db/models/CompletionReport";
import ConnectionLog from "@/db/models/ConnectionLog";
import Counter from "@/db/models/Counter";
import CustomFieldDefinition from "@/db/models/CustomFieldDefinition";
import DecisionLog from "@/db/models/DecisionLog";
import Document from "@/db/models/Document";
import Expense from "@/db/models/Expense";
import Feedback from "@/db/models/Feedback";
import ExpenseAttachment from "@/db/models/ExpenseAttachment";
import ExpenseCategory from "@/db/models/ExpenseCategory";
import ExpensePaymentLine from "@/db/models/ExpensePaymentLine";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import Interaction from "@/db/models/Interaction";
import Invoice from "@/db/models/Invoice";
import InvoiceSchedule from "@/db/models/InvoiceSchedule";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Note from "@/db/models/Note";
import ClientProgressReport from "@/db/models/ClientProgressReport";
import LoadingSlip from "@/db/models/LoadingSlip";
import DocumentCategoryModel from "@/db/models/DocumentCategory";
import FleetAssignment from "@/db/models/FleetAssignment";
import PriceRequest from "@/db/models/PriceRequest";
import SupplierCatalogueItem from "@/db/models/SupplierCatalogueItem";
import StatementTemplate from "@/db/models/StatementTemplate";
import DocumentSend from "@/db/models/DocumentSend";
import Notification from "@/db/models/Notification";
import NotificationThrottle from "@/db/models/NotificationThrottle";
import Payment from "@/db/models/Payment";
import ProgressEntry from "@/db/models/ProgressEntry";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import ProjectDailyReport from "@/db/models/ProjectDailyReport";
import ProjectMedia from "@/db/models/ProjectMedia";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import PushSubscription from "@/db/models/PushSubscription";
import Quote from "@/db/models/Quote";
import QuoteSequence from "@/db/models/QuoteSequence";
import QuoteSignature from "@/db/models/QuoteSignature";
import ReminderLog from "@/db/models/ReminderLog";
import ReminderRule from "@/db/models/ReminderRule";
import ReminderSettings from "@/db/models/ReminderSettings";
import RoleMatrix from "@/db/models/RoleMatrix";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import ShareLink from "@/db/models/ShareLink";
import StockMovement from "@/db/models/StockMovement";
import StripeConnect from "@/db/models/StripeConnect";
import Supplier from "@/db/models/Supplier";
import Task from "@/db/models/Task";
import TenderDocument from "@/db/models/TenderDocument";
import Ticket from "@/db/models/Ticket";
import TicketAttachment from "@/db/models/TicketAttachment";
import TicketMessage from "@/db/models/TicketMessage";
import TimeEntry from "@/db/models/TimeEntry";
import Employee from "@/db/models/Employee";
import EmployeeCredential from "@/db/models/EmployeeCredential";
import EmployeeDocument from "@/db/models/EmployeeDocument";
import EmployeeHealthVisit from "@/db/models/EmployeeHealthVisit";
import EmployeePay from "@/db/models/EmployeePay";
import WorkShift from "@/db/models/WorkShift";
import WorkplaceAccident from "@/db/models/WorkplaceAccident";
import TrialUsage from "@/db/models/TrialUsage";
import UsageCounter from "@/db/models/UsageCounter";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyModel = Model<any>;

export type TenantCollectionEntry = {
  /** Mongoose model name (mongoose.modelNames()). */
  modelName: string;
  model: AnyModel;
  /** Extra top-level fields dropped from every exported document of this model (on top of redactSecrets). */
  omitFields?: string[];
};

function entry(model: AnyModel, omitFields?: string[]): TenantCollectionEntry {
  return { modelName: model.modelName, model, ...(omitFields ? { omitFields } : {}) };
}

/** Every exported tenant collection, filtered by `{ companyId }` (alphabetical by model name). */
export const TENANT_COLLECTIONS: TenantCollectionEntry[] = [
  entry(AbsenceRequest),
  // Human resources (29 Dec 2026)
  entry(Employee),
  entry(EmployeeCredential),
  entry(EmployeeDocument),
  entry(EmployeeHealthVisit),
  entry(WorkplaceAccident),
  entry(EmployeePay),
  entry(WorkShift),
  entry(ActivityLog),
  entry(Amendment),
  entry(AuditLog),
  entry(CalendarEvent),
  entry(Catalogue),
  entry(ChecklistTemplate),
  entry(Client),
  entry(ClientAttachment),
  // Garage sector: customer vehicles and their maintenance reminders.
  entry(Vehicle),
  entry(VehicleReminder),
  entry(WorkshopResource),
  // Universal Planning (18 Dec 2026): teams of the planner.
  entry(Team),
  entry(VehicleReception),
  entry(InsuranceClaim),
  entry(TyreSet),
  entry(PortalAccess),
  entry(CompanyProfile),
  entry(CompanySettings),
  entry(CompanySubscription),
  entry(CompanyUsage),
  entry(CompletionReport),
  entry(ConnectionLog),
  entry(Counter),
  entry(CustomFieldDefinition),
  entry(DecisionLog),
  entry(Document),
  entry(Expense),
  entry(ExpenseAttachment),
  entry(ExpenseCategory),
  entry(ExpensePaymentLine),
  entry(ExternalParticipant),
  entry(Feedback),
  entry(Interaction),
  entry(Invoice),
  entry(InvoiceSchedule),
  entry(Material),
  entry(MaterialRequirement),
  entry(Note),
  entry(ClientProgressReport),
  entry(LoadingSlip),
  entry(DocumentCategoryModel),
  entry(FleetAssignment),
  entry(PriceRequest),
  entry(SupplierCatalogueItem),
  entry(StatementTemplate),
  entry(DocumentSend),
  entry(Notification),
  entry(NotificationThrottle),
  entry(Payment),
  entry(ProgressEntry),
  entry(Project),
  entry(ProjectAssignment),
  entry(ProjectChecklist),
  entry(ProjectDailyReport),
  entry(ProjectMedia),
  entry(ProjectMessage),
  entry(ProjectThread),
  entry(PurchaseOrder),
  // The push endpoint is a capability URL (anyone holding it can push to the device); keys.* go via redactSecrets.
  entry(PushSubscription, ["endpoint", "keys"]),
  entry(Quote),
  entry(QuoteSequence),
  entry(QuoteSignature),
  entry(ReminderLog),
  entry(ReminderRule),
  entry(ReminderSettings),
  entry(RoleMatrix),
  entry(ScheduledNotification),
  entry(ShareLink),
  entry(StockMovement),
  entry(StripeConnect),
  entry(Supplier),
  entry(Task),
  entry(TenderDocument),
  entry(Ticket),
  entry(TicketAttachment),
  entry(TicketMessage),
  entry(TimeEntry),
  entry(TrialUsage),
  entry(UsageCounter),
  // Users of the company: password, invitation / calendar-feed token hashes go via redactSecrets (any depth).
  entry(User, ["password", "invitationTokenHash", "calendarFeedTokenHash"]),
  entry(WorkItem),
  entry(WorkflowDefinition),
];

/** The Company document itself (filtered by `_id`), exported as data/<its collection>.json. */
export const COMPANY_COLLECTION: TenantCollectionEntry = entry(Company);

/**
 * Models with a companyId path that are deliberately NOT exported, each with its reason
 * (checked by tests/unit/exports/tenant-collections.test.ts).
 */
export const TENANT_COLLECTION_EXCLUSIONS: Record<string, string> = {
  CompanyExport:
    "Export bookkeeping of the platform (status, storage key of earlier ZIPs); not company business data and would nest exports.",
  CompanyRegistration:
    "Pre-company sign-up record of the public registration (verification code and password hashes, review state); the company is linked only once created, and its data lives in Company / User.",
};

/** Model names covered by the registry (exported or excluded). */
export function registeredTenantModelNames(): Set<string> {
  return new Set([...TENANT_COLLECTIONS.map((item) => item.modelName), ...Object.keys(TENANT_COLLECTION_EXCLUSIONS)]);
}
