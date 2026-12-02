/**
 * M06/F4: composer file rules (lib/chat/ui-files.ts) — the client mirror of lib/chat/message-rules.ts: a selection
 * becomes a "file" or a "video" message exactly when the API accepts that kind.
 */
import { describe, expect, it } from "vitest";

import { MAX_ATTACHMENTS_PER_MESSAGE } from "@/lib/chat/constants";
import { mimeClass, validateKindAttachments } from "@/lib/chat/message-rules";
import { chatAcceptAttribute, chatFileMimeType, classifySelection } from "@/lib/chat/ui-files";
import { CHAT_ALLOWED_MIME_TYPES, CHAT_AUDIO_MIME_TYPES, MEDIA_VIDEO_MIME_TYPES } from "@/lib/media/constants";

describe("chatFileMimeType", () => {
  it("uses the browser's type, normalised", () => {
    expect(chatFileMimeType({ name: "a.pdf", type: "application/pdf" })).toBe("application/pdf");
    expect(chatFileMimeType({ name: "a.jpg", type: "IMAGE/JPEG" })).toBe("image/jpeg");
    expect(chatFileMimeType({ name: "a.jpg", type: "image/jpg" })).toBe("image/jpeg");
    expect(chatFileMimeType({ name: "a.heif", type: "image/heif" })).toBe("image/heic");
    expect(chatFileMimeType({ name: "v.webm", type: "audio/webm;codecs=opus" })).toBe("audio/webm");
  });

  it("falls back on the extension when the browser leaves the type empty (iOS HEIC / MOV)", () => {
    expect(chatFileMimeType({ name: "IMG_0001.HEIC", type: "" })).toBe("image/heic");
    expect(chatFileMimeType({ name: "clip.MOV" })).toBe("video/quicktime");
    expect(chatFileMimeType({ name: "plan.docx", type: null })).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(chatFileMimeType({ name: "quote.xlsx", type: "" })).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  });

  it("answers application/octet-stream for unknown or missing extensions (the API then refuses the type)", () => {
    expect(chatFileMimeType({ name: "archive.zip", type: "" })).toBe("application/octet-stream");
    expect(chatFileMimeType({ name: "README", type: "" })).toBe("application/octet-stream");
    expect(CHAT_ALLOWED_MIME_TYPES as readonly string[]).not.toContain("application/octet-stream");
  });

  it("every mapped extension type is on the chat allow-list", () => {
    for (const name of ["a.pdf", "a.jpg", "a.jpeg", "a.png", "a.webp", "a.heic", "a.heif", "a.mp4", "a.mov", "a.doc", "a.docx", "a.xls", "a.xlsx", "a.ppt", "a.pptx", "a.odt", "a.ods", "a.webm", "a.m4a", "a.mp3", "a.ogg"]) {
      expect(CHAT_ALLOWED_MIME_TYPES as readonly string[]).toContain(chatFileMimeType({ name, type: "" }));
    }
  });
});

describe("classifySelection", () => {
  const pdf = "application/pdf";
  const jpg = "image/jpeg";
  const mp4 = "video/mp4";

  it("documents and images become a file message", () => {
    expect(classifySelection([pdf], { videoAllowed: false })).toEqual({ ok: true, kind: "file" });
    expect(classifySelection([pdf, jpg], { videoAllowed: true })).toEqual({ ok: true, kind: "file" });
  });

  it("one video alone becomes a video message when the option is on", () => {
    expect(classifySelection([mp4], { videoAllowed: true })).toEqual({ ok: true, kind: "video" });
    expect(classifySelection(["video/quicktime"], { videoAllowed: true })).toEqual({ ok: true, kind: "video" });
  });

  it("refuses a video when the option is off, or mixed with other files", () => {
    expect(classifySelection([mp4], { videoAllowed: false })).toEqual({ ok: false, issue: "videoDisabled" });
    expect(classifySelection([mp4, pdf], { videoAllowed: true })).toEqual({ ok: false, issue: "videoAlone" });
    expect(classifySelection([mp4, mp4], { videoAllowed: true })).toEqual({ ok: false, issue: "videoAlone" });
  });

  it("refuses audio files (voice notes are recorded, never attached)", () => {
    for (const audio of CHAT_AUDIO_MIME_TYPES) expect(classifySelection([audio], { videoAllowed: true })).toEqual({ ok: false, issue: "audioNotAllowed" });
    expect(classifySelection([pdf, "audio/webm"], { videoAllowed: true })).toEqual({ ok: false, issue: "audioNotAllowed" });
  });

  it("refuses types outside the allow-list, empty and too large selections", () => {
    expect(classifySelection(["application/zip"], { videoAllowed: true })).toEqual({ ok: false, issue: "notAllowed" });
    expect(classifySelection([], { videoAllowed: true })).toEqual({ ok: false, issue: "notAllowed" });
    expect(classifySelection(Array(MAX_ATTACHMENTS_PER_MESSAGE).fill(pdf), { videoAllowed: true })).toEqual({ ok: true, kind: "file" });
    expect(classifySelection(Array(MAX_ATTACHMENTS_PER_MESSAGE + 1).fill(pdf), { videoAllowed: true })).toEqual({ ok: false, issue: "tooMany" });
  });

  it("every accepted selection passes the server's kind rules", () => {
    const selections: string[][] = [[pdf], [pdf, jpg, "image/png"], [mp4], ["video/quicktime"]];
    for (const mimes of selections) {
      const result = classifySelection(mimes, { videoAllowed: true });
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(validateKindAttachments({ kind: result.kind, body: "", attachments: mimes.map((mimeType) => ({ mimeType })), mediaCount: 0 })).toBeNull();
    }
  });
});

describe("chatAcceptAttribute", () => {
  it("never offers audio; offers video only when allowed", () => {
    const withoutVideo = chatAcceptAttribute(false).split(",");
    const withVideo = chatAcceptAttribute(true).split(",");
    expect(withoutVideo.some((mime) => mimeClass(mime) === "audio")).toBe(false);
    expect(withVideo.some((mime) => mimeClass(mime) === "audio")).toBe(false);
    for (const video of MEDIA_VIDEO_MIME_TYPES) {
      expect(withoutVideo).not.toContain(video);
      expect(withVideo).toContain(video);
    }
    expect(withoutVideo).toContain("application/pdf");
    expect(withoutVideo).toContain("image/heic");
  });
});
