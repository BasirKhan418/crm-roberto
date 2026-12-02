/**
 * M06/F4: pure display helpers of the project chat UI and the external portal (lib/chat/ui-format.ts).
 */
import { describe, expect, it } from "vitest";

import { VOICE_MAX_DURATION_SEC } from "@/lib/chat/constants";
import {
  baseMimeType,
  canAttachVideo,
  canRecordVoice,
  formatClock,
  formatMessageTime,
  formatUsageAmount,
  initialsOf,
  pickRecorderMimeType,
  shouldSendOnEnter,
  voiceDurationSec,
  voiceFileName,
} from "@/lib/chat/ui-format";
import { CHAT_AUDIO_MIME_TYPES } from "@/lib/media/constants";

describe("initialsOf", () => {
  it.each([
    ["Jean-Marc Dupont", "JD"],
    ["anna", "A"],
    ["  Marie   Claire  Lefèvre ", "ML"],
    ["élodie martin", "ÉM"],
    ["", "?"],
    ["   ", "?"],
    [null, "?"],
    [undefined, "?"],
  ])("%j → %s", (name, expected) => {
    expect(initialsOf(name)).toBe(expected);
  });
});

describe("formatClock", () => {
  it.each([
    [0, "0:00"],
    [0.9, "0:00"],
    [9.99, "0:09"],
    [75.4, "1:15"],
    [VOICE_MAX_DURATION_SEC, "5:00"],
    [3600, "60:00"],
    [-3, "0:00"],
    [Number.NaN, "0:00"],
    [Number.POSITIVE_INFINITY, "0:00"],
    [null, "0:00"],
    [undefined, "0:00"],
  ])("%s s → %s", (seconds, expected) => {
    expect(formatClock(seconds)).toBe(expected);
  });
});

describe("voiceDurationSec", () => {
  it("converts milliseconds to seconds with one decimal", () => {
    expect(voiceDurationSec(12_340)).toBe(12.3);
    expect(voiceDurationSec(12_360)).toBe(12.4);
    expect(voiceDurationSec(1000)).toBe(1);
  });

  it("never sends 0 (the API refuses a non-positive duration)", () => {
    expect(voiceDurationSec(0)).toBe(0.1);
    expect(voiceDurationSec(20)).toBe(0.1);
    expect(voiceDurationSec(-500)).toBe(0.1);
    expect(voiceDurationSec(Number.NaN)).toBe(0.1);
  });

  it("is capped at the 5-minute limit (the recorder stops itself there)", () => {
    expect(voiceDurationSec(VOICE_MAX_DURATION_SEC * 1000)).toBe(VOICE_MAX_DURATION_SEC);
    expect(voiceDurationSec(VOICE_MAX_DURATION_SEC * 1000 + 900)).toBe(VOICE_MAX_DURATION_SEC);
    expect(voiceDurationSec(Number.POSITIVE_INFINITY)).toBe(0.1);
  });
});

