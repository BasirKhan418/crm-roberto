/**
 * M06 §4.4 / B6: voice-to-text behind a provider interface (MEDIVOICE readiness). Only the OpenAI implementation is
 * built: POST https://api.openai.com/v1/audio/transcriptions over fetch (no SDK), model TRANSCRIPTION_MODEL (default
 * "whisper-1"). The voice note's real MIME type is passed through (Chrome audio/webm, iOS Safari audio/mp4, M06 §9)
 * with a matching file extension. AI_MOCK=1 (tests) returns tests/fixtures/ai/voice_transcription.json and never
 * calls the network. Nothing reads a secret at import time. Server-only.
 */
import { promises as fs } from "fs";
import path from "path";

import { readStoredObject } from "@/lib/chat/storage";
import { MEDIA_MAX_UPLOAD_BYTES } from "@/lib/media/constants";

export type VoiceLanguageHint = "fr" | "en" | "de" | "lb";

export type TranscribeInput = {
  storageKey: string;
  mimeType: string;
  languageHint?: VoiceLanguageHint;
  /** The client's duration, used when the provider's answer carries none (models without verbose_json). */
  durationHintSec?: number;
};

export type TranscribeResult = { text: string; language: string; durationSec: number };

export interface VoiceProvider {
  name: "openai" | "medivoice";
  transcribe(input: TranscribeInput): Promise<TranscribeResult>;
}

export const OPENAI_TRANSCRIPTION_URL = "https://api.openai.com/v1/audio/transcriptions";
export const DEFAULT_TRANSCRIPTION_MODEL = "whisper-1";
/** OpenAI rejects audio files above 25 MB. */
export const OPENAI_TRANSCRIPTION_MAX_BYTES = 25 * 1024 * 1024;

export class VoiceProviderNotImplementedError extends Error {
  constructor(provider: string) {
    super(`Voice provider "${provider}" is not implemented: only VOICE_PROVIDER=openai is available (a MEDIVOICE adapter must implement VoiceProvider in lib/media/voice-provider.ts)`);
    this.name = "VoiceProviderNotImplementedError";
  }
}

/** File name sent with the audio so the API detects the container (webm / m4a / mp3 / ogg). */
export function audioFileName(mimeType: string): string {
  const mime = mimeType.trim().toLowerCase();
  if (mime === "audio/webm") return "voice.webm";
  if (mime === "audio/mp4") return "voice.m4a";
  if (mime === "audio/mpeg") return "voice.mp3";
  if (mime === "audio/ogg") return "voice.ogg";
  return "voice.bin";
}

const LANGUAGE_NAMES: Record<string, string> = { english: "en", french: "fr", german: "de", luxembourgish: "lb", portuguese: "pt", italian: "it", spanish: "es", dutch: "nl" };

/** Whisper's verbose_json answers full language names ("french"); store ISO 639-1 codes. */
export function normalizeLanguage(value: unknown): string {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return "";
  return LANGUAGE_NAMES[text] ?? text;
}

async function readMockFixture(): Promise<TranscribeResult> {
  const raw = await fs.readFile(path.join(process.cwd(), "tests", "fixtures", "ai", "voice_transcription.json"), "utf8");
  const parsed = JSON.parse(raw) as Partial<TranscribeResult>;
  return { text: String(parsed.text ?? ""), language: normalizeLanguage(parsed.language), durationSec: Number(parsed.durationSec ?? 0) };
}

export class OpenAIVoiceProvider implements VoiceProvider {
  readonly name = "openai" as const;

  async transcribe(input: TranscribeInput): Promise<TranscribeResult> {
    if (process.env.AI_MOCK === "1") return readMockFixture();
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) throw new Error("OPENAI_API_KEY is not configured");
    const model = process.env.TRANSCRIPTION_MODEL?.trim() || DEFAULT_TRANSCRIPTION_MODEL;
    const audio = await readStoredObject(input.storageKey, Math.min(MEDIA_MAX_UPLOAD_BYTES, OPENAI_TRANSCRIPTION_MAX_BYTES));
    const verbose = model.startsWith("whisper");

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(audio)], { type: input.mimeType }), audioFileName(input.mimeType));
    form.append("model", model);
    form.append("response_format", verbose ? "verbose_json" : "json");
    if (input.languageHint) form.append("language", input.languageHint);

    const response = await fetch(OPENAI_TRANSCRIPTION_URL, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form });
    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(`OpenAI transcription failed with status ${response.status}: ${errorText.slice(0, 300)}`);
    }
    const payload = (await response.json()) as { text?: unknown; language?: unknown; duration?: unknown };
    if (typeof payload.text !== "string") throw new Error("OpenAI transcription response did not contain text");
    const duration = typeof payload.duration === "number" && Number.isFinite(payload.duration) && payload.duration > 0 ? payload.duration : (input.durationHintSec ?? 0);
    return { text: payload.text, language: normalizeLanguage(payload.language) || input.languageHint || "", durationSec: duration };
  }
}

/** VOICE_PROVIDER: "openai" (default) only; "medivoice" (or anything else) throws a clear NotImplemented error. */
export function getVoiceProvider(): VoiceProvider {
  const name = (process.env.VOICE_PROVIDER || "openai").trim().toLowerCase();
  if (name === "openai") return new OpenAIVoiceProvider();
  throw new VoiceProviderNotImplementedError(name);
}
