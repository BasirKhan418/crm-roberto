/**
 * Client report 18 Dec 2026 I4: the one rule that says what a cancelled or closed project still accepts
 * (lib/projects/status.ts). The server guard and the project page's `readOnly` flag both come from it.
 */
import { describe, expect, it } from "vitest";

import { PROJECT_READ_ONLY_CODE, PROJECT_STATUSES, PROJECT_WRITE_ACTIONS, assertProjectWritable, isProjectLockedFor, projectWriteBlock } from "@/lib/projects/status";

const OPEN = PROJECT_STATUSES.filter((status) => status !== "cancelled" && status !== "completed");
const ALWAYS = ["payment", "creditNote", "retentionRelease", "materialRelease", "orderReceipt", "orderCancel"] as const;
const CLOSED_ONLY = ["finalInvoice", "reservation"] as const;

describe("I4: projectWriteBlock", () => {
  it("covers every declared action", () => {
    expect([...PROJECT_WRITE_ACTIONS].sort()).toEqual(["write", ...ALWAYS, ...CLOSED_ONLY].sort());
  });

  it("never blocks an open project", () => {
    for (const status of OPEN) for (const action of PROJECT_WRITE_ACTIONS) expect(projectWriteBlock(status, action)).toBeNull();
  });

  it("blocks an ordinary write on a cancelled and on a closed project, with one message each", () => {
    expect(projectWriteBlock("cancelled")).toBe("projects.readOnlyCancelled");
    expect(projectWriteBlock("completed")).toBe("projects.readOnlyCompleted");
    expect(projectWriteBlock("cancelled", "write")).toBe("projects.readOnlyCancelled");
    expect(projectWriteBlock("completed", "write")).toBe("projects.readOnlyCompleted");
  });

  it("keeps payments, credit notes, releases and order clean-up on both", () => {
    for (const status of ["cancelled", "completed"] as const) for (const action of ALWAYS) expect(projectWriteBlock(status, action)).toBeNull();
  });

  it("keeps the final invoice and the reservations on a closed project only", () => {
    for (const action of CLOSED_ONLY) {
      expect(projectWriteBlock("completed", action)).toBeNull();
      expect(projectWriteBlock("cancelled", action)).toBe("projects.readOnlyCancelled");
    }
  });

  it("does not block when the status is unknown (the caller's own 404 answers)", () => {
    expect(projectWriteBlock(undefined)).toBeNull();
    expect(projectWriteBlock(null)).toBeNull();
  });
});

describe("I4: isProjectLockedFor (the page's readOnly flag)", () => {
  it("is true for a cancelled or closed project, false otherwise", () => {
    expect(isProjectLockedFor("cancelled")).toBe(true);
    expect(isProjectLockedFor("completed")).toBe(true);
    for (const status of OPEN) expect(isProjectLockedFor(status)).toBe(false);
    expect(isProjectLockedFor(undefined)).toBe(false);
  });

  it("follows the action", () => {
    expect(isProjectLockedFor("completed", "reservation")).toBe(false);
    expect(isProjectLockedFor("cancelled", "reservation")).toBe(true);
    expect(isProjectLockedFor("completed", "finalInvoice")).toBe(false);
    expect(isProjectLockedFor("cancelled", "payment")).toBe(false);
  });
});

describe("I4: assertProjectWritable", () => {
  it("answers ok for an open project and for an allowed exception", () => {
    expect(assertProjectWritable({ status: "in_progress" }, "write")).toEqual({ ok: true });
    expect(assertProjectWritable({ status: "cancelled" }, "creditNote")).toEqual({ ok: true });
    expect(assertProjectWritable({ status: "completed" }, "finalInvoice")).toEqual({ ok: true });
  });

  it("answers 409 with the code and the message key otherwise", () => {
    expect(assertProjectWritable({ status: "cancelled" }, "write")).toEqual({ ok: false, status: 409, code: PROJECT_READ_ONLY_CODE, messageKey: "projects.readOnlyCancelled" });
    expect(assertProjectWritable({ status: "completed" }, "write")).toEqual({ ok: false, status: 409, code: PROJECT_READ_ONLY_CODE, messageKey: "projects.readOnlyCompleted" });
    expect(PROJECT_READ_ONLY_CODE).toBe("project_read_only");
  });
});
