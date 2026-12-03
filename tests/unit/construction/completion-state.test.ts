/**
 * M07/B6 (T1): completion-report state machine, every (status × action) pair and every branch of the link state.
 */
import { describe, expect, it } from "vitest";

import { COMPLETION_STATUSES, type CompletionStatus } from "@/lib/construction/constants";
import { completionSourceStatuses, completionTransition, remoteLinkState, type CompletionAction } from "@/lib/construction/completion-state";

const ACTIONS: CompletionAction[] = ["edit", "send_remote", "sign_onsite", "sign_remote", "refuse_remote", "new_version", "resolve_reservation"];

const EXPECTED: Record<CompletionAction, Record<CompletionStatus, string>> = {
  edit: { draft: "draft", sent: "invalid_transition", signed: "immutable", refused: "invalid_transition", superseded: "invalid_transition" },
  send_remote: { draft: "sent", sent: "sent", signed: "immutable", refused: "invalid_transition", superseded: "invalid_transition" },
  sign_onsite: { draft: "signed", sent: "signed", signed: "immutable", refused: "invalid_transition", superseded: "invalid_transition" },
  sign_remote: { draft: "invalid_transition", sent: "signed", signed: "immutable", refused: "invalid_transition", superseded: "invalid_transition" },
  refuse_remote: { draft: "invalid_transition", sent: "refused", signed: "immutable", refused: "invalid_transition", superseded: "invalid_transition" },
  new_version: { draft: "invalid_transition", sent: "superseded", signed: "signed", refused: "superseded", superseded: "invalid_transition" },
  resolve_reservation: { draft: "invalid_transition", sent: "invalid_transition", signed: "signed", refused: "invalid_transition", superseded: "invalid_transition" },
};

describe("completionTransition", () => {
  for (const action of ACTIONS) {
    for (const status of COMPLETION_STATUSES) {
      it(`${status} × ${action} → ${EXPECTED[action][status]}`, () => {
        const result = completionTransition(status, action);
        const expected = EXPECTED[action][status];
        if (expected === "immutable" || expected === "invalid_transition") expect(result).toEqual({ ok: false, error: expected });
        else expect(result).toEqual({ ok: true, next: expected });
      });
    }
  }

  it("a signed report is terminal: no action moves it to another status", () => {
    for (const action of ACTIONS) {
      const result = completionTransition("signed", action);
      if (result.ok) expect(result.next).toBe("signed");
    }
  });

  it("source statuses match the table (used by the atomic claims)", () => {
    expect(completionSourceStatuses("sign_onsite").sort()).toEqual(["draft", "sent"]);
    expect(completionSourceStatuses("sign_remote")).toEqual(["sent"]);
    expect(completionSourceStatuses("new_version").sort()).toEqual(["refused", "sent", "signed"]);
  });
});

describe("remoteLinkState", () => {
  const now = new Date("2026-12-04T10:00:00.000Z");
  const future = new Date("2026-12-05T10:00:00.000Z");

  it("sent + future expiry → usable (Date or ISO string)", () => {
    expect(remoteLinkState({ status: "sent", tokenExpiresAt: future }, now)).toBe("usable");
    expect(remoteLinkState({ status: "sent", tokenExpiresAt: future.toISOString() }, now)).toBe("usable");
  });

  it("expiry is exclusive and fails closed (equal, past, missing, invalid → expired)", () => {
    expect(remoteLinkState({ status: "sent", tokenExpiresAt: now }, now)).toBe("expired");
    expect(remoteLinkState({ status: "sent", tokenExpiresAt: new Date("2026-12-01T00:00:00.000Z") }, now)).toBe("expired");
    expect(remoteLinkState({ status: "sent", tokenExpiresAt: null }, now)).toBe("expired");
    expect(remoteLinkState({ status: "sent" }, now)).toBe("expired");
    expect(remoteLinkState({ status: "sent", tokenExpiresAt: "not a date" }, now)).toBe("expired");
  });

  it("signed / refused → decided even when expired; draft / superseded → closed", () => {
    expect(remoteLinkState({ status: "signed", tokenExpiresAt: null }, now)).toBe("decided");
    expect(remoteLinkState({ status: "refused", tokenExpiresAt: future }, now)).toBe("decided");
    expect(remoteLinkState({ status: "superseded", tokenExpiresAt: future }, now)).toBe("closed");
    expect(remoteLinkState({ status: "draft", tokenExpiresAt: future }, now)).toBe("closed");
  });

  it("defaults `now` to the current time", () => {
    expect(remoteLinkState({ status: "sent", tokenExpiresAt: new Date(Date.now() + 60_000) })).toBe("usable");
  });
});