describe("baseMimeType", () => {
  it("drops parameters and lowercases", () => {
    expect(baseMimeType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(baseMimeType(" Audio/MP4 ; codecs=mp4a.40.2")).toBe("audio/mp4");
    expect(baseMimeType("")).toBe("");
    expect(baseMimeType(null)).toBe("");
    expect(baseMimeType(undefined)).toBe("");
  });

  it("maps both recorder outputs onto the API allow-list", () => {
    expect(CHAT_AUDIO_MIME_TYPES).toContain(baseMimeType("audio/webm;codecs=opus"));
    expect(CHAT_AUDIO_MIME_TYPES).toContain(baseMimeType("audio/mp4"));
  });
});

describe("pickRecorderMimeType", () => {
  it("prefers audio/webm (Chrome, Firefox, Edge)", () => {
    expect(pickRecorderMimeType(() => true)).toBe("audio/webm");
  });

  it("falls back to audio/mp4 (Safari)", () => {
    expect(pickRecorderMimeType((type) => type === "audio/mp4")).toBe("audio/mp4");
  });

  it("returns null when neither is supported", () => {
    expect(pickRecorderMimeType(() => false)).toBeNull();
  });

  it("treats a throwing isTypeSupported as unsupported and tries the next type", () => {
    const probe = (type: string) => {
      if (type === "audio/webm") throw new Error("boom");
      return true;
    };
    expect(pickRecorderMimeType(probe)).toBe("audio/mp4");
    expect(
      pickRecorderMimeType(() => {
        throw new Error("boom");
      })
    ).toBeNull();
  });
});

describe("voiceFileName", () => {
  const now = new Date(2026, 11, 2, 9, 5);
  it.each([
    ["audio/webm", "voice-2026-12-02-0905.webm"],
    ["audio/webm;codecs=opus", "voice-2026-12-02-0905.webm"],
    ["audio/mp4", "voice-2026-12-02-0905.m4a"],
    ["audio/ogg", "voice-2026-12-02-0905.ogg"],
    ["audio/mpeg", "voice-2026-12-02-0905.mp3"],
    ["", "voice-2026-12-02-0905.webm"],
  ])("%s → %s", (mime, expected) => {
    expect(voiceFileName(mime, now)).toBe(expected);
  });
});

describe("paid option gates", () => {
  it("shows the voice button only with voiceMessages AND a browser that records", () => {
    const on = { voiceMessages: true };
    expect(canRecordVoice({ featureFlags: on, hasMediaRecorder: true, hasGetUserMedia: true })).toBe(true);
    expect(canRecordVoice({ featureFlags: on, hasMediaRecorder: false, hasGetUserMedia: true })).toBe(false);
    expect(canRecordVoice({ featureFlags: on, hasMediaRecorder: true, hasGetUserMedia: false })).toBe(false);
    expect(canRecordVoice({ featureFlags: { voiceMessages: false }, hasMediaRecorder: true, hasGetUserMedia: true })).toBe(false);
    expect(canRecordVoice({ featureFlags: {}, hasMediaRecorder: true, hasGetUserMedia: true })).toBe(false);
    expect(canRecordVoice({ featureFlags: null, hasMediaRecorder: true, hasGetUserMedia: true })).toBe(false);
    expect(canRecordVoice({ featureFlags: undefined, hasMediaRecorder: true, hasGetUserMedia: true })).toBe(false);
  });

  it("shows the video attach only with videoMessages", () => {
    expect(canAttachVideo({ videoMessages: true })).toBe(true);
    expect(canAttachVideo({ videoMessages: false })).toBe(false);
    expect(canAttachVideo({ voiceMessages: true })).toBe(false);
    expect(canAttachVideo(null)).toBe(false);
    expect(canAttachVideo(undefined)).toBe(false);
  });
});

describe("shouldSendOnEnter", () => {
  const enter = { key: "Enter", shiftKey: false };
  it("sends on Enter on desktop", () => {
    expect(shouldSendOnEnter(enter, false)).toBe(true);
  });

  it("keeps Shift+Enter as a new line", () => {
    expect(shouldSendOnEnter({ ...enter, shiftKey: true }, false)).toBe(false);
  });

  it("never sends on Enter on phones (the Send button sends)", () => {
    expect(shouldSendOnEnter(enter, true)).toBe(false);
  });

  it("ignores other keys and IME compositions", () => {
    expect(shouldSendOnEnter({ key: "a", shiftKey: false }, false)).toBe(false);
    expect(shouldSendOnEnter({ ...enter, isComposing: true }, false)).toBe(false);
    expect(shouldSendOnEnter({ ...enter, keyCode: 229 }, false)).toBe(false);
    expect(shouldSendOnEnter({ ...enter, isComposing: false, keyCode: 13 }, false)).toBe(true);
  });
});

describe("formatMessageTime", () => {
  it("shows the Luxembourg wall time (winter UTC+1, summer UTC+2)", () => {
    expect(formatMessageTime("en", "2026-12-02T13:05:00.000Z")).toBe("14:05");
    expect(formatMessageTime("fr", "2026-07-01T06:30:00.000Z")).toBe("08:30");
  });

  it("is empty for missing or invalid values", () => {
    expect(formatMessageTime("en", null)).toBe("");
    expect(formatMessageTime("en", undefined)).toBe("");
    expect(formatMessageTime("en", "")).toBe("");
    expect(formatMessageTime("en", "not a date")).toBe("");
  });
});

describe("formatUsageAmount (402 toast numbers in the metric's unit)", () => {
  it("formats bytes for storage and video", () => {
    expect(formatUsageAmount("storageBytes", 1536, "en")).toBe("1.5 KB");
    expect(formatUsageAmount("storageBytes", 1536, "fr")).toBe("1,5 Ko");
    expect(formatUsageAmount("videoBytes", 2 * 1024 * 1024 * 1024, "en")).toBe("2 GB");
  });

  it("formats seconds as whole minutes for voice and transcription", () => {
    expect(formatUsageAmount("voiceSeconds", 10, "en")).toBe("1 min");
    expect(formatUsageAmount("voiceSeconds", 600, "fr")).toBe("10 min");
    expect(formatUsageAmount("transcriptionSeconds", 0, "en")).toBe("0 min");
  });
});
