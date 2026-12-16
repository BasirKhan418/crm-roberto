'use client';

import { CopyIcon, Link2Icon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { createPortalAccess, revokePortalAccess, usePortalAccess, type PortalAccessItem, type PortalTarget } from '@/hooks/usePortalAccess';
import { PORTAL_CLAIM_DEFAULT_DAYS, PORTAL_CUSTOMER_DEFAULT_DAYS } from '@/lib/garage/portal';
import { translate } from '@/lib/i18n/messages';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

type Recipient = 'insurer' | 'expert' | 'other';
export type PortalClaimContext = { documents: Array<{ _id: string; name: string; kind?: string | null }>; insurerEmail: string | null; expertEmail: string | null; hasInsurer: boolean; hasExpert: boolean };

const STATUS_VARIANT: Record<PortalAccessItem['status'], 'default' | 'secondary' | 'outline'> = { active: 'default', revoked: 'outline', expired: 'secondary' };

/**
 * Garage portal (§18): the portal links of a customer (their customer area) or of a claim (read-only insurer / expert
 * access to chosen documents). Create (optionally e-mailed; the URL is shown once), list with status and visits,
 * revoke.
 */
export function PortalAccessPanel({ target, canEdit, claim }: { target: PortalTarget; canEdit: boolean; claim?: PortalClaimContext }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.portal.${key}`, vars);
  const { items, isLoading, error, mutate } = usePortalAccess(target);
  const [open, setOpen] = useState(false);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<PortalAccessItem | null>(null);
  const dateFormat = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeZone: BUSINESS_TIME_ZONE });
  const isClaim = target.kind === 'claim';

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('copied'));
    } catch {
      /* the field stays selectable */
    }
  };

  const revoke = async () => {
    if (!revoking) return;
    const result = await revokePortalAccess(target, revoking._id);
    setRevoking(null);
    if (!result.ok) return void toast.error(apiMessageText(locale, result.message));
    toast.success(t('revoked'));
    await mutate();
  };

  return (
    <Card className="rounded-2xl" data-testid={isClaim ? 'claim-portal-access' : 'customer-portal-access'}>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <Link2Icon className="size-4" aria-hidden />
            {t(isClaim ? 'claimTitle' : 'title')}
          </CardTitle>
          <CardDescription>{t(isClaim ? 'claimIntro' : 'intro')}</CardDescription>
        </div>
        {canEdit ? (
          <Button size="sm" onClick={() => setOpen(true)} data-testid="portal-create">
            <PlusIcon className="size-4" aria-hidden />
            {t('create')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {createdUrl ? (
          <div className="space-y-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-950/40" data-testid="portal-created-url">
            <p className="text-sm font-medium">{t('linkOnce')}</p>
            <div className="flex gap-2">
              <Input readOnly value={createdUrl} onFocus={(event) => event.currentTarget.select()} aria-label={t('linkOnce')} />
              <Button type="button" variant="outline" onClick={() => void copy(createdUrl)}>
                <CopyIcon className="size-4" aria-hidden />
                {t('copy')}
              </Button>
            </div>
          </div>
        ) : null}
        {error && !items.length ? (
          <ErrorMessage message={t('loadFailed')} />
        ) : isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {isClaim ? <TableHead>{t('columns.recipient')}</TableHead> : null}
                  <TableHead>{t('columns.email')}</TableHead>
                  <TableHead>{t('columns.status')}</TableHead>
                  <TableHead>{t('columns.expires')}</TableHead>
                  <TableHead>{t('columns.lastAccess')}</TableHead>
                  {isClaim ? <TableHead className="text-right">{t('columns.documents')}</TableHead> : null}
                  {canEdit ? <TableHead className="w-0" /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item._id} data-testid="portal-access-row">
                    {isClaim ? <TableCell>{item.recipient ? t(`recipients.${item.recipient}`) : '—'}</TableCell> : null}
                    <TableCell className="max-w-[14rem] truncate">{item.email ?? '—'}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[item.status]}>{t(`status.${item.status}`)}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{dateFormat.format(new Date(item.expiresAt))}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      {item.lastAccessAt ? `${dateFormat.format(new Date(item.lastAccessAt))} · ${t('visits', { count: item.accessCount })}` : t('never')}
                    </TableCell>
                    {isClaim ? <TableCell className="text-right tabular-nums">{item.documentCount}</TableCell> : null}
                    {canEdit ? (
                      <TableCell>
                        {item.status === 'active' ? (
                          <Button size="sm" variant="ghost" onClick={() => setRevoking(item)}>
                            {t('revoke')}
                          </Button>
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      {open ? (
        <PortalCreateDialog
          target={target}
          claim={claim}
          onClose={() => setOpen(false)}
          onCreated={async (url, sent) => {
            setOpen(false);
            setCreatedUrl(url);
            toast.success(t(sent ? 'createdSent' : 'created'));
            await mutate();
          }}
        />
      ) : null}

      <AlertDialog open={revoking !== null} onOpenChange={(value) => !value && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('revoke')}</AlertDialogTitle>
            <AlertDialogDescription>{t('revokeConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void revoke()}>{t('revoke')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function PortalCreateDialog({ target, claim, onClose, onCreated }: { target: PortalTarget; claim?: PortalClaimContext; onClose: () => void; onCreated: (url: string, sent: boolean) => void | Promise<void> }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.portal.${key}`, vars);
  const isClaim = target.kind === 'claim';
  const initialRecipient: Recipient = claim?.hasInsurer ? 'insurer' : claim?.hasExpert ? 'expert' : 'other';
  const [recipient, setRecipient] = useState<Recipient>(initialRecipient);
  const [email, setEmail] = useState('');
  const [days, setDays] = useState(String(isClaim ? PORTAL_CLAIM_DEFAULT_DAYS : PORTAL_CUSTOMER_DEFAULT_DAYS));
  const [send, setSend] = useState(true);
  const [message, setMessage] = useState('');
  const [documentIds, setDocumentIds] = useState<string[]>(() => claim?.documents.map((document) => document._id) ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const contactEmail = recipient === 'insurer' ? claim?.insurerEmail : recipient === 'expert' ? claim?.expertEmail : null;

  const submit = async () => {
    setSaving(true);
    setErrors({});
    const result = await createPortalAccess(target, {
      email: email.trim() || null,
      expiresInDays: Number(days),
      send,
      message: message.trim() || null,
      locale: locale === 'en' ? 'en' : 'fr',
      ...(isClaim ? { recipient, documentIds } : {}),
    });
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      if (!result.errors?.length) toast.error(apiMessageText(locale, result.message));
      return;
    }
    await onCreated(result.data.url, send);
  };

  return (
    <Dialog open onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="portal-create-dialog">
        <DialogHeader>
          <DialogTitle>{t(isClaim ? 'claimCreateTitle' : 'createTitle')}</DialogTitle>
          <DialogDescription>{t(isClaim ? 'claimIntro' : 'intro')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {isClaim ? (
            <div className="space-y-1.5">
              <Label htmlFor="portal-recipient">{t('recipient')}</Label>
              <Select value={recipient} onValueChange={(value) => setRecipient(value as Recipient)}>
                <SelectTrigger id="portal-recipient">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {claim?.hasInsurer ? <SelectItem value="insurer">{t('recipients.insurer')}</SelectItem> : null}
                  {claim?.hasExpert ? <SelectItem value="expert">{t('recipients.expert')}</SelectItem> : null}
                  <SelectItem value="other">{t('recipients.other')}</SelectItem>
                </SelectContent>
              </Select>
              {errors.recipient ? <p className="text-sm text-destructive">{errors.recipient}</p> : null}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="portal-email">{t('emailLabel')}</Label>
            <Input id="portal-email" type="email" value={email} placeholder={contactEmail ?? ''} onChange={(event) => setEmail(event.target.value)} aria-invalid={Boolean(errors.email)} />
            {errors.email ? <p className="text-sm text-destructive">{errors.email}</p> : <p className="text-xs text-muted-foreground">{t('emailHint')}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="portal-days">{t('expiresInDays')}</Label>
            <Input id="portal-days" type="number" min={1} max={180} value={days} onChange={(event) => setDays(event.target.value)} className="w-32" aria-invalid={Boolean(errors.expiresInDays)} />
            {errors.expiresInDays ? <p className="text-sm text-destructive">{errors.expiresInDays}</p> : null}
          </div>
          {isClaim ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('documents')}</legend>
              {claim?.documents.length ? (
                <>
                  <p className="text-xs text-muted-foreground">{t('documentsHint')}</p>
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border p-2">
                    {claim.documents.map((document) => (
                      <li key={document._id}>
                        <label className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={documentIds.includes(document._id)}
                            onCheckedChange={(value) => setDocumentIds((current) => (value === true ? [...current, document._id] : current.filter((id) => id !== document._id)))}
                          />
                          <span className="truncate">{document.name}</span>
                          {document.kind ? <span className="ml-auto shrink-0 text-xs text-muted-foreground">{translate(locale, `garage.claims.documents.kinds.${document.kind}`)}</span> : null}
                        </label>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{t('noDocuments')}</p>
              )}
              {errors.documentIds ? <p className="text-sm text-destructive">{errors.documentIds}</p> : null}
            </fieldset>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={send} onCheckedChange={(value) => setSend(value === true)} />
            {t('send')}
          </label>
          {send ? (
            <div className="space-y-1.5">
              <Label htmlFor="portal-message">{t('message')}</Label>
              <Textarea id="portal-message" rows={3} value={message} onChange={(event) => setMessage(event.target.value)} />
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={saving} data-testid="portal-create-submit">
            {t('submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
