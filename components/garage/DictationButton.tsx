'use client';

import { Loader2Icon, MicIcon, SquareIcon } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { apiMessageText } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { browserCanRecord, useVoiceRecorder, type VoiceRecording } from '@/hooks/useVoiceRecorder';
import { translate } from '@/lib/i18n/messages';

const subscribeNever = () => () => undefined;

/**
 * Garage sector (§19): dictate a diagnosis or a recommendation. Records with the browser microphone, sends the audio to
 * /api/projects/[id]/dictation (AI transcription option and monthly minutes) and hands the text back to append to the
 * field, where the user edits it. Shown only when the browser can record and the option is on.
 */
export function DictationButton({ projectId, onText, label }: { projectId: string; onText: (text: string) => void; label?: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.dictation.${key}`, vars);
  const { user } = useAuthMe();
  const browserRecords = useSyncExternalStore(subscribeNever, browserCanRecord, () => false);
  const [sending, setSending] = useState(false);

  const transcribe = async (recording: VoiceRecording) => {
    setSending(true);
    try {
      const body = new FormData();
      body.append('file', new File([recording.blob], 'dictation', { type: recording.mimeType }));
      body.append('durationSec', String(Math.ceil(recording.durationSec)));
      body.append('language', locale === 'en' ? 'en' : 'fr');
      const response = await fetch(`/api/projects/${projectId}/dictation`, { method: 'POST', body });
      const json = (await response.json().catch(() => ({}))) as { text?: string; message?: string };
      if (!response.ok || typeof json.text !== 'string') return void toast.error(apiMessageText(locale, json.message ?? null, 'garage.dictation.errors.failed'));
      if (!json.text) return void toast.info(t('empty'));
      onText(json.text);
      toast.success(t('done'));
    } finally {
      setSending(false);
    }
  };

  const recorder = useVoiceRecorder({ onComplete: (recording) => void transcribe(recording), onError: (error) => toast.error(t(`errors.${error}`)) });
  if (!browserRecords || !user?.featureFlags?.aiTranscription) return null;
  const recording = recorder.state === 'recording';

  return (
    <Button
      type="button"
      variant={recording ? 'destructive' : 'outline'}
      size="sm"
      className="h-8"
      disabled={sending || recorder.state === 'requesting'}
      onClick={() => (recording ? recorder.stop() : void recorder.start())}
      aria-label={recording ? t('stop') : (label ?? t('start'))}
      data-testid="dictation-button"
    >
      {sending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : recording ? <SquareIcon className="size-3.5" aria-hidden /> : <MicIcon className="size-4" aria-hidden />}
      {sending ? t('transcribing') : recording ? t('recording', { seconds: Math.floor(recorder.elapsedSec) }) : t('start')}
    </Button>
  );
}

/** Appends dictated text to a field's current value (new paragraph when the field is not empty). */
export const appendDictation = (current: string, text: string) => (current.trim() ? `${current.trimEnd()}\n${text}` : text);
