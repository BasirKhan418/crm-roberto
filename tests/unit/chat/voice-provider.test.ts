/**
 * M06/B6 (§4.4): VoiceProvider. getVoiceProvider() reads VOICE_PROVIDER ("openai" only; "medivoice" → clear
 * NotImplemented); AI_MOCK=1 returns the fixture without network; the real request goes to
 * /v1/audio/transcriptions with TRANSCRIPTION_MODEL (default whisper-1) and the note's real MIME type (iOS audio/mp4 →
 * voice.m4a, Chrome audio/webm → voice.webm); failures throw. Each test restores only the env keys it touches.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  audioFileName,
  DEFAULT_TRANSCRIPTION_MODEL,
  getVoiceProvider,
  normalizeLanguage,
  OPENAI_TRANSCRIPTION_URL,
  OpenAIVoiceProvider,
  VoiceProviderNotImplementedError,
} from "@/lib/media/voice-provider";
import { getStorageDriver } from "@/lib/storage/driver";

const KEYS = ["VOICE_PROVIDER", "TRANSCRIPTION_MODEL", "AI_MOCK", "OPENAI_API_KEY", "LOCAL_STORAGE_DIR"] as const;
const saved: Record<string, string | undefined> = {};
let storageDir = "";

beforeAll(async () => {
  for (const key of KEYS) saved[key] = process.env[key];
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-voice-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of KEYS.filter((name) => name !== "LOCAL_STORAGE_DIR")) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

afterAll(async () => {
  if (saved.LOCAL_STORAGE_DIR === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = saved.LOCAL_STORAGE_DIR;
  await rm(storageDir, { recursive: true, force: true });
});

describe("getVoiceProvider", () => {
  it("defaults to openai", () => {
    delete process.env.VOICE_PROVIDER;
    expect(getVoiceProvider().name).toBe("openai");
  });
  it("openai (case-insensitive)", () => {
    process.env.VOICE_PROVIDER = " OpenAI ";
    expect(getVoiceProvider()).toBeInstanceOf(OpenAIVoiceProvider);
  });
  it("medivoice throws a clear NotImplemented error", () => {
    process.env.VOICE_PROVIDER = "medivoice";
    expect(() => getVoiceProvider()).toThrow(VoiceProviderNotImplementedError);
    expect(() => getVoiceProvider()).toThrow(/"medivoice" is not implemented/);
  });
});

describe("helpers", () => {
  it.each([
    ["audio/webm", "voice.webm"],
    ["audio/mp4", "voice.m4a"],
    ["audio/mpeg", "voice.mp3"],
    ["audio/ogg", "voice.ogg"],
    ["application/octet-stream", "voice.bin"],
  ])("audioFileName(%s) = %s", (mime, name) => {
    expect(audioFileName(mime)).toBe(name);
  });
  it("normalizeLanguage maps Whisper names to ISO codes and keeps codes", () => {
    expect(normalizeLanguage("French")).toBe("fr");
    expect(normalizeLanguage("luxembourgish")).toBe("lb");
    expect(normalizeLanguage("de")).toBe("de");
    expect(normalizeLanguage(null)).toBe("");
  });
});

describe("OpenAIVoiceProvider.transcribe", () => {
  it("AI_MOCK=1 returns the fixture and never calls the network", async () => {
    process.env.AI_MOCK = "1";
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const result = await new OpenAIVoiceProvider().transcribe({ storageKey: "missing", mimeType: "audio/webm" });
    expect(result).toEqual({ text: "Bonjour, la livraison du ciment est prévue demain matin à huit heures.", language: "fr", durationSec: 7.4 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fails without OPENAI_API_KEY (no network)", async () => {
    delete process.env.AI_MOCK;
    delete process.env.OPENAI_API_KEY;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(new OpenAIVoiceProvider().transcribe({ storageKey: "x", mimeType: "audio/webm" })).rejects.toThrow("OPENAI_API_KEY is not configured");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("posts the iOS audio/mp4 note as voice.m4a with whisper-1 + verbose_json and normalises the answer", async () => {
    delete process.env.AI_MOCK;
    delete process.env.TRANSCRIPTION_MODEL;
    process.env.OPENAI_API_KEY = "sk-test";
    const key = "companies/64b000000000000000000001/chat/64b0000000000000000000aa/0f8fad5b-d9cb-469f-a165-70867728950e-voice.m4a";
    await getStorageDriver().putObject({ key, body: Buffer.from("fake-mp4-audio"), contentType: "audio/mp4" });
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ text: "Livraison demain.", language: "french", duration: 4.2 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    const result = await new OpenAIVoiceProvider().transcribe({ storageKey: key, mimeType: "audio/mp4" });
    expect(result).toEqual({ text: "Livraison demain.", language: "fr", durationSec: 4.2 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(OPENAI_TRANSCRIPTION_URL);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    const form = init.body as FormData;
    expect(form.get("model")).toBe(DEFAULT_TRANSCRIPTION_MODEL);
    expect(form.get("response_format")).toBe("verbose_json");
    expect(form.get("language")).toBeNull();
    const file = form.get("file") as File;
    expect(file.name).toBe("voice.m4a");
    expect(file.type).toBe("audio/mp4");
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe("fake-mp4-audio");
  });

  it("uses TRANSCRIPTION_MODEL, plain json for non-whisper models, the language hint and the client duration as fallback", async () => {
    delete process.env.AI_MOCK;
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";
    const key = "companies/64b000000000000000000001/chat/64b0000000000000000000aa/1f8fad5b-d9cb-469f-a165-70867728950e-voice.webm";
    await getStorageDriver().putObject({ key, body: Buffer.from("fake-webm"), contentType: "audio/webm" });
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ text: "Bonjour" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    const result = await new OpenAIVoiceProvider().transcribe({ storageKey: key, mimeType: "audio/webm", languageHint: "fr", durationHintSec: 9 });
    expect(result).toEqual({ text: "Bonjour", language: "fr", durationSec: 9 });
    const form = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(form.get("model")).toBe("gpt-4o-mini-transcribe");
    expect(form.get("response_format")).toBe("json");
    expect(form.get("language")).toBe("fr");
    expect((form.get("file") as File).name).toBe("voice.webm");
  });

  it("throws on an HTTP error and on an answer without text", async () => {
    delete process.env.AI_MOCK;
    process.env.OPENAI_API_KEY = "sk-test";
    const key = "companies/64b000000000000000000001/chat/64b0000000000000000000aa/2f8fad5b-d9cb-469f-a165-70867728950e-voice.webm";
    await getStorageDriver().putObject({ key, body: Buffer.from("x"), contentType: "audio/webm" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("quota", { status: 429 })));
    await expect(new OpenAIVoiceProvider().transcribe({ storageKey: key, mimeType: "audio/webm" })).rejects.toThrow(/status 429/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ nope: true }), { status: 200 })));
    await expect(new OpenAIVoiceProvider().transcribe({ storageKey: key, mimeType: "audio/webm" })).rejects.toThrow(/did not contain text/);
  });
});
