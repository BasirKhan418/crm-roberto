/**
 * M06/F4: pure display helpers of the project chat and the external portal (client-safe, no mongoose, no DOM).
 * Unit-tested in tests/unit/chat/ui-format.test.ts.
 */
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { VOICE_MAX_DURATION_SEC } from "@/lib/chat/constants";
import { formatBytes, secondsToMinutes } from "@/lib/usage/format";
import type { UsageMetric } from "@/lib/usage/quotas";

export type UiLocale = "en" | "fr";

/** "Jean-Marc Dupont" → "JD", "anna" → "A", "" → "?" (avatar fallback). */
export function initialsOf(name: string | null | undefined): string {
  const words = String(name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0].charAt(0);
  const last = words.length > 1 ? words[words.length - 1].charAt(0) : "";
  return `${first}${last}`.toUpperCase();
}

/** 0 → "0:00", 75.4 → "1:15", 300 → "5:00" (recording timer, voice note length). Negative / NaN → "0:00". */
export function formatClock(seconds: number | null | undefined): string {
  const total = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

/**
 * Duration sent with a voice note: elapsed recording time in seconds, one decimal, at least 0.1 s (the API refuses
 * 0) and at most VOICE_MAX_DURATION_SEC (the recorder stops itself at the limit).
 */
export function voiceDurationSec(elapsedMs: number): number {
  const seconds = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs / 1000 : 0;
  const rounded = Math.round(seconds * 10) / 10;
  return Math.min(VOICE_MAX_DURATION_SEC, Math.max(0.1, rounded));
}

/** "audio/webm;codecs=opus" → "audio/webm" (the API allow-list has no parameters). */
export function baseMimeType(type: string | null | undefined): string {
  return String(type ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
}

/**
 * Recording format: audio/webm where supported (Chrome, Firefox, Edge), else audio/mp4 (iOS / macOS Safari);
 * null when the browser supports neither (the record button is then hidden).
 */
export function pickRecorderMimeType(isTypeSupported: (type: string) => boolean): "audio/webm" | "audio/mp4" | null {
  for (const type of ["audio/webm", "audio/mp4"] as const) {
    try {
      if (isTypeSupported(type)) return type;
    } catch {
      // Some browsers throw for unknown types: try the next one.
    }
  }
  return null;
}

/** File name of a recorded voice note: "voice-2026-12-02-1430.webm" / ".m4a". */
export function voiceFileName(mimeType: string, now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const extension = baseMimeType(mimeType) === "audio/mp4" ? "m4a" : baseMimeType(mimeType) === "audio/ogg" ? "ogg" : baseMimeType(mimeType) === "audio/mpeg" ? "mp3" : "webm";
  return `voice-${stamp}.${extension}`;
}

/** The voice button shows ONLY when the company's voiceMessages option is on AND the browser can record. */
export function canRecordVoice(params: { featureFlags?: Partial<CompanyFeatureFlags> | null; hasMediaRecorder: boolean; hasGetUserMedia: boolean }): boolean {
  return params.featureFlags?.voiceMessages === true && params.hasMediaRecorder && params.hasGetUserMedia;
}

/** The video attach button shows ONLY when the company's videoMessages option is on. */
export function canAttachVideo(featureFlags?: Partial<CompanyFeatureFlags> | null): boolean {
  return featureFlags?.videoMessages === true;
}

/**
 * Composer keyboard rule: Enter sends on desktop (Shift+Enter = new line); on phones Enter is always a new line
 * (the Send button sends). Never while an IME composition is in progress.
 */
export function shouldSendOnEnter(event: { key: string; shiftKey: boolean; isComposing?: boolean; keyCode?: number }, isMobile: boolean): boolean {
  if (event.key !== "Enter" || event.shiftKey || isMobile) return false;
  if (event.isComposing || event.keyCode === 229) return false;
  return true;
}

/** "14:05" (Luxembourg wall time) of a message instant; "" when invalid. The log shows the day in separators. */
export function formatMessageTime(locale: UiLocale, iso: string | null | undefined, timeZone = "Europe/Luxembourg"): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone }).format(date);
}

/** Usage numbers of a 402 toast in the metric's own unit: bytes → "1.5 GB", seconds → "12 min". */
export function formatUsageAmount(metric: UsageMetric, value: number, locale: UiLocale): string {
  if (metric === "storageBytes" || metric === "videoBytes") return formatBytes(value, locale);
  return `${secondsToMinutes(value)} min`;
}
