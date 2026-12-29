/**
 * Human resources (client request 29 Dec 2026), pure rules: who sees the HR module by default, the dated list of the
 * dashboard, page access, the birthday of 29 February, and EN / FR texts.
 */
import { hrCount } from "@/components/hr/shared";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { nextBirthday } from "@/db/repository/hr-dashboard";
import { isAlwaysConfidential } from "@/db/repository/hr-documents";
import { ROLE_MATRIX_MODULES } from "@/db/repository/role-matrix";
import { feedbackModuleKey } from "@/lib/feedback/constants";
import * as C from "@/lib/hr/constants";
import { collectHrDeadlines, pendingNextVisit } from "@/lib/hr/deadlines";
import { teamOf } from "@/lib/hr/team";
import { hrMessages } from "@/lib/i18n/hr-messages";
import { translate } from "@/lib/i18n/messages";
import { hasModuleActionAccess } from "@/lib/module-access";
import { GARAGE_NAV_GROUPS, NAV_GROUPS } from "@/lib/navigation/sidebar-groups";
import { APP_ROLES, type PermissionModuleAction } from "@/lib/permissions";
import { canAccessCrmPath } from "@/lib/route-access";
import { accidentSchema, createEmployeeSchema, credentialSchema, updateEmployeeSchema, visitSchema } from "@/validators/hr.schema";

const TODAY = "2026-12-29";

describe("HR permissions", () => {
  const actions: PermissionModuleAction[] = ["view", "create", "edit", "delete", "export", "manage"];
  it("are for administrators only until the role matrix opens them", () => {
    for (const moduleKey of ["hr", "hrConfidential"] as const) {
      expect(ROLE_MATRIX_MODULES).toContain(moduleKey);
      for (const role of APP_ROLES) for (const action of actions) expect(hasModuleActionAccess({ role, moduleKey, action }), `${role} ${moduleKey} ${action}`).toBe(role === "administrator" || role === "super_admin");
    }
  });

  it("open the working hours to the managers too, without the employee files", () => {
    for (const role of APP_ROLES) expect(hasModuleActionAccess({ role, moduleKey: "hrTime", action: "manage" }), role).toBe(["administrator", "super_admin", "manager"].includes(role));
    // Everyone's hours: administrators only; the others follow their own team.
    for (const role of APP_ROLES) expect(hasModuleActionAccess({ role, moduleKey: "hrTimeAll", action: "view" }), role).toBe(["administrator", "super_admin"].includes(role));
    expect(canAccessCrmPath("/hr/time", "manager", null, { businessCenter: true })).toBe(true);
    expect(canAccessCrmPath("/hr/employees", "manager", null, { businessCenter: true })).toBe(false);
    expect(canAccessCrmPath("/hr/time", "technician", null, { businessCenter: true })).toBe(false);
  });

  it("open /hr with hr:view and /my-hr to every member, in every sector", () => {
    expect(canAccessCrmPath("/hr/employees", "administrator", null, { businessCenter: true, construction: false })).toBe(true);
    expect(canAccessCrmPath("/hr", "manager", null, { businessCenter: true })).toBe(false);
    expect(canAccessCrmPath("/hr", "administrator", null, { businessCenter: false })).toBe(false);
    expect(canAccessCrmPath("/my-hr", "technician", null, { businessCenter: true })).toBe(true);
    // « My HR space » is for everyone: with the dashboard and the calendar, not in the administration group.
    for (const groups of [NAV_GROUPS, GARAGE_NAV_GROUPS]) {
      expect(groups.find((group) => group.key === "internal")?.entries).toEqual(expect.arrayContaining(["hr", "hrTime"]));
      expect(groups.filter((group) => (group.entries as readonly string[]).includes("myHr")).map((group) => group.key)).toEqual(["workspace"]);
    }
  });
});

