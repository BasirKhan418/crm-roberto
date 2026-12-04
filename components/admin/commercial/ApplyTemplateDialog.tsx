'use client';

/**
 * M09/F4: "Apply industry template" on /admin/companies/[id]. Select a template (GET /api/admin/templates, published
 * or not: the Super Admin may apply unpublished ones, M09-D17) → dry run (POST …/apply-template { key, dryRun: true })
 * shows the create / skip / conflict lists → confirm sends { key, dryRun: false, planHash } (409 if the company changed
 * meanwhile). Additions only: nothing existing is modified.
 */
import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import type { CommercialMessages } from '@/components/admin/commercial/messages';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { sendAdminJson, useAdminTemplates } from '@/hooks/useAdminCommercial';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import { templatePlanLists, type TemplatePlanItem, type TemplatePlanLike, type UiLocale } from '@/lib/modules/admin-commercial-ui';

type DryRun = { template: { key: string; version: number }; plan: TemplatePlanLike & { alreadyApplied: boolean }; planHash: string };

export function ApplyTemplateDialog({
  companyId,
  open,
  onOpenChange,
  onApplied,
  locale,
  t,
}: {
  companyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied: () => void;
  locale: UiLocale;
  t: CommercialMessages;
}) {
  // Opened from state (no DialogTrigger): the element focused at opening gets the focus back on close.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-2xl"
        data-testid="apply-template-dialog"
        onOpenAutoFocus={() => {
          returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          returnFocusRef.current = null;
          if (target?.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.template.title}</DialogTitle>
          <DialogDescription>{t.template.description}</DialogDescription>
        </DialogHeader>
        {open ? <ApplyTemplateBody companyId={companyId} onCancel={() => onOpenChange(false)} onApplied={onApplied} locale={locale} t={t} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PlanList({ title, items, testId, t }: { title: string; items: TemplatePlanItem[]; testId: string; t: CommercialMessages }) {
  return (
    <section data-testid={testId} className="space-y-1">
      <h3 className="text-sm font-medium">
        {title} ({items.length})
      </h3>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t.template.nothing}</p>
      ) : (
        <ul className="space-y-0.5 text-xs">
          {items.map((item, index) => (
            <li key={`${item.kind}-${item.label}-${index}`}>
              <span className="font-medium">{t.template.kinds[item.kind]}</span>: <span className="font-mono">{item.label}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ApplyTemplateBody({
  companyId,
  onCancel,
  onApplied,
  locale,
  t,
}: {
  companyId: string;
  onCancel: () => void;
  onApplied: () => void;
  locale: UiLocale;
  t: CommercialMessages;
}) {
  const { templates, isLoading, error } = useAdminTemplates(true);
  const [key, setKey] = useState('');
  const [dryRun, setDryRun] = useState<DryRun | null>(null);
  const [busy, setBusy] = useState(false);
  const lists = dryRun ? templatePlanLists(dryRun.plan, locale) : null;

  async function runDryRun(templateKey: string) {
    setBusy(true);
    setDryRun(null);
    try {
      const response = await sendAdminJson<{ success: true; item: DryRun }>(`/api/admin/companies/${companyId}/apply-template`, 'POST', { key: templateKey, dryRun: true });
      setDryRun(response.item);
    } catch (requestError) {
      toast.error(resolveTranslatedText(locale, requestError instanceof Error ? requestError.message : undefined, t.common.saveError));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!dryRun) return;
    setBusy(true);
    try {
      await sendAdminJson(`/api/admin/companies/${companyId}/apply-template`, 'POST', { key: dryRun.template.key, dryRun: false, planHash: dryRun.planHash });
      toast.success(t.template.applied);
      onApplied();
    } catch (requestError) {
      toast.error(resolveTranslatedText(locale, requestError instanceof Error ? requestError.message : undefined, t.common.saveError));
      void runDryRun(dryRun.template.key);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {isLoading ? (
        <Skeleton className="h-10 rounded-lg" />
      ) : error ? (
        <ErrorMessage message={error.message || t.common.loadError} />
      ) : templates.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.template.noTemplates}</p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1 space-y-1.5">
            <Label htmlFor="apply-template-select">{t.template.template}</Label>
            <Select
              value={key}
              onValueChange={(value) => {
                setKey(value);
                setDryRun(null);
              }}
            >
              <SelectTrigger id="apply-template-select" className="h-10 w-full" data-testid="apply-template-select">
                <SelectValue placeholder={t.template.chooseTemplate} />
              </SelectTrigger>
              <SelectContent>
                {templates.map((template) => (
                  <SelectItem key={template.key} value={template.key}>
                    {template.name[locale] || template.name.en || template.key} · v{template.version}
                    {!template.isPublished ? ` (${t.template.unpublished})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="button" variant="outline" className="h-10" disabled={!key || busy} onClick={() => void runDryRun(key)} data-testid="apply-template-preview">
            {busy && !dryRun ? <Loader2 className="size-4 animate-spin" /> : null}
            {busy && !dryRun ? t.template.previewing : t.template.preview}
          </Button>
        </div>
      )}

      {dryRun && lists ? (
        <div className="max-h-[50vh] space-y-3 overflow-y-auto rounded-xl border border-slate-200 p-3 dark:border-slate-800" data-testid="apply-template-plan" tabIndex={0} role="region" aria-label={t.template.title}>
          {dryRun.plan.alreadyApplied ? <p className="text-sm font-medium text-amber-900 dark:text-amber-200">{t.template.alreadyApplied}</p> : null}
          <PlanList title={t.template.create} items={lists.create} testId="apply-template-create" t={t} />
          <PlanList title={t.template.skip} items={lists.skip} testId="apply-template-skip" t={t} />
          <PlanList title={t.template.conflict} items={lists.conflict} testId="apply-template-conflict" t={t} />
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" className="h-11" onClick={onCancel} disabled={busy}>
          {t.common.cancel}
        </Button>
        <Button type="button" className="h-11" disabled={!dryRun || busy} onClick={() => void apply()} data-testid="apply-template-confirm">
          {busy && dryRun ? <Loader2 className="size-4 animate-spin" /> : null}
          {t.template.apply}
        </Button>
      </DialogFooter>
    </div>
  );
}
