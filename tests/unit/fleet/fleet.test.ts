/**
 * Fleet & equipment (client request 18 Dec 2026): categories, deadline states, the next date of a repeating
 * deadline, the reminder day of the cron pass and the record validation.
 */
import { describe, expect, it } from "vitest";

import { deadlineState, FLEET_CATEGORIES, FLEET_CATEGORY_KINDS, fleetCategoryOf, nextDueDate } from "@/lib/fleet/constants";
import { deadlineReminderDue } from "@/lib/fleet/deadline-pass";
import { WORKSHOP_RESOURCE_KINDS } from "@/lib/garage/constants";
import { updateWorkshopResourceSchema, workshopResourceSchema } from "@/validators/workshop.schema";

describe("fleet categories", () => {
  it("every resource kind belongs to exactly one category", () => {
    for (const kind of WORKSHOP_RESOURCE_KINDS) {
      const owners = FLEET_CATEGORIES.filter((category) => (FLEET_CATEGORY_KINDS[category] as readonly string[]).includes(kind));
      expect(owners, kind).toHaveLength(1);
      expect(fleetCategoryOf(kind)).toBe(owners[0]);
    }
    expect(fleetCategoryOf("company_vehicle")).toBe("vehicles");
    expect(fleetCategoryOf("tool")).toBe("tools");
  });
});

describe("deadlines", () => {
  it("is « due » from the reminder day and « overdue » after the due date", () => {
    expect(deadlineState({ dueDate: "2027-02-01", leadDays: 30 }, "2026-12-18")).toBe("ok");
    expect(deadlineState({ dueDate: "2027-01-10", leadDays: 30 }, "2026-12-18")).toBe("due");
    expect(deadlineState({ dueDate: "2026-12-17", leadDays: 30 }, "2026-12-18")).toBe("overdue");
  });

  it("moves a repeating deadline by its interval, keeping the end of month", () => {
    expect(nextDueDate("2026-12-18", 12)).toBe("2027-12-18");
    expect(nextDueDate("2027-01-31", 1)).toBe("2027-02-28");
    expect(nextDueDate("2027-11-30", 3)).toBe("2028-02-29");
  });

  it("the cron reminds once, on the reminder day", () => {
    const now = new Date("2026-12-18T07:00:00Z");
    expect(deadlineReminderDue({ dueDate: new Date("2027-01-17T00:00:00Z"), leadDays: 30 }, now)).toBe(true);
    expect(deadlineReminderDue({ dueDate: new Date("2027-01-18T00:00:00Z"), leadDays: 30 }, now)).toBe(false);
    expect(deadlineReminderDue({ dueDate: new Date("2027-01-17T00:00:00Z"), leadDays: 30, notifiedAt: new Date() }, now)).toBe(false);
    // Overdue and never reminded (created late): reminded now.
    expect(deadlineReminderDue({ dueDate: new Date("2026-12-01T00:00:00Z"), leadDays: 30 }, now)).toBe(true);
  });
});

describe("record validation", () => {
  it("accepts a company vehicle with its fleet fields and deadlines", () => {
    const parsed = workshopResourceSchema.safeParse({
      name: "Renault Master",
      kind: "company_vehicle",
      reference: "LU-1234",
      status: "available",
      location: "Main depot",
      assignedUserIds: ["64b7f0c2a1b2c3d4e5f60718"],
      deadlines: [{ kind: "inspection", dueDate: "2027-03-01", leadDays: 30, intervalMonths: 12 }],
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses an unknown status, deadline kind or date", () => {
    expect(workshopResourceSchema.safeParse({ name: "X", status: "lost" }).success).toBe(false);
    expect(workshopResourceSchema.safeParse({ name: "X", deadlines: [{ kind: "tax", dueDate: "2027-03-01" }] }).success).toBe(false);
    expect(workshopResourceSchema.safeParse({ name: "X", deadlines: [{ kind: "insurance", dueDate: "01/03/2027" }] }).success).toBe(false);
  });

  it("a partial update without a kind keeps the stored kind (no default « bay »)", () => {
    const parsed = updateWorkshopResourceSchema.safeParse({ name: "Renamed" });
    expect(parsed.success && parsed.data.kind).toBeUndefined();
  });
});