describe("dates to follow", () => {
  it("knows due, overdue and still valid", () => {
    expect(C.dueState("2026-12-28", 60, TODAY)).toBe("overdue");
    expect(C.dueState(TODAY, 0, TODAY)).toBe("due");
    expect(C.dueState("2027-02-27", 60, TODAY)).toBe("due");
    expect(C.dueState("2027-02-28", 60, TODAY)).toBe("ok");
    expect(C.dueState(null, 60, TODAY)).toBe("ok");
  });

  it("lists what needs attention in date order, without people who left", () => {
    const rows = collectHrDeadlines({
      today: TODAY,
      employees: [{ _id: "e1", trialEndDate: "2027-01-05", contractEndDate: "2027-06-30" }],
      credentials: [
        { _id: "c1", employeeId: "e1", kind: "driving_licence", status: "completed", title: "Licence C", obtainedOn: null, expiresOn: "2026-12-01", leadDays: 60 },
        { _id: "c2", employeeId: "e1", kind: "training", status: "planned", title: "First aid", obtainedOn: "2027-01-10", expiresOn: null, leadDays: 60 },
        { _id: "c3", employeeId: "gone", kind: "qualification", status: "completed", title: "Crane", obtainedOn: null, expiresOn: "2026-01-01", leadDays: 60 },
      ],
      visits: [{ _id: "v1", employeeId: "e1", status: "done", visitDate: "2025-01-10", nextDueDate: "2027-01-10" }],
      accidents: [
        { _id: "a1", employeeId: "e1", status: "reported", occurredOn: "2026-12-20" },
        { _id: "a2", employeeId: "e1", status: "declared", occurredOn: "2026-12-21" },
      ],
    });
    expect(rows.map((row) => [row.kind, row.state])).toEqual([["driving_licence", "overdue"], ["accident", "overdue"], ["trial_end", "due"], ["planned_training", "due"], ["next_visit", "due"]]);
  });

  it("asks for the next check-up only while none is booked or done since", () => {
    const done = { _id: "v1", employeeId: "e1", status: "done" as const, visitDate: "2025-01-10", nextDueDate: "2027-01-10" };
    expect(pendingNextVisit([done])?._id).toBe("v1");
    expect(pendingNextVisit([done, { ...done, _id: "v2", status: "planned", visitDate: "2027-01-05", nextDueDate: null }])).toBeNull();
    expect(pendingNextVisit([done, { ...done, _id: "v3", visitDate: "2026-06-01", nextDueDate: null }])).toBeNull();
  });

  it("finds the next birthday, 29 February included", () => {
    expect(nextBirthday("1990-12-29", TODAY)).toBe("2026-12-29");
    expect(nextBirthday("1990-01-03", TODAY)).toBe("2027-01-03");
    expect(nextBirthday("1992-02-29", TODAY)).toBe("2027-02-28");
    expect(nextBirthday("1992-02-29", "2028-01-15")).toBe("2028-02-29");
  });
});

describe("the team of a manager", () => {
  const person = (_id: string, managerId: string | null = null) => ({ _id, userId: `u-${_id}`, managerId });
  const people = [person("boss"), person("lead", "boss"), person("worker", "lead"), person("mate"), { _id: "noAccount", userId: null, managerId: "lead" }, person("loopA", "loopB"), person("loopB", "loopA")];

  it("is everyone below them and the crew they lead, never themselves", () => {
    expect(teamOf("u-boss", people, []).sort()).toEqual(["lead", "noAccount", "worker"]);
    expect(teamOf("u-lead", people, [{ leaderUserId: "u-lead", memberUserIds: ["u-lead", "u-mate"] }, { leaderUserId: "u-boss", memberUserIds: ["u-boss"] }]).sort()).toEqual(["mate", "noAccount", "worker"]);
    expect(teamOf("u-mate", people, [])).toEqual([]);
    expect(teamOf("stranger", people, [])).toEqual([]);
    // Two people set as each other's manager by mistake: no endless loop.
    expect(teamOf("u-loopA", people, [])).toEqual(["loopB"]);
  });
});

