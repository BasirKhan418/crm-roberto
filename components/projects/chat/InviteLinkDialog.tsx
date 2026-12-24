'use client';

import { useState, useSyncExternalStore, type RefObject } from 'react';

import { CheckIcon, CopyIcon, Share2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useIsMobile } from '@/hooks/use-mobile';
import type { UiLocale } from '@/lib/chat/ui-format';
import { translate } from '@/lib/i18n/messages';

const subscribeNever = () => () => undefined;
const canNativeShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

/**
 * M06/F4: the magic link returned ONCE by POST /external-participants and POST …/renew (never listed again):
 * copy (navigator.clipboard) and, on phones, the native share sheet (navigator.share).
 */
export function InviteLinkDialog({
  locale,
  name,
  url,
  emailSent,
  returnFocusRef,
  onClose,
}: {
  locale: UiLocale;
  name: string;
  url: string;
  emailSent: boolean;
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectChat.ui.${key}`, vars);
  const isMobile = useIsMobile();
  const shareAvailable = useSyncExternalStore(subscribeNever, canNativeShare, () => false);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success(t('linkCopied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  async function share() {
    try {
      await navigator.share({ title: t('shareTitle'), text: t('shareText', { name }), url });
    } catch (error) {
      if ((error as { name?: string })?.name !== 'AbortError') toast.error(t('shareFailed'));
    }
  }

  return (
    <Dialog guard={false} open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="sm:max-w-lg"
        data-testid="ext-link-dialog"
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('linkTitle', { name })}</DialogTitle>
          <DialogDescription>{emailSent ? t('linkEmailed') : t('linkNotEmailed')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="ext-invite-link">{t('inviteLink')}</Label>
          <Input id="ext-invite-link" value={url} readOnly onFocus={(event) => event.currentTarget.select()} className="font-mono text-xs" data-testid="ext-invite-link" />
          <p className="text-xs text-muted-foreground">{t('linkOnce')}</p>
        </div>
        <DialogFooter className="gap-2">
          {isMobile && shareAvailable ? (
            <Button type="button" variant="outline" onClick={() => void share()} data-testid="ext-link-share">
              <Share2Icon className="size-4" aria-hidden />
              {t('shareLink')}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={() => void copy()} data-testid="ext-link-copy">
            {copied ? <CheckIcon className="size-4" aria-hidden /> : <CopyIcon className="size-4" aria-hidden />}
            {copied ? t('copied') : t('copyLink')}
          </Button>
          <Button type="button" onClick={onClose}>
            {t('done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
