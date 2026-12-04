/**
 * M07/B4 (T1): the amendment state machine, every status × every action (100 % branch coverage), the terminal
 * statuses and the public-link state (fail closed on a missing expiry).
 */
import { describe, expect, it } from "vitest";

import {
  allowedAmendmentActions,
  AMENDMENT_ACTIONS,
  canAmendmentTransition,
  isTerminalAmendmentStatus,
  nextAmendmentStatus,
  publicAmendmentState,
  type AmendmentAction,
} from "@/lib/construction/amendment-state";
import { AMENDMENT_STATUSES, type AmendmentStatus } from "@/lib/construction/constants";

const EXPECTED: Record<AmendmentStatus, Partial<Record<AmendmentAction, AmendmentStatus>>> = {
  reported: { price: "draft", edit: "reported", delete: "reported", cancel: "cancelled" },
  draft: { edit: "draft", delete: "draft", send: "sent", cancel: "cancelled" },
  sent: { accept: "accepted", refuse: "refused", expire: "expired", cancel: "cancelled" },
  accepted: {},
  refused: {},
  cancelled: {},
  expired: { reopen: "draft" },
};

describe("nextAmendmentStatus", () => {
  for (const status of AMENDMENT_STATUSES) {
    for (const action of AMENDMENT_ACTIONS) {
      const expected = EXPECTED[status][action];
      it(`${status} + ${action} → ${expected ?? "invalid_transition"}`, () => {
        const result = nextAmendmentStatus(status, action);
        if (expected) expect(result).toEqual({ ok: true, status: expected });
        else expect(result).toEqual({ ok: false, reason: "invalid_transition" });
        expect(canAmendmentTransition(status, action)).toBe(Boolean(expected));
      });
    }
  }

  it("lists the allowed actions of every status (UI action bar)", () => {
    expect(allowedAmendmentActions("reported")).toEqual(["price", "edit", "delete", "cancel"]);
    expect(allowedAmendmentActions("draft")).toEqual(["edit", "delete", "send", "cancel"]);
    expect(allowedAmendmentActions("sent")).toEqual(["accept", "refuse", "expire", "cancel"]);
    expect(allowedAmendmentActions("expired")).toEqual(["reopen"]);
    for (const terminal of ["accepted", "refused", "cancelled"] as const) expect(allowedAmendmentActions(terminal)).toEqual([]);
  });

  it("accepted / refused / cancelled are terminal; the others are not", () => {
    expect(AMENDMENT_STATUSES.filter(isTerminalAmendmentStatus)).toEqual(["accepted", "refused", "cancelled"]);
  });
});

describe("publicAmendmentState", () => {
  const now = new Date("2026-12-04T10:00:00.000Z");
  const future = new Date("2026-12-05T10:00:00.000Z");
  const past = new Date("2026-12-03T10:00:00.000Z");

  it("open only while sent and the token has not expired", () => {
    expect(publicAmendmentState({ status: "sent", signing: { tokenExpiresAt: future } }, now)).toBe("open");
    expect(publicAmendmentState({ status: "sent", signing: { tokenExpiresAt: future.toISOString(), usedAt: null } }, now)).toBe("open");
  });

  it("expired when the expiry passed (exclusive), is missing or the status is not sent", () => {
    expect(publicAmendmentState({ status: "sent", signing: { tokenExpiresAt: past } }, now)).toBe("expired");
    expect(publicAmendmentState({ status: "sent", signing: { tokenExpiresAt: now } }, now)).toBe("expired");
    expect(publicAmendmentState({ status: "sent", signing: { tokenExpiresAt: null } }, now)).toBe("expired");
    expect(publicAmendmentState({ status: "sent", signing: null }, now)).toBe("expired");
    expect(publicAmendmentState({ status: "sent" }, now)).toBe("expired");
    expect(publicAmendmentState({ status: "expired", signing: { tokenExpiresAt: future } }, now)).toBe("expired");
    expect(publicAmendmentState({ status: "draft", signing: { tokenExpiresAt: future } }, now)).toBe("expired");
  });

  it("decided after an answer (status or a used token), cancelled when cancelled", () => {
    expect(publicAmendmentState({ status: "accepted" }, now)).toBe("decided");
    expect(publicAmendmentState({ status: "refused" }, now)).toBe("decided");
    expect(publicAmendmentState({ status: "sent", signing: { tokenExpiresAt: future, usedAt: past } }, now)).toBe("decided");
    expect(publicAmendmentState({ status: "cancelled", signing: { tokenExpiresAt: future } }, now)).toBe("cancelled");
  });

  it("defaults to the current time", () => {
    expect(publicAmendmentState({ status: "sent", signing: { tokenExpiresAt: new Date(Date.now() + 60_000) } })).toBe("open");
  });
});