describe("HR input", () => {
  it("keeps health and accident files confidential", () => {
    expect(isAlwaysConfidential({ category: "medical" })).toBe(true);
    expect(isAlwaysConfidential({ category: "other", relatedType: "accident" })).toBe(true);
    expect(isAlwaysConfidential({ category: "certificate", relatedType: "credential" })).toBe(false);
  });

  it("empties blank fields and refuses impossible dates", () => {
    expect(createEmployeeSchema.parse({ firstName: " Ana ", lastName: "Costa", email: "", birthDate: "", userId: "", weeklyHours: "" })).toEqual({ firstName: "Ana", lastName: "Costa", email: null, birthDate: null, userId: null, weeklyHours: null });
    expect(createEmployeeSchema.safeParse({ firstName: "Ana", lastName: "Costa", startDate: "2026-02-01", trialEndDate: "2026-01-01" }).success).toBe(false);
    expect(createEmployeeSchema.safeParse({ firstName: "Ana", lastName: "Costa", birthDate: "2026-02-31" }).success).toBe(false);
    // A new file needs both names; an older one without a last name can still be changed.
    expect(createEmployeeSchema.safeParse({ firstName: "Ana", lastName: " " }).success).toBe(false);
    expect(updateEmployeeSchema.parse({ jobTitle: "Foreman" })).toEqual({ jobTitle: "Foreman" });
    expect(credentialSchema.safeParse({ kind: "driving_licence", title: "Licence", categories: [] }).success).toBe(false);
    expect(visitSchema.safeParse({ kind: "periodic", visitDate: "" }).success).toBe(false);
    expect(accidentSchema.safeParse({ occurredOn: "2026-12-01", description: "Fall", recordAbsence: true }).success).toBe(false);
  });

  it("splits a member's name", () => {
    expect(C.splitName("Jean  Paul Muller")).toEqual({ firstName: "Jean", lastName: "Paul Muller" });
    expect(C.splitName("Roberto")).toEqual({ firstName: "Roberto", lastName: "" });
  });
});

