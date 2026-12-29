/** Human resources (29 Dec 2026): API shapes shared by the repositories and the pages (client-safe). Days are YYYY-MM-DD. */
import type { ScheduleDay, TimeTotals } from "@/lib/hr/time";
import type { ACCIDENT_SEVERITIES, ADEM_MEASURES, MARITAL_STATUSES, PayKind, PayPeriod, ShiftStatus, TAX_CLASSES, AccidentStatus, ContractType, CredentialKind, CredentialStatus, DueState, HrDocumentCategory, HrRelatedType, LANGUAGE_CODES, LANGUAGE_LEVELS, VISIT_KINDS, VISIT_OUTCOMES, VisitStatus } from "@/lib/hr/constants";
import type { HrDeadline } from "@/lib/hr/deadlines";

export type EmployeeAddress = { street: string | null; postalCode: string | null; city: string | null; country: string | null };
export type EmergencyContact = { name: string; relation: string | null; phone: string; secondPhone: string | null };
export type EmployeeLanguage = { code: (typeof LANGUAGE_CODES)[number]; level: (typeof LANGUAGE_LEVELS)[number] };
export type LinkedAccount = { _id: string; name: string; email: string | null; role: string; active: boolean };

export type EmployeeListItem = {
  _id: string;
  employeeNumber: string;
  name: string;
  jobTitle: string | null;
  departmentKey: string | null;
  phone: string | null;
  email: string | null;
  contractType: ContractType;
  startDate: string | null;
  leftAt: string | null;
  hasAccount: boolean;
  onLeave: boolean;
  /** Worst state of the employee's qualifications, trainings and licences. */
  credentials: DueState;
};

export type EmployeeView = {
  _id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: EmployeeAddress;
  birthDate: string | null;
  nationality: string | null;
  /** Present with hrConfidential:view only (and for the employee). */
  nationalId?: string | null;
  jobTitle: string | null;
  departmentKey: string | null;
  manager: { _id: string; name: string } | null;
  contractType: ContractType;
  startDate: string | null;
  trialEndDate: string | null;
  contractEndDate: string | null;
  weeklyHours: number | null;
  /** HR notes: never sent to the employee. */
  notes?: string | null;
  languages: EmployeeLanguage[];
  emergencyContacts: EmergencyContact[];
  leftAt: string | null;
  account: LinkedAccount | null;
};

export type CredentialView = { _id: string; employeeId: string; kind: CredentialKind; title: string; issuer: string | null; reference: string | null; categories: string[]; status: CredentialStatus; obtainedOn: string | null; expiresOn: string | null; leadDays: number; notes?: string | null };
export type VisitView = { _id: string; employeeId: string; kind: (typeof VISIT_KINDS)[number]; status: VisitStatus; visitDate: string; visitTime: string | null; provider: string | null; location: string | null; outcome: (typeof VISIT_OUTCOMES)[number] | null; restrictions: string | null; nextDueDate: string | null; notes?: string | null };
export type AccidentView = { _id: string; employeeId: string; status: AccidentStatus; severity: (typeof ACCIDENT_SEVERITIES)[number]; occurredOn: string; occurredTime: string | null; place: string | null; project: { _id: string; label: string } | null; description: string; injury: string | null; witnesses: string | null; stoppageFrom: string | null; stoppageTo: string | null; absenceId: string | null; declaredOn: string | null; declarationReference: string | null; selfReported: boolean; notes?: string | null };
export type HrDocumentView = { _id: string; name: string; fileName: string; mimeType: string; size: number; category: HrDocumentCategory; period: string | null; confidential: boolean; visibleToEmployee: boolean; submittedByEmployee: boolean; relatedType: HrRelatedType | null; relatedId: string | null; addedAt: string };
export type EmployeeAbsence = { _id: string; type: string; status: string; startDate: string; endDate: string; workingDays: number };
export type EmployeeEquipment = { _id: string; name: string; reference: string | null; kind: string };
export type EmployeeAssignment = { _id: string; projectId: string; label: string; startDate: string; endDate: string };

