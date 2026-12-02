'use client';

import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';

import { Loader2Icon, PaperclipIcon, SendIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiMessageText } from '@/hooks/business-query';
import { chatRequest, uploadChatFile, type ChatRequestResult, type ChatUploadedFile } from '@/hooks/chat-request';
import { useIsMobile } from '@/hooks/use-mobile';
import { shouldSendOnEnter, type UiLocale } from '@/lib/chat/ui-format';
import { chatAcceptAttribute, chatFileMimeType, classifySelection } from '@/lib/chat/ui-files';
import { formatFileSize } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';
import { MESSAGE_BODY_MAX } from '@/lib/media/constants';

type Failure = Extract<ChatRequestResult<unknown>, { ok: false }>;

/**
 * M06/F4: composer of the external portal: text (Enter sends on desktop, the Send button on phones) and files when
 * the participant may upload (presign on the portal's own route → PUT → message). Never voice or video.
 */
export function ExternalComposer({ basePath, threadId, threadTitle, locale, canUpload, onSent }: { basePath: string; threadId: string; threadTitle: string; locale: UiLocale; canUpload: boolean; onSent: () => void }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `external.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const threadPath = `${basePath}/threads/${threadId}`;

  function fail(failure: Failure) {
    if (failure.status === 402) toast.error(t('quotaExceeded'));
    else if (failure.status === 404) toast.error(t('invalidBody'));
    else toast.error(apiMessageText(locale, failure.message, 'external.ui.sendFailed'));
  }

  async function send() {
    if (sending) return;
    const text = body.trim();
    if (!text && files.length === 0) return;
    let kind: 'text' | 'file' = 'text';
    if (files.length > 0) {
      const selection = classifySelection(
        files.map((file) => chatFileMimeType(file)),
        { videoAllowed: false }
      );
      if (!selection.ok) {
        toast.error(translate(locale, `projectChat.ui.fileIssue.${selection.issue}`));
        return;
      }
      kind = 'file';
    }
    setSending(true);
    const attachments: ChatUploadedFile[] = [];
    for (const file of files) {
      const uploaded = await uploadChatFile(`${threadPath}/upload-presign`, file, file.name);
      if (!uploaded.ok) {
        setSending(false);
        fail(uploaded.failure);
        return;
      }
      attachments.push(uploaded.file);
    }
    const result = await chatRequest(`${threadPath}/messages`, 'POST', { kind, body: text, attachments });
    setSending(false);
    if (!result.ok) {
      fail(result);
      return;
    }
    setBody('');
    setFiles([]);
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
    if (picked.length > 0) setFiles((current) => [...current, ...picked]);
  }

  const inputId = `external-composer-${threadId}`;
  const canSend = !sending && (body.trim().length > 0 || files.length > 0);

  return (
    <div className="border-t bg-background px-3 py-2 sm:px-4">
      {files.length > 0 ? (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label={t('pendingFiles')}>
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex max-w-full items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">
              <span className="max-w-[10rem] truncate">{file.name}</span>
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
        </ul>
      ) : null}
      <Label htmlFor={inputId} className="sr-only">
        {t('messageLabel', { thread: threadTitle })}
      </Label>
      <Textarea
        id={inputId}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={onKeyDown}
        rows={2}
        maxLength={MESSAGE_BODY_MAX}
        placeholder={isMobile ? t('placeholderMobile') : t('placeholder')}
        disabled={sending}
        className="max-h-40 min-h-11 resize-y"
        data-testid="external-composer-input"
      />
      <div className="mt-2 flex items-center gap-2">
        {canUpload ? (
          <>
            <input ref={fileInputRef} type="file" multiple className="hidden" accept={chatAcceptAttribute(false)} onChange={addFiles} tabIndex={-1} aria-hidden />
            <Button type="button" variant="ghost" size="sm" onClick={() => fileInputRef.current?.click()} disabled={sending} data-testid="external-attach-file">
              <PaperclipIcon className="size-4" aria-hidden />
              {t('attachFiles')}
            </Button>
          </>
        ) : null}
        <Button type="button" size="sm" className="ml-auto" onClick={() => void send()} disabled={!canSend} data-testid="external-send">
          {sending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
          {sending ? t('sending') : t('send')}
        </Button>
      </div>
    </div>
  );
}
