/**
 * M06/B6 (T1): thread visibility rules M06-D10, 100 % branches: internal users (view + project access + member or
 * manage), external participants (external + not archived + listed), the list filter equivalent.
 */
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import { canExternalSeeThread, canUserSeeThread, internalThreadMemberFilter, isThreadMember } from "@/lib/chat/visibility";

const me = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
const participant = new mongoose.Types.ObjectId();

describe("isThreadMember", () => {
  it("an empty member list is open to everyone with access", () => {
    expect(isThreadMember({ visibility: "internal", memberUserIds: [] }, me)).toBe(true);
    expect(isThreadMember({ visibility: "internal", memberUserIds: null }, me)).toBe(true);
    expect(isThreadMember({ visibility: "internal" }, me)).toBe(true);
  });
  it("a restricted list contains the user (string or ObjectId)", () => {
    expect(isThreadMember({ visibility: "internal", memberUserIds: [other, me] }, String(me))).toBe(true);
    expect(isThreadMember({ visibility: "internal", memberUserIds: [String(other)] }, me)).toBe(false);
  });
  it("a missing user id never matches a restricted list", () => {
    expect(isThreadMember({ visibility: "internal", memberUserIds: [other] }, null)).toBe(false);
  });
});

describe("canUserSeeThread", () => {
  const restricted = { visibility: "internal", memberUserIds: [other] };
  const base = { userId: me, canView: true, canManage: false, hasProjectAccess: true };
  it("needs projectChat:view", () => {
    expect(canUserSeeThread({ ...base, thread: { visibility: "internal" }, canView: false })).toBe(false);
  });
  it("needs project access (field staff off the project)", () => {
    expect(canUserSeeThread({ ...base, thread: { visibility: "internal" }, hasProjectAccess: false })).toBe(false);
    expect(canUserSeeThread({ ...base, thread: { visibility: "internal" }, hasProjectAccess: false, canManage: true })).toBe(false);
  });
  it("manage sees restricted threads", () => {
    expect(canUserSeeThread({ ...base, thread: restricted, canManage: true })).toBe(true);
  });
  it("a non-member without manage does not see a restricted thread", () => {
    expect(canUserSeeThread({ ...base, thread: restricted })).toBe(false);
  });
  it("a member sees it; everyone sees an open thread (internal or external)", () => {
    expect(canUserSeeThread({ ...base, thread: { visibility: "internal", memberUserIds: [me] } })).toBe(true);
    expect(canUserSeeThread({ ...base, thread: { visibility: "external", memberUserIds: [] } })).toBe(true);
  });
});

describe("canExternalSeeThread", () => {
  it("only an external, non-archived thread that lists the participant", () => {
    expect(canExternalSeeThread({ thread: { visibility: "external", externalParticipantIds: [participant] }, participantId: participant })).toBe(true);
    expect(canExternalSeeThread({ thread: { visibility: "external", externalParticipantIds: [participant] }, participantId: String(participant) })).toBe(true);
  });
  it("never an internal thread, even one listing the participant", () => {
    expect(canExternalSeeThread({ thread: { visibility: "internal", externalParticipantIds: [participant] }, participantId: participant })).toBe(false);
  });
  it("never an archived thread", () => {
    expect(canExternalSeeThread({ thread: { visibility: "external", externalParticipantIds: [participant], archivedAt: new Date() }, participantId: participant })).toBe(false);
  });
  it("never a thread that does not list them (or has no list)", () => {
    expect(canExternalSeeThread({ thread: { visibility: "external", externalParticipantIds: [other] }, participantId: participant })).toBe(false);
    expect(canExternalSeeThread({ thread: { visibility: "external" }, participantId: participant })).toBe(false);
    expect(canExternalSeeThread({ thread: { visibility: "external", externalParticipantIds: [participant] }, participantId: undefined })).toBe(false);
  });
});

describe("internalThreadMemberFilter", () => {
  it("is empty for managers", () => {
    expect(internalThreadMemberFilter({ userId: String(me), canManage: true })).toEqual({});
  });
  it("matches open threads or threads listing the user", () => {
    expect(internalThreadMemberFilter({ userId: String(me), canManage: false })).toEqual({ $or: [{ "memberUserIds.0": { $exists: false } }, { memberUserIds: me }] });
  });
  it("only open threads when the user id is not an ObjectId", () => {
    expect(internalThreadMemberFilter({ userId: "not-an-id", canManage: false })).toEqual({ $or: [{ "memberUserIds.0": { $exists: false } }] });
  });
});
