/**
 * M06/B6 (T1 storage key / allow-list, T4 "storageKey of another company rejected"): chat attachment keys are
 * companies/<cid>/chat/<threadId>/<uuid>-<name>, accepted only for the same company AND thread, no traversal.
 */
import { describe, expect, it } from "vitest";

import { buildChatAttachmentKey, chatThreadPrefix, isChatAttachmentKey } from "@/lib/chat/storage";
import { UPLOAD_LIMITS, validateUpload } from "@/lib/storage/limits";

const company = "64b000000000000000000001";
const otherCompany = "64b000000000000000000002";
const thread = "64b0000000000000000000aa";
const otherThread = "64b0000000000000000000bb";
const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("buildChatAttachmentKey", () => {
  it("builds companies/<cid>/chat/<threadId>/<uuid>-<sanitized name>", () => {
    expect(buildChatAttachmentKey({ companyId: company, threadId: thread, fileName: "Note vocale été.webm", id: uuid })).toBe(`companies/${company}/chat/${thread}/${uuid}-note-vocale-ete.webm`);
  });
  it("uses a random v4 uuid by default", () => {
    const key = buildChatAttachmentKey({ companyId: company, threadId: thread, fileName: "a.pdf" });
    expect(key).toMatch(new RegExp(`^companies/${company}/chat/${thread}/[0-9a-f-]{36}-a\\.pdf$`));
    expect(isChatAttachmentKey({ companyId: company, threadId: thread, key })).toBe(true);
  });
  it("refuses an invalid thread id, company id or uuid", () => {
    expect(() => buildChatAttachmentKey({ companyId: company, threadId: "../x", fileName: "a.pdf" })).toThrow();
    expect(() => buildChatAttachmentKey({ companyId: "nope", threadId: thread, fileName: "a.pdf" })).toThrow();
    expect(() => buildChatAttachmentKey({ companyId: company, threadId: thread, fileName: "a.pdf", id: "not-a-uuid" })).toThrow();
    expect(() => chatThreadPrefix(company, null)).toThrow();
  });
});

describe("isChatAttachmentKey", () => {
  const valid = `companies/${company}/chat/${thread}/${uuid}-plan.pdf`;
  it("accepts a key of this company and thread", () => {
    expect(isChatAttachmentKey({ companyId: company, threadId: thread, key: valid })).toBe(true);
  });
  it.each([
    ["another company", `companies/${otherCompany}/chat/${thread}/${uuid}-plan.pdf`],
    ["another thread of the company", `companies/${company}/chat/${otherThread}/${uuid}-plan.pdf`],
    ["another area", `companies/${company}/media/${thread}/${uuid}-plan.pdf`],
    ["a traversal", `companies/${company}/chat/${thread}/../${otherThread}/${uuid}-plan.pdf`],
    ["a nested folder", `companies/${company}/chat/${thread}/x/${uuid}-plan.pdf`],
    ["no uuid", `companies/${company}/chat/${thread}/plan.pdf`],
    ["a uuid without a name", `companies/${company}/chat/${thread}/${uuid}-`],
    ["an empty key", ""],
    ["null", null],
  ])("refuses %s", (_label, key) => {
    expect(isChatAttachmentKey({ companyId: company, threadId: thread, key })).toBe(false);
  });
  it("refuses everything when the thread id is invalid", () => {
    expect(isChatAttachmentKey({ companyId: company, threadId: "bad", key: valid })).toBe(false);
  });
});

describe("chat upload allow-list", () => {
  it("accepts Chrome (audio/webm) and iOS Safari (audio/mp4) voice notes, videos and documents", () => {
    for (const contentType of ["audio/webm", "audio/mp4", "video/mp4", "video/quicktime", "image/heic", "application/pdf"]) {
      expect(validateUpload({ area: "chat", contentType, sizeBytes: 1000 })).toEqual({ ok: true });
    }
  });
  it("refuses executables and files above 200 MB", () => {
    expect(validateUpload({ area: "chat", contentType: "application/x-msdownload", sizeBytes: 1000 })).toMatchObject({ ok: false, reason: "content_type" });
    expect(validateUpload({ area: "chat", contentType: "application/pdf", sizeBytes: UPLOAD_LIMITS.chat.maxBytes + 1 })).toMatchObject({ ok: false, reason: "size" });
  });
});
