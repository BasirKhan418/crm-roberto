/**
 * M06/B6 (T1, quota checks 100 % branch): kinds ↔ attachments (a voice note can never be sent as a file), paid option
 * per kind / MIME type, usage increments (voiceSeconds, videoBytes, storageBytes), transcription switch, edit window
 * (15 minutes, author only), delete (author or manage).
 */
import { describe, expect, it } from "vitest";

import { MESSAGE_EDIT_WINDOW_MS } from "@/lib/chat/constants";
import {
  deleteDecision,
  editDecision,
  isChatFeatureEnabled,
  mimeClass,
  requiredChatFeature,
  requiredFeatureForMime,
  shouldTranscribe,
  usageIncrements,
  validateKindAttachments,
} from "@/lib/chat/message-rules";
import { DEFAULT_COMPANY_FEATURE_FLAGS } from "@/lib/company-features";

describe("mimeClass", () => {
  it.each([
    ["audio/webm", "audio"],
    ["audio/mp4", "audio"],
    [" AUDIO/MP4 ", "audio"],
    ["audio/mpeg", "audio"],
    ["video/mp4", "video"],
    ["video/quicktime", "video"],
    ["image/jpeg", "other"],
    ["application/pdf", "other"],
    ["", "other"],
    [null, "other"],
  ])("%s → %s", (mime, expected) => {
    expect(mimeClass(mime)).toBe(expected);
  });
});