describe("HR texts", () => {
  const flatten = (value: unknown, prefix = ""): Array<[string, unknown]> => (value && typeof value === "object" ? Object.entries(value).flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key)) : [[prefix, value]]);
  const vars = (text: unknown) => [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join();
  const en = new Map(flatten(hrMessages.en));
  const fr = new Map(flatten(hrMessages.fr));

  it("exist in both languages with the same placeholders", () => {
    expect([...fr.keys()].sort()).toEqual([...en.keys()].sort());
    for (const [key, text] of en) {
      expect(String(text).trim() && String(fr.get(key)).trim(), key).toBeTruthy();
      expect(vars(fr.get(key)), key).toBe(vars(text));
    }
  });

  it("cover every value of the lists, and use a namespace of their own", () => {
    const groups: Record<string, readonly string[]> = { contractTypes: C.CONTRACT_TYPES, credentialKinds: C.CREDENTIAL_KINDS, credentialStatuses: C.CREDENTIAL_STATUSES, visitKinds: C.VISIT_KINDS, visitStatuses: C.VISIT_STATUSES, outcomes: C.VISIT_OUTCOMES, severities: C.ACCIDENT_SEVERITIES, accidentStatuses: C.ACCIDENT_STATUSES, documentCategories: C.HR_DOCUMENT_CATEGORIES, languages: C.LANGUAGE_CODES, levels: C.LANGUAGE_LEVELS, payKinds: C.PAY_KINDS, payPeriods: C.PAY_PERIODS, taxClasses: C.TAX_CLASSES, maritalStatuses: C.MARITAL_STATUSES, ademMeasures: C.ADEM_MEASURES, shiftStatuses: C.SHIFT_STATUSES, claimStatuses: ["submitted", "approved", "reimbursed", "closed"] };
    for (const [group, values] of Object.entries(groups)) for (const value of values) expect(en.has(`hr.${group}.${value}`), `${group}.${value}`).toBe(true);
    for (const kind of ["credential", "visit", "next_visit", "trial_end", "contract_end", "permit", "adem_end"]) expect(en.has(`hr.notification.${kind}Title`), kind).toBe(true);
    for (const type of ["hr_deadline", "hr_profile_updated", "hr_document_submitted", "hr_accident_reported", "hr_document_shared", "hr_expense_submitted"]) {
      for (const locale of ["en", "fr"] as const) expect(JSON.stringify(readFileSync(path.join(process.cwd(), "lib/i18n/messages.ts"), "utf8").match(new RegExp(`${type}: `, "g"))), locale).toBe(JSON.stringify([`${type}: `, `${type}: `]));
    }
    expect(translate("fr", "hr.title")).toBe("Ressources humaines");
    expect(translate("fr", `feedback.modules.${feedbackModuleKey("/hr/employees")}`)).toBe("Ressources humaines");
  });

  it("writes singular and plural, never « (s) »", () => {
    expect([0.5, 1, 1.5, 2].map((count) => hrCount("fr", "absences.days", count))).toEqual(["0,5 jour ouvré", "1 jour ouvré", "1,5 jour ouvré", "2 jours ouvrés"]);
    expect([0.5, 1, 2].map((count) => hrCount("en", "leave.count", count))).toEqual(["0.5 days", "1 day", "2 days"]);
    for (const [key, text] of [...en, ...fr]) expect(String(text), key).not.toMatch(/\w\(s\)/);
    const plurals = [...en.keys()].filter((key) => key.endsWith(".other") && en.has(key.replace(/other$/, "one"))).map((key) => key.replace(/^hr\.|\.other$/g, ""));
    for (const file of ["components/hr/HrOverview.tsx", "components/hr/HrPay.tsx", "app/(crm)/hr/page.tsx", "app/(crm)/hr/time/page.tsx", "app/(crm)/hr/payslips/page.tsx"]) {
      for (const match of readFileSync(path.join(process.cwd(), file), "utf8").matchAll(/hrCount\(locale, '([\w.]+)'/g)) expect(plurals, file).toContain(match[1]);
    }
  });

  it("every text used by the code exists", () => {
    const files = ["components/hr/EmployeeForm.tsx", "components/hr/HrDocuments.tsx", "components/hr/HrFormPanel.tsx", "components/hr/HrOverview.tsx", "components/hr/HrPeople.tsx", "components/hr/HrRecords.tsx", "components/hr/DeleteButton.tsx", "components/hr/shared.tsx", "app/(crm)/hr/page.tsx", "app/(crm)/hr/employees/page.tsx", "app/(crm)/hr/employees/[id]/page.tsx", "app/(crm)/my-hr/page.tsx", "components/hr/HrTime.tsx", "components/hr/HrPay.tsx", "app/(crm)/hr/time/page.tsx", "app/(crm)/hr/payslips/page.tsx"];
    const missing: string[] = [];
    for (const file of files) {
      const source = readFileSync(path.join(process.cwd(), file), "utf8");
      for (const match of source.matchAll(/\bt\('([\w.]+)'/g)) if (!en.has(`hr.${match[1]}`)) missing.push(`${file}: ${match[1]}`);
      for (const match of source.matchAll(/\bf\('(\w+)'\)/g)) if (!en.has(`hr.form.${match[1]}`)) missing.push(`${file}: form.${match[1]}`);
    }
    for (const file of ["hr-employee", "hr-records", "hr-documents", "hr-time", "hr-expenses"]) {
      const source = readFileSync(path.join(process.cwd(), `db/repository/${file}.ts`), "utf8");
      for (const match of source.matchAll(/hrFail\(\d+, "(\w+)"/g)) if (!en.has(`hr.errors.${match[1]}`)) missing.push(`${file}: errors.${match[1]}`);
    }
    for (const match of readFileSync(path.join(process.cwd(), "validators/hr.schema.ts"), "utf8").matchAll(/\bv\("(\w+)"\)/g)) if (!en.has(`hr.validation.${match[1]}`)) missing.push(`validation.${match[1]}`);
    expect(missing).toEqual([]);
  });
});
