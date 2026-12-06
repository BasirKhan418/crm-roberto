'use client';

import { useRef, useState } from 'react';

import { CheckIcon, CircleAlertIcon, EyeIcon, MinusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import type { Locale } from '@/components/providers/locale-provider';
import { apiMessageText } from '@/hooks/business-query';
import { broadcastAuthRefresh } from '@/lib/auth-refresh';
import { applyCompanyTemplate, previewCompanyTemplate, useCompanyTemplates, type TemplatePreviewItem } from '@/hooks/useCompanyTemplates';
import { formatLicenceDate } from '@/lib/modules/modules-page';
import { canApplyPreview, previewGroups, type PreviewLine } from '@/lib/templates/template-editor';
import { cn } from '@/lib/utils';

import { templateText } from './modules-text';

const PLAN_CHANGED = 'templates.errors.planChanged';

function lineText(line: PreviewLine, locale: Locale, t: ReturnType<typeof templateText>): { title: string; detail: string | null } {
  const label = line.label ? line.label[locale] || line.label.en : null;
  const kind = t(`kinds.${line.kind}`);
  const title = label ? `${kind}: ${label}` : `${kind}: ${line.kind === 'default' ? `${line.code} = ${line.value}` : line.code}`;
  const parts = [label && line.kind !== 'widgets' ? line.code : null, line.reason ? t(`reasons.${line.reason}`, { existingType: line.existingType ?? '' }) : null].filter(Boolean);
  return { title, detail: parts.length > 0 ? parts.join(' · ') : null };
}

function PreviewList({ id, title, lines, tone, locale }: { id: string; title: string; lines: PreviewLine[]; tone: 'create' | 'skip' | 'conflict'; locale: Locale }) {
  const t = templateText(locale);
  if (lines.length === 0) return null;
  const Icon = tone === 'create' ? CheckIcon : tone === 'conflict' ? CircleAlertIcon : MinusIcon;
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-2" data-testid={id} data-count={lines.length}>
      <h3 id={`${id}-title`} className="text-sm font-semibold">
        {title}
      </h3>
      <ul className="space-y-1.5">
        {lines.map((line) => {
          const text = lineText(line, locale, t);
          return (
            <li key={line.id} className="flex gap-2 rounded-md border border-border/50 px-3 py-2 text-sm" data-testid={`${id}-${line.id}`}>
              <Icon
                className={cn('mt-0.5 size-4 shrink-0', tone === 'create' ? 'text-emerald-700 dark:text-emerald-300' : tone === 'conflict' ? 'text-red-700 dark:text-red-300' : 'text-muted-foreground')}
                aria-hidden
              />
              <div className="min-w-0">
                <p className="break-words">{text.title}</p>
                {text.detail ? <p className="break-words text-xs text-muted-foreground">{text.detail}</p> : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * M09/F6 company "Industry template" section: current industry, choose a published template, preview what would be
 * added / skipped / conflicting, then apply with the preview's planHash (409 → the preview is refreshed).
 */
export function IndustryTemplateSection({ locale, canApply }: { locale: Locale; canApply: boolean }) {
  const t = templateText(locale);
  const { data, error, isLoading, mutate } = useCompanyTemplates();
  const [selected, setSelected] = useState('');
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<TemplatePreviewItem | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [applying, setApplying] = useState(false);
  const openerRef = useRef<HTMLElement | null>(null);

  const items = data?.items ?? [];
  const current = data?.current ?? null;
  const nameOf = (key: string | null | undefined) => {
    if (!key) return null;
    const item = items.find((template) => template.key === key);
    return item ? item.name[locale] || item.name.en : key;
  };

  async function loadPreview(key: string) {
    setLoadingPreview(true);
    setPreviewError(null);
    const result = await previewCompanyTemplate(key);
    setLoadingPreview(false);
    if (!result.ok) {
      setPreview(null);
      setPreviewError(apiMessageText(locale, result.message, 'templates.company.previewFailed'));
      return;
    }
    setPreview(result.data.item);
  }

  function openPreview(opener: HTMLElement) {
    if (!selected) return;
    openerRef.current = opener;
    setPreview(null);
    setOpen(true);
    void loadPreview(selected);
  }

  async function apply() {
    if (!preview) return;
    setApplying(true);
    const result = await applyCompanyTemplate(preview.template.key, preview.planHash);
    setApplying(false);
    if (!result.ok) {
      if (result.status === 409 && result.message.endsWith(PLAN_CHANGED)) {
        toast.error(t('planChanged'));
        void loadPreview(preview.template.key);
        return;
      }
      toast.error(apiMessageText(locale, result.message, 'templates.company.applyFailed'));
      return;
    }
    const item = result.data.item;
    if (item.applied) toast.success(t('appliedToast', { count: item.summary.create }));
    else toast.info(t('nothingAppliedToast'));
    setOpen(false);
    await mutate();
    // The industry changed: menus, modules, wording and dashboard of every open tab follow it.
    broadcastAuthRefresh();
  }

  const groups = preview ? previewGroups(preview.plan) : null;
  const applicable = preview && groups ? canApplyPreview(preview.plan, groups) : false;
  const previewName = preview ? preview.template.name[locale] || preview.template.name.en : nameOf(selected) ?? '';

  return (
    <Card data-testid="industry-template-section">
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg font-semibold">{t('title')}</h2>
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="space-y-2" role="status" aria-label={t('title')}>
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-11 w-full max-w-md" />
          </div>
        ) : error ? (
          <div className="space-y-2">
            <ErrorMessage message={error.message || t('loadError')} />
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <>
            <dl className="space-y-1">
              <div className="flex flex-wrap gap-2 text-sm">
                <dt className="text-muted-foreground">{t('current')}</dt>
                <dd className="font-medium" data-testid="industry-template-current" data-key={current?.industryKey ?? ''}>
                  {nameOf(current?.industryKey) ?? t('none')}
                </dd>
              </div>
            </dl>
            {current && current.appliedTemplates.length > 0 ? (
              <ul className="space-y-1 text-sm text-muted-foreground" data-testid="industry-template-applied">
                {current.appliedTemplates.map((entry) => (
                  <li key={`${entry.key}:${entry.version}:${entry.appliedAt}`}>
                    {t('applied', { name: nameOf(entry.key) ?? entry.key, version: entry.version, date: formatLicenceDate(entry.appliedAt, locale) ?? '' })}
                  </li>
                ))}
              </ul>
            ) : null}
            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noTemplates')}</p>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="w-full space-y-1.5 sm:max-w-sm">
                  <Label htmlFor="template-select">{t('chooseLabel')}</Label>
                  <Select value={selected} onValueChange={setSelected}>
                    <SelectTrigger id="template-select" data-testid="template-select" className="min-h-11 w-full">
                      <SelectValue placeholder={t('choosePlaceholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      {items.map((item) => (
                        <SelectItem key={item.key} value={item.key} data-testid={`template-option-${item.key}`}>
                          {item.name[locale] || item.name.en}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button type="button" className="min-h-11" data-testid="template-preview" disabled={!selected} onClick={(event) => openPreview(event.currentTarget)}>
                  <EyeIcon className="size-4" aria-hidden />
                  {t('previewButton')}
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={(next) => !next && !applying && setOpen(false)}>
        <DialogContent
          className="sm:max-w-2xl"
          data-testid="template-preview-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            openerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('dialogTitle', { name: previewName })}</DialogTitle>
            <DialogDescription>{t('dialogDescription')}</DialogDescription>
          </DialogHeader>
          {loadingPreview ? (
            <div className="space-y-2" role="status" aria-label={t('previewLoading')}>
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : previewError ? (
            <div className="space-y-2">
              <ErrorMessage message={previewError} />
              <Button type="button" variant="outline" size="sm" onClick={() => void loadPreview(selected)}>
                {t('retry')}
              </Button>
            </div>
          ) : preview && groups ? (
            <div className="space-y-4" data-testid="template-preview-plan" data-plan-hash={preview.planHash}>
              {preview.plan.alreadyApplied ? <p className="text-sm font-medium">{t('alreadyApplied')}</p> : null}
              {groups.create.length === 0 && !preview.plan.alreadyApplied ? <p className="text-sm font-medium">{t('nothingToCreate')}</p> : null}
              <PreviewList id="template-preview-create" title={t('createTitle', { count: groups.create.length })} lines={groups.create} tone="create" locale={locale} />
              <PreviewList id="template-preview-conflict" title={t('conflictTitle', { count: groups.conflict.length })} lines={groups.conflict} tone="conflict" locale={locale} />
              <PreviewList id="template-preview-skip" title={t('skipTitle', { count: groups.skip.length })} lines={groups.skip} tone="skip" locale={locale} />
              {groups.suggestedModules.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-sm font-semibold">{t('suggestedModules')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {groups.suggestedModules.map((key) => (
                      <Badge key={key} variant="outline">
                        {key}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}
              {!canApply ? <p className="text-sm text-muted-foreground">{t('adminOnly')}</p> : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" className="min-h-11" disabled={applying} onClick={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              type="button"
              className="min-h-11"
              data-testid="template-apply"
              disabled={!canApply || !applicable || applying || loadingPreview}
              onClick={() => void apply()}
            >
              {applying ? t('applying') : t('apply')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
