import mongoose, { type Model } from "mongoose";

import { ADEM_MEASURES, CONTRACT_TYPES, LANGUAGE_CODES, LANGUAGE_LEVELS, MARITAL_STATUSES, TAX_CLASSES } from "@/lib/hr/constants";

/**
 * Human resources (client request 29 Dec 2026): the file of an employee. It exists without a user account; `userId`
 * links it to one (one file per account and company), which opens the self-service page and brings in the absences,
 * the planning and the equipment of that account. Read with hr:view; `nationalId` with hrConfidential:view only.
 * Calendar days are stored at 00:00 UTC. `leftAt` = the person left the company (the file is kept, never deleted here).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;
const text = (maxlength: number) => ({ type: String, default: null, trim: true, maxlength });

const EmployeeSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    userId: { type: ObjectId, ref: "User", default: null },
    employeeNumber: { type: String, required: true, trim: true, maxlength: 30 },
    firstName: { type: String, required: true, trim: true, maxlength: 80 },
    lastName: { type: String, default: "", trim: true, maxlength: 80 },
    email: { type: String, default: null, trim: true, lowercase: true, maxlength: 200 },
    phone: text(40),
    address: {
      type: new mongoose.Schema({ street: text(200), postalCode: text(20), city: text(100), country: text(60) }, { _id: false }),
      default: () => ({}),
    },
    birthDate: { type: Date, default: null },
    nationality: text(60),
    nationalId: text(40),
    jobTitle: text(120),
    departmentKey: text(60),
    managerId: { type: ObjectId, ref: "Employee", default: null },
    contractType: { type: String, enum: CONTRACT_TYPES, default: "permanent" },
    startDate: { type: Date, default: null },
    trialEndDate: { type: Date, default: null },
    contractEndDate: { type: Date, default: null },
    weeklyHours: { type: Number, default: null, min: 0, max: 80 },
    notes: text(2000),
    languages: {
      type: [new mongoose.Schema({ code: { type: String, enum: LANGUAGE_CODES, required: true }, level: { type: String, enum: LANGUAGE_LEVELS, required: true } }, { _id: false })],
      default: [],
    },
    emergencyContacts: {
      type: [new mongoose.Schema({ name: { type: String, required: true, trim: true, maxlength: 120 }, relation: text(60), phone: { type: String, required: true, trim: true, maxlength: 40 }, secondPhone: text(40) }, { _id: false })],
      default: [],
    },
    /** Tax, ADEM and work permit (Luxembourg). CONFIDENTIAL: hrConfidential:view, and the employee for their own. */
    admin: {
      type: new mongoose.Schema(
        {
          taxClass: { type: String, enum: [...TAX_CLASSES, null], default: null },
          taxCardNumber: text(60),
          taxRate: { type: Number, default: null, min: 0, max: 100 },
          maritalStatus: { type: String, enum: [...MARITAL_STATUSES, null], default: null },
          dependentChildren: { type: Number, default: null, min: 0, max: 30 },
          iban: text(42),
          ademRegistered: { type: Boolean, default: false },
          ademMeasure: { type: String, enum: [...ADEM_MEASURES, null], default: null },
          ademReference: text(80),
          ademUntil: { type: Date, default: null },
          permitType: text(120),
          permitNumber: text(80),
          permitExpiresOn: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: () => ({}),
    },
    /** Weekly working hours of the person; null = the company's working time (Settings → Planning). */
    schedule: {
      type: [new mongoose.Schema({ day: { type: Number, required: true, min: 1, max: 7 }, start: { type: String, required: true }, end: { type: String, required: true }, breakMinutes: { type: Number, default: 0, min: 0, max: 600 } }, { _id: false })],
      default: null,
    },
    /** Days of leave per year, with what was carried over from the year before. */
    leaveRights: {
      type: [new mongoose.Schema({ year: { type: Number, required: true }, days: { type: Number, required: true, min: 0, max: 366 }, carryOver: { type: Number, default: 0, min: 0, max: 366 } }, { _id: false })],
      default: [],
    },
    /** Reminders already sent for the current dates (cleared when the date changes). */
    permitNotifiedAt: { type: Date, default: null },
    ademNotifiedAt: { type: Date, default: null },
    trialNotifiedAt: { type: Date, default: null },
    contractNotifiedAt: { type: Date, default: null },
    leftAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true, minimize: false }
);

EmployeeSchema.index({ companyId: 1, leftAt: 1, lastName: 1 });
EmployeeSchema.index({ companyId: 1, employeeNumber: 1 }, { unique: true, name: "employee_number_company" });
EmployeeSchema.index({ companyId: 1, userId: 1 }, { unique: true, name: "employee_user_company", partialFilterExpression: { userId: { $type: "objectId" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Employee: Model<any> = mongoose.models.Employee || mongoose.model("Employee", EmployeeSchema);
export default Employee;
