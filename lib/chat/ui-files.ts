/**
 * M06/F4: pure helpers of the chat composers (internal tab and external portal): the declared MIME type of a picked
 * file and the message kind a selection becomes. Mirrors the server rules of lib/chat/message-rules.ts (a file
 * message never carries audio / video; a video message is exactly one video and needs the videoMessages option;
 * externals send text and files only). Unit-tested in tests/unit/chat/ui-files.test.ts.
 */
import { MAX_ATTACHMENTS_PER_MESSAGE } from "@/lib/chat/constants";
import { CHAT_AUDIO_MIME_TYPES, CHAT_ALLOWED_MIME_TYPES, MEDIA_VIDEO_MIME_TYPES } from "@/lib/media/constants";

const EXTENSION_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heic",
  mp4: "video/mp4",
  mov: "video/quicktime",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  webm: "audio/webm",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
};

/** The browser's type (normalised), else from the extension (iOS often leaves HEIC / MOV untyped). */
export function chatFileMimeType(file: { name: string; type?: string | null }): string {
  const type = String(file.type ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (type === "image/heif") return "image/heic";
  if (type === "image/jpg") return "image/jpeg";
  if (type) return type;
  const extension = file.name.includes(".") ? (file.name.split(".").pop()?.toLowerCase() ?? "") : "";
  return EXTENSION_TYPES[extension] ?? "application/octet-stream";
}

const isAudio = (mime: string) => (CHAT_AUDIO_MIME_TYPES as readonly string[]).includes(mime);
const isVideo = (mime: string) => (MEDIA_VIDEO_MIME_TYPES as readonly string[]).includes(mime);
const isAllowed = (mime: string) => (CHAT_ALLOWED_MIME_TYPES as readonly string[]).includes(mime);

export type SelectionIssue = "notAllowed" | "audioNotAllowed" | "videoDisabled" | "videoAlone" | "tooMany";
export type SelectionResult = { ok: true; kind: "file" | "video" } | { ok: false; issue: SelectionIssue };

/**
 * Kind of message a selection of files becomes, or the first problem (i18n key projectChat.ui.fileIssue.<issue>).
 * Voice notes are recorded, never picked (an audio file would bypass the paid option's duration check).
 */
export function classifySelection(mimeTypes: readonly string[], options: { videoAllowed: boolean }): SelectionResult {
  if (mimeTypes.length === 0) return { ok: false, issue: "notAllowed" };
  if (mimeTypes.length > MAX_ATTACHMENTS_PER_MESSAGE) return { ok: false, issue: "tooMany" };
  if (mimeTypes.some((mime) => !isAllowed(mime))) return { ok: false, issue: "notAllowed" };
  if (mimeTypes.some(isAudio)) return { ok: false, issue: "audioNotAllowed" };
  const videos = mimeTypes.filter(isVideo).length;
  if (videos === 0) return { ok: true, kind: "file" };
  if (!options.videoAllowed) return { ok: false, issue: "videoDisabled" };
  if (mimeTypes.length !== 1) return { ok: false, issue: "videoAlone" };
  return { ok: true, kind: "video" };
}

/** `accept` attribute of the file inputs (videos only when the option is on; never audio). */
export function chatAcceptAttribute(videoAllowed: boolean): string {
  return (CHAT_ALLOWED_MIME_TYPES as readonly string[]).filter((mime) => !isAudio(mime) && (videoAllowed || !isVideo(mime))).join(",");
}
