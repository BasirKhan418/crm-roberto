'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Loader2Icon, LifeBuoyIcon } from 'lucide-react';
import { toast } from 'sonner';

import { FeedbackScreenshotPicker, revokeScreenshotDrafts, type FeedbackScreenshotDraft } from '@/components/feedback/feedback-screenshot-picker';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuthMe } from '@/hooks/useAuthMe';
import { FEEDBACK_MAX_MESSAGE_LENGTH, FEEDBACK_TYPES, feedbackModuleKey, type FeedbackType } from '@/lib/feedback/constants';
import { translate } from '@/lib/i18n/messages';

type Uploaded = { originalName: string; mimeType: string; sizeBytes: number; storageKey: string };

async function uploadScreenshot(file: File): Promise<Uploaded> {
  const mimeType = (file.type || 'image/jpeg').toLowerCase();
  const presign = await fetch('/api/feedback/upload-presign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, mimeType, sizeBytes: file.size }),
  });
  const body = (await presign.json().catch(() => null)) as { success?: boolean; uploadUrl?: string; key?: string } | null;
  if (!presign.ok || !body?.uploadUrl || !body.key) throw new Error('presign');
  const put = await fetch(body.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: file });
  if (!put.ok) throw new Error('upload');
  return { originalName: file.name, mimeType, sizeBytes: file.size, storageKey: body.key };
}

/** The ROBYGEST support dialog: type, message, screenshots; the request is emailed to the support team. */
export function FeedbackDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const pathname = usePathname() ?? '/';
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `feedback.${key}`, vars);
  const [type, setType] = useState<FeedbackType | ''>('');
  const [message, setMessage] = useState('');
  const [screenshots, setScreenshots] = useState<FeedbackScreenshotDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setType('');
    setMessage('');
    setScreenshots((current) => {
      revokeScreenshotDrafts(current);
      return [];
    });
    setError(null);
    setSubmitting(false);
  }, [open]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!type) return setError(t('errors.typeRequired'));
    if (!message.trim()) return setError(t('errors.messageRequired'));
    setError(null);
    setSubmitting(true);
    try {
      const uploaded: Uploaded[] = [];
      for (const shot of screenshots) {
        try {
          uploaded.push(await uploadScreenshot(shot.file));
        } catch {
          throw new Error(t('errors.uploadFailed'));
        }
      }
      const response = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedbackType: type, message: message.trim(), modulePath: pathname, screenshots: uploaded }),
      });
      if (!response.ok) throw new Error(t('errors.sendFailed'));
      toast.success(t('sent'));
      onOpenChange(false);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : t('errors.sendFailed'));
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (submitting ? undefined : onOpenChange(next))}>
      <DialogContent className="flex max-h-[calc(var(--app-viewport-height)-1rem)] w-[calc(100%-1rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl p-0" data-testid="feedback-dialog">
        <DialogHeader className="space-y-1.5 border-b px-5 py-4 pr-12 text-left sm:px-6">
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <LifeBuoyIcon className="size-5 text-primary" aria-hidden />
            {t('title')}
          </DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            <span className="font-medium text-foreground">{user?.name}</span>
            {' · '}
            <span className="break-all">{user?.email}</span>
            {' · '}
            <span>{t(`modules.${feedbackModuleKey(pathname)}`)}</span>
          </p>
        </DialogHeader>
        <form id="feedback-form" className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 sm:px-6" onSubmit={(event) => void submit(event)}>
          <div className="space-y-1.5">
            <Label htmlFor="feedback-type">
              {t('type')} <span className="text-destructive">*</span>
            </Label>
            <Select value={type} onValueChange={(value) => { setType(value as FeedbackType); setError(null); }}>
              <SelectTrigger id="feedback-type" className="h-11 w-full sm:w-72" data-testid="feedback-type">
                <SelectValue placeholder={t('typePlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {FEEDBACK_TYPES.map((value) => (
                  <SelectItem key={value} value={value} data-testid={`feedback-type-${value}`}>
                    {t(`types.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="feedback-message">
              {t('message')} <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="feedback-message"
              value={message}
              onChange={(event) => { setMessage(event.target.value); setError(null); }}
              placeholder={t('messagePlaceholder')}
              className="min-h-24 resize-y text-base sm:text-sm"
              rows={4}
              maxLength={FEEDBACK_MAX_MESSAGE_LENGTH}
              data-testid="feedback-message"
            />
          </div>
          <FeedbackScreenshotPicker screenshots={screenshots} onChange={setScreenshots} disabled={submitting} />
          {error ? <p className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p> : null}
        </form>
        <DialogFooter className="gap-2 border-t px-5 py-3 sm:px-6">
          <Button type="button" variant="outline" className="h-11 w-full sm:w-auto" disabled={submitting} onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" form="feedback-form" className="h-11 w-full sm:w-auto sm:min-w-32" disabled={submitting} data-testid="feedback-submit">
            {submitting ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {submitting ? t('sending') : t('submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const FeedbackContext = createContext<() => void>(() => undefined);

/** Opens the support dialog from anywhere in the CRM (header, menu, sidebar). */
export function useOpenFeedback() {
  return useContext(FeedbackContext);
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Opened from a menu: wait for the menu to close so focus and pointer events go to the dialog.
  const openDialog = useCallback(() => window.setTimeout(() => setOpen(true), 0), []);
  const value = useMemo(() => openDialog, [openDialog]);
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <FeedbackDialog open={open} onOpenChange={setOpen} />
    </FeedbackContext.Provider>
  );
}