describe("validateKindAttachments", () => {
  const pdf = { mimeType: "application/pdf" };
  const webm = { mimeType: "audio/webm", durationSec: 12 };
  const mp4Video = { mimeType: "video/mp4" };

  it("text: a body or shared media, no attachment", () => {
    expect(validateKindAttachments({ kind: "text", body: "Hello", attachments: [], mediaCount: 0 })).toBeNull();
    expect(validateKindAttachments({ kind: "text", body: "  ", attachments: [], mediaCount: 1 })).toBeNull();
    expect(validateKindAttachments({ kind: "text", body: "  ", attachments: [], mediaCount: 0 })).toEqual({ field: "body", key: "projectChat.validation.bodyRequired" });
    expect(validateKindAttachments({ kind: "text", body: "x", attachments: [pdf], mediaCount: 0 })).toEqual({ field: "attachments", key: "projectChat.validation.textHasAttachments" });
  });

  it("file: 1..n documents/images, never audio or video", () => {
    expect(validateKindAttachments({ kind: "file", body: "", attachments: [pdf, { mimeType: "image/jpeg" }], mediaCount: 0 })).toBeNull();
    expect(validateKindAttachments({ kind: "file", body: "", attachments: [], mediaCount: 0 })).toEqual({ field: "attachments", key: "projectChat.validation.attachmentsRequired" });
    expect(validateKindAttachments({ kind: "file", body: "", attachments: [pdf, { mimeType: "audio/mp4" }], mediaCount: 0 })).toEqual({ field: "attachments.1.mimeType", key: "projectChat.validation.mimeNotAllowedForKind" });
    expect(validateKindAttachments({ kind: "file", body: "", attachments: [mp4Video], mediaCount: 0 })).toEqual({ field: "attachments.0.mimeType", key: "projectChat.validation.mimeNotAllowedForKind" });
  });

  it("voice: exactly one audio note (Chrome webm or iOS mp4) with 0 < duration ≤ 300 s", () => {
    expect(validateKindAttachments({ kind: "voice", body: "", attachments: [webm], mediaCount: 0 })).toBeNull();
    expect(validateKindAttachments({ kind: "voice", body: "", attachments: [{ mimeType: "audio/mp4", durationSec: 300 }], mediaCount: 0 })).toBeNull();
    expect(validateKindAttachments({ kind: "voice", body: "", attachments: [], mediaCount: 0 })).toEqual({ field: "attachments", key: "projectChat.validation.exactlyOneAttachment" });
    expect(validateKindAttachments({ kind: "voice", body: "", attachments: [webm, webm], mediaCount: 0 })).toEqual({ field: "attachments", key: "projectChat.validation.exactlyOneAttachment" });
    expect(validateKindAttachments({ kind: "voice", body: "", attachments: [pdf], mediaCount: 0 })).toEqual({ field: "attachments.0.mimeType", key: "projectChat.validation.mimeNotAllowedForKind" });
    for (const durationSec of [undefined, null, 0, -1, 300.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(validateKindAttachments({ kind: "voice", body: "", attachments: [{ mimeType: "audio/webm", durationSec }], mediaCount: 0 })).toEqual({ field: "attachments.0.durationSec", key: "projectChat.validation.invalidDuration" });
    }
  });

  it("video: exactly one video", () => {
    expect(validateKindAttachments({ kind: "video", body: "", attachments: [mp4Video], mediaCount: 0 })).toBeNull();
    expect(validateKindAttachments({ kind: "video", body: "", attachments: [], mediaCount: 0 })).toEqual({ field: "attachments", key: "projectChat.validation.exactlyOneAttachment" });
    expect(validateKindAttachments({ kind: "video", body: "", attachments: [{ mimeType: "audio/webm" }], mediaCount: 0 })).toEqual({ field: "attachments.0.mimeType", key: "projectChat.validation.mimeNotAllowedForKind" });
  });
});

describe("paid options", () => {
  it("requiredChatFeature per kind", () => {
    expect(requiredChatFeature("voice")).toBe("voiceMessages");
    expect(requiredChatFeature("video")).toBe("videoMessages");
    expect(requiredChatFeature("text")).toBeNull();
    expect(requiredChatFeature("file")).toBeNull();
  });

  it("requiredFeatureForMime per uploaded type", () => {
    expect(requiredFeatureForMime("audio/mp4")).toBe("voiceMessages");
    expect(requiredFeatureForMime("video/quicktime")).toBe("videoMessages");
    expect(requiredFeatureForMime("image/png")).toBeNull();
  });

  it("isChatFeatureEnabled: no option needed, option on, option off", () => {
    const off = { voiceMessages: false, videoMessages: false };
    expect(isChatFeatureEnabled(off, null)).toBe(true);
    expect(isChatFeatureEnabled({ ...off, voiceMessages: true }, "voiceMessages")).toBe(true);
    expect(isChatFeatureEnabled(off, "voiceMessages")).toBe(false);
    expect(isChatFeatureEnabled(off, "videoMessages")).toBe(false);
  });

  it("the options are off by default", () => {
    expect(DEFAULT_COMPANY_FEATURE_FLAGS.voiceMessages).toBe(false);
    expect(DEFAULT_COMPANY_FEATURE_FLAGS.videoMessages).toBe(false);
    expect(DEFAULT_COMPANY_FEATURE_FLAGS.aiTranscription).toBe(false);
  });
});

describe("usageIncrements", () => {
  it("voice: seconds (rounded up) then storage", () => {
    expect(usageIncrements({ kind: "voice", attachments: [{ sizeBytes: 4000, durationSec: 12.2 }] })).toEqual([
      { metric: "voiceSeconds", increment: 13 },
      { metric: "storageBytes", increment: 4000 },
    ]);
  });
  it("voice without a duration consumes storage only", () => {
    expect(usageIncrements({ kind: "voice", attachments: [{ sizeBytes: 10 }] })).toEqual([{ metric: "storageBytes", increment: 10 }]);
  });
  it("video: bytes against the video quota and the storage quota", () => {
    expect(usageIncrements({ kind: "video", attachments: [{ sizeBytes: 5_000_000 }] })).toEqual([
      { metric: "videoBytes", increment: 5_000_000 },
      { metric: "storageBytes", increment: 5_000_000 },
    ]);
  });
  it("files: the sum of the sizes against storage (negative sizes ignored)", () => {
    expect(usageIncrements({ kind: "file", attachments: [{ sizeBytes: 100 }, { sizeBytes: 250 }, { sizeBytes: -5 }] })).toEqual([{ metric: "storageBytes", increment: 350 }]);
  });
  it("text consumes nothing", () => {
    expect(usageIncrements({ kind: "text", attachments: [] })).toEqual([]);
  });
});

describe("shouldTranscribe", () => {
  const on = { aiTranscription: true };
  it("voice + option on + quota > 0", () => {
    expect(shouldTranscribe({ kind: "voice", flags: on, quotas: { transcriptionMinutesPerMonth: 10 } })).toBe(true);
  });
  it("never when the quota is 0 (option off even with the flag)", () => {
    expect(shouldTranscribe({ kind: "voice", flags: on, quotas: { transcriptionMinutesPerMonth: 0 } })).toBe(false);
  });
  it("never when the flag is off", () => {
    expect(shouldTranscribe({ kind: "voice", flags: { aiTranscription: false }, quotas: { transcriptionMinutesPerMonth: 10 } })).toBe(false);
  });
  it("never for other kinds", () => {
    expect(shouldTranscribe({ kind: "video", flags: on, quotas: { transcriptionMinutesPerMonth: 10 } })).toBe(false);
  });
});

describe("editDecision", () => {
  const created = new Date("2026-12-02T10:00:00.000Z");
  const mine = { author: { type: "user", userId: "u1" }, createdAt: created, deletedAt: null, kind: "text" };
  it("ok for the author inside 15 minutes (inclusive)", () => {
    expect(editDecision({ message: mine, userId: "u1", now: new Date(created.getTime() + MESSAGE_EDIT_WINDOW_MS) })).toBe("ok");
  });
  it("expired one millisecond later", () => {
    expect(editDecision({ message: mine, userId: "u1", now: new Date(created.getTime() + MESSAGE_EDIT_WINDOW_MS + 1) })).toBe("expired");
  });
  it("expired when the creation date is missing", () => {
    expect(editDecision({ message: { ...mine, createdAt: null }, userId: "u1", now: created })).toBe("expired");
  });
  it("not the author (another user, an external author, no author)", () => {
    expect(editDecision({ message: mine, userId: "u2", now: created })).toBe("not_author");
    expect(editDecision({ message: { ...mine, author: { type: "external", userId: null } }, userId: "u1", now: created })).toBe("not_author");
    expect(editDecision({ message: { ...mine, author: null }, userId: "u1", now: created })).toBe("not_author");
    expect(editDecision({ message: { ...mine, author: { type: "user", userId: null } }, userId: "", now: created })).toBe("not_author");
  });
  it("deleted messages and system messages", () => {
    expect(editDecision({ message: { ...mine, deletedAt: created }, userId: "u1", now: created })).toBe("deleted");
    expect(editDecision({ message: { ...mine, kind: "system" }, userId: "u1", now: created })).toBe("not_editable");
  });
  it("defaults now to the current time", () => {
    expect(editDecision({ message: { ...mine, createdAt: new Date() }, userId: "u1" })).toBe("ok");
  });
});

describe("deleteDecision", () => {
  const mine = { author: { type: "user", userId: "u1" }, deletedAt: null };
  it("the author", () => expect(deleteDecision({ message: mine, userId: "u1", canManage: false })).toBe("ok"));
  it("a manager on someone else's message (moderation)", () => expect(deleteDecision({ message: mine, userId: "u2", canManage: true })).toBe("ok"));
  it("anyone else", () => {
    expect(deleteDecision({ message: mine, userId: "u2", canManage: false })).toBe("forbidden");
    expect(deleteDecision({ message: { author: { type: "external", userId: null }, deletedAt: null }, userId: "u1", canManage: false })).toBe("forbidden");
    expect(deleteDecision({ message: { author: { type: "user", userId: null }, deletedAt: null }, userId: "", canManage: false })).toBe("forbidden");
    expect(deleteDecision({ message: { author: null, deletedAt: null }, userId: "u1", canManage: false })).toBe("forbidden");
  });
  it("already deleted", () => expect(deleteDecision({ message: { ...mine, deletedAt: new Date() }, userId: "u1", canManage: true })).toBe("deleted"));
});
