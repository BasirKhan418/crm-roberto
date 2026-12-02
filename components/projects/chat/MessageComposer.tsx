'use client';

import { useRef, useState, useSyncExternalStore, type ChangeEvent, type KeyboardEvent } from 'react';

import { FilmIcon, ImagesIcon, Loader2Icon, MicIcon, PaperclipIcon, SendIcon, SquareIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { toastChatFailure } from '@/components/projects/chat/chat-feedback';
import { PhotoPickerDialog, type PickedPhoto } from '@/components/projects/chat/PhotoPickerDialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { chatRequest, uploadChatFile, type ChatUploadedFile } from '@/hooks/chat-request';
import { useIsMobile } from '@/hooks/use-mobile';
import { browserCanRecord, useVoiceRecorder, type VoiceRecorderError, type VoiceRecording } from '@/hooks/useVoiceRecorder';
import { MEDIA_VIDEO_MIME_TYPES, MESSAGE_BODY_MAX } from '@/lib/media/constants';
import type { CompanyFeatureFlags } from '@/lib/company-features';
import { canAttachVideo, canRecordVoice, formatClock, shouldSendOnEnter, voiceFileName, type UiLocale } from '@/lib/chat/ui-format';
import { chatAcceptAttribute, chatFileMimeType, classifySelection } from '@/lib/chat/ui-files';
import type { ThreadItem } from '@/lib/chat/ui-types';
import { VOICE_MAX_DURATION_SEC } from '@/lib/chat/constants';
import { translate } from '@/lib/i18n/messages';
import { formatFileSize } from '@/lib/documents/format';

const subscribeNever = () => () => undefined;

/**
 * M06/F4: composer of an internal conversation: text (Enter sends on desktop, Shift+Enter = new line; the Send button
 * on phones), files (presign → PUT → message), project photos, a video ONLY with the videoMessages option, a voice
 * note ONLY with the voiceMessages option and a browser that can record (max 5 min, timer, cancel).
 */
export function MessageComposer({
  projectId,
  thread,
  locale,
  featureFlags,
  canShareExternally,
  onSent,
}: {
  projectId: string;
  thread: ThreadItem;
  locale: UiLocale;
  featureFlags?: Partial<CompanyFeatureFlags> | null;
  canShareExternally: boolean;
  onSent: () => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const photoButtonRef = useRef<HTMLButtonElement | null>(null);
  const browserRecords = useSyncExternalStore(subscribeNever, browserCanRecord, () => false);
  const voiceAvailable = canRecordVoice({ featureFlags, hasMediaRecorder: browserRecords, hasGetUserMedia: browserRecords });
  const videoAvailable = canAttachVideo(featureFlags);
  const basePath = `/api/projects/${projectId}/threads/${thread._id}`;
  const external = thread.visibility === 'external';

  const recorder = useVoiceRecorder({
    onComplete: (recording) => void sendVoice(recording),
    onError: (error: VoiceRecorderError) => toast.error(t(`voiceError.${error}`)),
  });
  const recording = recorder.state === 'recording';

  async function postMessage(payload: Record<string, unknown>): Promise<boolean> {
    const result = await chatRequest(`${basePath}/messages`, 'POST', payload);
    if (!result.ok) {
      toastChatFailure(locale, result);
      return false;
    }
    return true;
  }

  async function sendVoice(recordingData: VoiceRecording) {
    setSending(true);
    const uploaded = await uploadChatFile(`${basePath}/upload-presign`, recordingData.blob, voiceFileName(recordingData.mimeType, new Date()), recordingData.mimeType);
    if (!uploaded.ok) {
      setSending(false);
      toastChatFailure(locale, uploaded.failure);
      return;
    }
    const ok = await postMessage({ kind: 'voice', body: '', attachments: [{ ...uploaded.file, durationSec: recordingData.durationSec }] });
    setSending(false);
    if (ok) onSent();
  }

  /** Photos not yet shared with externals are shared first (projectMedia:manage only; the picker blocks the others). */
  async function shareSelectedPhotos(): Promise<boolean> {
    if (!external) return true;
    for (const photo of photos.filter((item) => !item.sharedExternally)) {
      const result = await chatRequest(`/api/projects/${projectId}/media/${photo._id}`, 'PATCH', { sharedExternally: true });
      if (!result.ok) {
        toastChatFailure(locale, result);
        return false;
      }
    }
    return true;
  }

  async function send() {
    if (sending || recording) return;
    const text = body.trim();
    if (!text && files.length === 0 && photos.length === 0) return;
    let kind: 'text' | 'file' | 'video' = 'text';
    if (files.length > 0) {
      const selection = classifySelection(
        files.map((file) => chatFileMimeType(file)),
        { videoAllowed: videoAvailable }
      );
      if (!selection.ok) {
        toast.error(t(`fileIssue.${selection.issue}`));
        return;
      }
      kind = selection.kind;
    }
    setSending(true);
    if (!(await shareSelectedPhotos())) {
      setSending(false);
      return;
    }
    const attachments: ChatUploadedFile[] = [];
    for (const file of files) {
      const uploaded = await uploadChatFile(`${basePath}/upload-presign`, file, file.name);
      if (!uploaded.ok) {
        setSending(false);
        toastChatFailure(locale, uploaded.failure);
        return;
      }
      attachments.push(uploaded.file);
    }
    const ok = await postMessage({ kind, body: text, attachments, mediaIds: photos.map((photo) => photo._id) });
    setSending(false);
    if (!ok) return;
    setBody('');
    setFiles([]);
    setPhotos([]);
    onSent();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (shouldSendOnEnter({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode }, isMobile)) {
      event.preventDefault();
      void send();
    }
  }

  function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (picked.length === 0) return;
    setFiles((current) => [...current, ...picked]);
  }

  const busy = sending || recorder.state === 'requesting';
  const canSend = !busy && !recording && (body.trim().length > 0 || files.length > 0 || photos.length > 0);
  const inputId = `chat-composer-${thread._id}`;

  return (
    <div className="border-t bg-background px-3 py-2 sm:px-4" data-testid="chat-composer">
      {files.length > 0 || photos.length > 0 ? (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label={t('pendingAttachments')}>
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex max-w-full items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">
              <span className="max-w-[12rem] truncate">{file.name}</span>
              <span className="text-muted-foreground">{formatFileSize(locale, file.size)}</span>
              <button
                type="button"
                className="rounded-full p-0.5 hover:bg-background focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => setFiles((current) => current.filter((_, position) => position !== index))}
                aria-label={t('removeFile', { name: file.name })}
                disabled={sending}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </li>
          ))}
          {photos.length > 0 ? (
            <li className="flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">
              <ImagesIcon className="size-3" aria-hidden />
              <span>{t('photosSelected', { count: photos.length })}</span>
              <button
                type="button"
                className="rounded-full p-0.5 hover:bg-background focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => setPhotos([])}
                aria-label={t('removePhotos')}
                disabled={sending}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}

      {recording ? (
        <div className="mb-2 flex items-center gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="chat-voice-recording">
          <span className="size-2.5 animate-pulse rounded-full bg-red-600" aria-hidden />
          <span role="timer" aria-live="off" aria-label={t('recordingTime')}>
            {formatClock(recorder.elapsedSec)} / {formatClock(VOICE_MAX_DURATION_SEC)}
          </span>
          <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={recorder.cancel} data-testid="chat-voice-cancel">
            {t('cancelRecording')}
          </Button>
        </div>
      ) : null}

      <Label htmlFor={inputId} className="sr-only">
        {t('messageLabel', { thread: thread.title })}
      </Label>
      <Textarea
        id={inputId}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={onKeyDown}
        rows={isMobile ? 2 : 3}
        maxLength={MESSAGE_BODY_MAX}
        placeholder={isMobile ? t('placeholderMobile') : t('placeholder')}
        disabled={sending || recording}
        className="max-h-48 min-h-11 resize-y"
        data-testid="chat-composer-input"
        aria-describedby={isMobile ? undefined : `${inputId}-hint`}
      />
      {isMobile ? null : (
        <p id={`${inputId}-hint`} className="sr-only">
          {t('enterHint')}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <input ref={fileInputRef} type="file" multiple className="hidden" accept={chatAcceptAttribute(false)} onChange={addFiles} tabIndex={-1} aria-hidden />
        <Button type="button" variant="ghost" size="sm" onClick={() => fileInputRef.current?.click()} disabled={busy || recording} data-testid="chat-attach-file">
          <PaperclipIcon className="size-4" aria-hidden />
          <span className="sr-only sm:not-sr-only">{t('attachFiles')}</span>
        </Button>
        {videoAvailable ? (
          <>
            <input ref={videoInputRef} type="file" className="hidden" accept={MEDIA_VIDEO_MIME_TYPES.join(',')} onChange={addFiles} tabIndex={-1} aria-hidden />
            <Button type="button" variant="ghost" size="sm" onClick={() => videoInputRef.current?.click()} disabled={busy || recording} data-testid="chat-attach-video">
              <FilmIcon className="size-4" aria-hidden />
              <span className="sr-only sm:not-sr-only">{t('attachVideo')}</span>
            </Button>
          </>
        ) : null}
        <Button ref={photoButtonRef} type="button" variant="ghost" size="sm" onClick={() => setPickerOpen(true)} disabled={busy || recording} data-testid="chat-share-photos">
          <ImagesIcon className="size-4" aria-hidden />
          <span className="sr-only sm:not-sr-only">{t('sharePhotos')}</span>
        </Button>
        {voiceAvailable ? (
          <Button
            type="button"
            variant={recording ? 'destructive' : 'ghost'}
            size="sm"
            aria-pressed={recording}
            onClick={() => (recording ? recorder.stop() : void recorder.start())}
            disabled={sending || recorder.state === 'requesting' || files.length > 0 || photos.length > 0}
            data-testid="chat-voice-record"
          >
            {recording ? <SquareIcon className="size-4" aria-hidden /> : <MicIcon className="size-4" aria-hidden />}
            <span className="sr-only sm:not-sr-only">{recording ? t('stopAndSendVoice') : t('recordVoice')}</span>
          </Button>
        ) : null}
        <Button type="button" size="sm" className="ml-auto" onClick={() => void send()} disabled={!canSend} data-testid="chat-send">
          {sending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
          {sending ? t('sending') : t('send')}
        </Button>
      </div>

      {pickerOpen ? (
        <PhotoPickerDialog
          projectId={projectId}
          locale={locale}
          external={external}
          canShareExternally={canShareExternally}
          initial={photos}
          returnFocusRef={photoButtonRef}
          onClose={() => setPickerOpen(false)}
          onConfirm={(picked) => {
            setPhotos(picked);
            setPickerOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
