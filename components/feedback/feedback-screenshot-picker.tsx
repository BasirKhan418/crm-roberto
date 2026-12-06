'use client';

import { useRef, useState } from 'react';
import { CameraIcon, ImagePlusIcon, XIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import {
  FEEDBACK_MAX_SCREENSHOT_BYTES,
  FEEDBACK_MAX_SCREENSHOTS,
  FEEDBACK_SCREENSHOT_ACCEPT,
  isFeedbackScreenshotType,
} from '@/lib/feedback/constants';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type FeedbackScreenshotDraft = { id: string; file: File; previewUrl: string };

const MAX_MB = Math.round(FEEDBACK_MAX_SCREENSHOT_BYTES / (1024 * 1024));

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function revokeScreenshotDrafts(drafts: FeedbackScreenshotDraft[]) {
  for (const draft of drafts) URL.revokeObjectURL(draft.previewUrl);
}

/** Up to 5 images (camera or files), each under 10 MB, with previews: same picker as ROBYGEST's feedback. */
export function FeedbackScreenshotPicker({
  screenshots,
  onChange,
  disabled = false,
}: {
  screenshots: FeedbackScreenshotDraft[];
  onChange: (next: FeedbackScreenshotDraft[]) => void;
  disabled?: boolean;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `feedback.${key}`, vars);
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  function addFiles(files: FileList | null) {
    if (!files || disabled) return;
    const next = [...screenshots];
    let problem: string | null = null;
    for (const file of Array.from(files)) {
      if (next.length >= FEEDBACK_MAX_SCREENSHOTS) {
        problem = t('errors.tooMany', { max: FEEDBACK_MAX_SCREENSHOTS });
        break;
      }
      if (!isFeedbackScreenshotType(file.type || 'image/jpeg')) {
        problem = t('errors.imageOnly');
        continue;
      }
      if (file.size > FEEDBACK_MAX_SCREENSHOT_BYTES) {
        problem = t('errors.tooLarge', { size: MAX_MB });
        continue;
      }
      next.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, previewUrl: URL.createObjectURL(file) });
    }
    setError(problem);
    onChange(next);
    if (inputRef.current) inputRef.current.value = '';
  }

  function remove(id: string) {
    const target = screenshots.find((item) => item.id === id);
    if (target) URL.revokeObjectURL(target.previewUrl);
    onChange(screenshots.filter((item) => item.id !== id));
    setError(null);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold">
          {t('screenshots')} <span className="font-normal text-muted-foreground">({t('optional')})</span>
        </p>
        <p className="text-[11px] text-muted-foreground">
          {screenshots.length}/{FEEDBACK_MAX_SCREENSHOTS}
        </p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={FEEDBACK_SCREENSHOT_ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        disabled={disabled || screenshots.length >= FEEDBACK_MAX_SCREENSHOTS}
        onChange={(event) => addFiles(event.target.files)}
        data-testid="feedback-file-input"
      />
      {screenshots.length > 0 ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {screenshots.map((shot) => (
            <div key={shot.id} className="relative overflow-hidden rounded-xl border bg-muted/40">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={shot.previewUrl} alt={shot.file.name} className="aspect-[5/3] w-full object-cover" />
              <div className="flex items-center justify-between gap-1 px-2 py-1">
                <span className="min-w-0 truncate text-[10px] text-muted-foreground">{formatBytes(shot.file.size)}</span>
                <button
                  type="button"
                  className="inline-flex size-7 items-center justify-center rounded-md text-destructive hover:bg-destructive/10"
                  aria-label={t('removeScreenshot')}
                  disabled={disabled}
                  onClick={() => remove(shot.id)}
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {screenshots.length < FEEDBACK_MAX_SCREENSHOTS ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className={cn(
            'flex min-h-14 w-full items-center gap-3 rounded-xl border-2 border-dashed px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-primary/5',
            disabled && 'pointer-events-none opacity-60'
          )}
          data-testid="feedback-add-screenshot"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
            <ImagePlusIcon className="size-4 text-primary" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold">
              {t('addScreenshot')} <span className="font-normal text-muted-foreground">({t('optional')})</span>
            </span>
            <span className="block text-[10px] leading-tight text-muted-foreground">{t('screenshotHint', { max: FEEDBACK_MAX_SCREENSHOTS, size: MAX_MB })}</span>
          </span>
          <CameraIcon className="size-4 shrink-0 text-primary" />
        </button>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