/** Tax, ADEM and work permit (Luxembourg). */
export type EmployeeAdmin = {
  taxClass: (typeof TAX_CLASSES)[number] | null;
  taxCardNumber: string | null;
  taxRate: number | null;
  maritalStatus: (typeof MARITAL_STATUSES)[number] | null;
  dependentChildren: number | null;
  iban: string | null;
  ademRegistered: boolean;
  ademMeasure: (typeof ADEM_MEASURES)[number] | null;
  ademReference: string | null;
  ademUntil: string | null;
  permitType: string | null;
  permitNumber: string | null;
  permitExpiresOn: string | null;
};
export type PayView = { _id: string; employeeId: string; kind: PayKind; label: string | null; amountCents: number; period: PayPeriod; startsOn: string; endsOn: string | null; notes?: string | null };
/** Days: right + carried over − taken (approved, public holidays not counted) = left; pending requests apart. */
export type LeaveBalance = { year: number; days: number; carryOver: number; taken: number; pending: number; left: number; isDefault: boolean };
export type ClaimStatus = "submitted" | "approved" | "reimbursed" | "closed";
export type ClaimView = { _id: string; date: string | null; amountCents: number; paidCents: number; description: string; /** Both languages: the reader chooses. */ category: { en: string; fr: string } | null; status: ClaimStatus };
export type ShiftView = {
  _id: string;
  employeeId: string;
  day: string;
  clockIn: string;
  clockOut: string | null;
  breaks: Array<{ start: string; end: string | null }>;
  breakMinutes: number;
  /** « 08:02 », « 17:10 » in Luxembourg. */
  start: string;
  end: string | null;
  workedMinutes: number;
  pausedMinutes: number;
  onBreak: boolean;
  project: { _id: string; label: string; client: string | null } | null;
  note: string | null;
  source: "self" | "hr";
  status: ShiftStatus;
  /** Very long: probably a forgotten clock-out. */
  toCheck: boolean;
  /** The approved hours are on the project. */
  onProject: boolean;
};
export type TimeTotalsSummary = Omit<TimeTotals, "days">;
export type OwnTime = { open: ShiftView | null; shifts: ShiftView[]; totals: TimeTotals; from: string; to: string };
export type StaffTime = {
  from: string;
  to: string;
  employees: Array<{ _id: string; name: string; employeeNumber: string; departmentKey: string | null; totals: TimeTotalsSummary; toApprove: number; open: boolean }>;
  shifts: ShiftView[];
  /** Hours per project, with its customer. `null` project = no project. */
  projects: Array<{ project: ShiftView["project"]; minutes: number; people: number }>;
};

export type EmployeeFile = {
  employee: EmployeeView;
  credentials: CredentialView[];
  /** Null without hrConfidential:view. */
  visits: VisitView[] | null;
  accidents: AccidentView[] | null;
  documents: HrDocumentView[];
  absences: EmployeeAbsence[];
  leave: LeaveBalance;
  schedule: { custom: boolean; days: ScheduleDay[] };
  /** Null without hrConfidential:view. */
  admin: EmployeeAdmin | null;
  pay: PayView[] | null;
  /** Null when the company does not use the Expenses module. */
  claims: ClaimView[] | null;
  equipment: EmployeeEquipment[];
  assignments: EmployeeAssignment[];
};

export type HrDashboard = {
  counts: { active: number; onLeave: number; toRenew: number; expired: number; withoutAccount: number; visits: number | null; accidentsToDeclare: number | null; membersWithoutFile: number; leaveRequests: number; /** Working days those requests ask for, public holidays left out. */ leaveRequestDays: number; hoursToApprove: number | null };
  deadlines: Array<HrDeadline & { employeeName: string }>;
  onLeave: Array<{ employeeId: string; name: string; type: string; endDate: string }>;
  birthdays: Array<{ employeeId: string; name: string; day: string }>;
  departments: Array<{ key: string | null; count: number }>;
  contracts: Array<{ type: ContractType; count: number }>;
};
