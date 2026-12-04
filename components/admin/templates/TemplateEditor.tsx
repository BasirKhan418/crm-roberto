'use client';

import { useRef, useState } from 'react';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeftIcon, CopyIcon, DownloadIcon, SaveIcon, SendIcon, UndoIcon } from 'lucide-react';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useLocale } from '@/components/providers/locale-provider';
import { apiMessageText } from '@/hooks/business-query';
import { draftFromTemplate, draftToUpdate, fillPlaceholders, suggestDuplicateKey, tabOfIssuePath, type EditorDraft, type EditorTab } from '@/lib/templates/template-editor';
import { updateIndustryTemplateSchema } from '@/lib/templates/validate-template';

import { adminTemplateExportUrl, duplicateAdminTemplate, updateAdminTemplate, useAdminModuleOptions, useAdminPlanOptions, type AdminTemplateRecord } from './template-admin-api';
import { templateAdminMessages } from './template-admin-text';
import { TemplateCustomFieldsTab } from './TemplateCustomFieldsTab';
import { TemplateGeneralTab } from './TemplateGeneralTab';
import { TemplateKeyDialog, type KeyDialogValues } from './TemplateKeyDialog';
import { TemplateModulesTab } from './TemplateModulesTab';
import { TemplateTerminologyTab } from './TemplateTerminologyTab';
import { TemplateUnitsTab } from './TemplateUnitsTab';
import { TemplateWidgetsTab } from './TemplateWidgetsTab';
import { TemplateWorkflowsTab } from './TemplateWorkflowsTab';

/** Tab value → data-testid suffix (template-tab-<name>, M09 §6 F5). */
const TABS: Array<{ value: EditorTab; testId: string }> = [
  { value: 'general', testId: 'general' },
  { value: 'terminology', testId: 'terminology' },
  { value: 'customFields', testId: 'custom-fields' },
  { value: 'workflows', testId: 'workflows' },
  { value: 'units', testId: 'units' },
  { value: 'widgets', testId: 'widgets' },
  { value: 'modules', testId: 'modules' },
];

const ISSUE_PATH = (path: ReadonlyArray<PropertyKey>) => path.map(String).join('.');

/**
 * M09/F5 template editor (the whole template is one draft; "Save changes" PATCHes every content part, validated first
 * with the same updateIndustryTemplateSchema as the API). Publish / unpublish is a separate PATCH {isPublished}.
 * Mounted with a React key of key + version + updatedAt, so a saved template re-initialises the draft.
 */
export function TemplateEditor({ item, onSaved, tab, onTabChange }: { item: AdminTemplateRecord; onSaved: (item: AdminTemplateRecord) => void; tab: EditorTab; onTabChange: (tab: EditorTab) => void }) {
  const { locale } = useLocale();
  const t = templateAdminMessages[locale];
  const router = useRouter();
  const plans = useAdminPlanOptions();
  const modules = useAdminModuleOptions();
  const [baseline] = useState(() => JSON.stringify(draftToUpdate(draftFromTemplate(item))));
  const [draft, setDraft] = useState<EditorDraft>(() => draftFromTemplate(item));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [duplicateNonce, setDuplicateNonce] = useState(0);
  const publishRef = useRef<HTMLButtonElement | null>(null);
  const duplicateRef = useRef<HTMLButtonElement | null>(null);

  const payload = draftToUpdate(draft);
  const dirty = JSON.stringify(payload) !== baseline;
  const name = item.name[locale] || item.name.en;
  const errorTabs = [...new Set(Object.keys(errors).map((path) => tabOfIssuePath(path)))];

  const change = (patch: Partial<EditorDraft>) => setDraft((current) => ({ ...current, ...patch }));

  function showIssues(issues: Array<{ path: string; message: string }>) {
    const next: Record<string, string> = {};
    for (const issue of issues) {
      const path = issue.path || 'general';
      if (!next[path]) next[path] = apiMessageText(locale, issue.message, 'common.genericErrorRefresh');
    }
    setErrors(next);
    const first = issues[0];
    if (first) onTabChange(tabOfIssuePath(first.path));
  }

  async function save() {
    const parsed = updateIndustryTemplateSchema.safeParse(payload);
    if (!parsed.success) {
      showIssues(parsed.error.issues.map((issue) => ({ path: ISSUE_PATH(issue.path), message: issue.message })));
      toast.error(t.editor.fixErrors);
      return;
    }
    setErrors({});
    setSaving(true);
    const result = await updateAdminTemplate(item.key, parsed.data);
    setSaving(false);
    if (!result.ok) {
      if (result.errors?.length) showIssues(result.errors.map((issue) => ({ path: issue.field === 'general' ? '' : issue.field, message: issue.message })));
      toast.error(apiMessageText(locale, result.message, 'templates.errors.invalidTemplate'));
      return;
    }
    toast.success(fillPlaceholders(t.editor.saved, { version: result.data.item.version }));
    onSaved({ ...result.data.item, companiesUsing: item.companiesUsing });
  }

  async function togglePublish() {
    setPublishing(true);
    const result = await updateAdminTemplate(item.key, { isPublished: !item.isPublished });
    setPublishing(false);
    setPublishOpen(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message, 'templates.errors.invalidTemplate'));
      return;
    }
    toast.success(result.data.item.isPublished ? fillPlaceholders(t.editor.publishedToast, { version: result.data.item.version }) : t.editor.unpublishedToast);
    onSaved({ ...result.data.item, companiesUsing: item.companiesUsing });
  }

  async function duplicate(values: KeyDialogValues): Promise<string | null> {
    const result = await duplicateAdminTemplate(item.key, { key: values.key, ...(values.name ? { name: values.name } : {}) });
    if (!result.ok) return result.errors?.[0]?.message ?? result.message;
    toast.success(t.create.duplicated);
    setDuplicateOpen(false);
    router.push(`/admin/templates/${result.data.item.key}`);
    return null;
  }

  return (
    <Card className="min-w-0" data-testid="template-editor" data-key={item.key} data-version={item.version} data-published={item.isPublished ? 'true' : 'false'}>
      <CardHeader className="space-y-3">
        <Link href="/admin/templates" className="inline-flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeftIcon className="size-4" aria-hidden />
          {t.editor.back}
        </Link>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold">{name}</h1>
              <Badge variant={item.isPublished ? 'default' : 'outline'} data-testid="template-status">
                {item.isPublished ? t.editor.published : t.editor.draft}
              </Badge>
              {dirty ? (
                <Badge variant="secondary" data-testid="template-dirty">
                  {t.editor.unsaved}
                </Badge>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{item.key}</span> · <span data-testid="template-version">{fillPlaceholders(t.editor.version, { version: item.version })}</span> ·{' '}
              {fillPlaceholders(t.editor.companiesUsing, { count: item.companiesUsing })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="min-h-11">
              <a href={adminTemplateExportUrl(item.key)} download={`industry-template-${item.key}.json`} data-testid="template-export">
                <DownloadIcon className="size-4" aria-hidden />
                {t.editor.export}
              </a>
            </Button>
            <Button
              ref={duplicateRef}
              type="button"
              variant="outline"
              className="min-h-11"
              data-testid="template-duplicate"
              onClick={() => {
                setDuplicateNonce((value) => value + 1);
                setDuplicateOpen(true);
              }}
            >
              <CopyIcon className="size-4" aria-hidden />
              {t.editor.duplicate}
            </Button>
            <Button
              ref={publishRef}
              type="button"
              variant={item.isPublished ? 'outline' : 'secondary'}
              className="min-h-11"
              data-testid="template-publish"
              data-state={item.isPublished ? 'published' : 'draft'}
              onClick={() => {
                if (dirty) {
                  toast.error(t.editor.unsavedBeforePublish);
                  return;
                }
                setPublishOpen(true);
              }}
            >
              {item.isPublished ? <UndoIcon className="size-4" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
              {item.isPublished ? t.editor.unpublish : t.editor.publish}
            </Button>
            <Button type="button" className="min-h-11" data-testid="template-save" disabled={!dirty || saving} onClick={() => void save()}>
              <SaveIcon className="size-4" aria-hidden />
              {saving ? t.editor.saving : t.editor.save}
            </Button>
          </div>
        </div>
        {errorTabs.length > 0 ? (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-red-700 dark:text-red-300" data-testid="template-errors">
            {fillPlaceholders(t.editor.errorsIn, { tabs: errorTabs.map((value) => t.tabs[value]).join(', ') })}
          </p>
        ) : null}
      </CardHeader>
      <CardContent>
        <Tabs value={tab} onValueChange={(value) => onTabChange(value as EditorTab)} className="gap-4">
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
            <TabsList className="w-max">
              {TABS.map((entry) => (
                <TabsTrigger key={entry.value} value={entry.value} data-testid={`template-tab-${entry.testId}`} className="min-h-11">
                  {t.tabs[entry.value]}
                  {errorTabs.includes(entry.value) ? <span className="ml-1 text-red-700 dark:text-red-300">•</span> : null}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="general">
            <TemplateGeneralTab draft={draft} locale={locale} plans={plans} errors={errors} onChange={change} />
          </TabsContent>
          <TabsContent value="terminology">
            <TemplateTerminologyTab rows={draft.terms} locale={locale} errors={errors} onChange={(terms) => change({ terms })} />
          </TabsContent>
          <TabsContent value="customFields">
            <TemplateCustomFieldsTab fields={draft.customFields} locale={locale} errors={errors} onChange={(customFields) => change({ customFields })} />
          </TabsContent>
          <TabsContent value="workflows">
            <TemplateWorkflowsTab workflows={draft.workflows} locale={locale} errors={errors} onChange={(workflows) => change({ workflows })} />
          </TabsContent>
          <TabsContent value="units">
            <TemplateUnitsTab rows={draft.units} locale={locale} errors={errors} onChange={(units) => change({ units })} />
          </TabsContent>
          <TabsContent value="widgets">
            <TemplateWidgetsTab rows={draft.widgets} locale={locale} errors={errors} onChange={(widgets) => change({ widgets })} />
          </TabsContent>
          <TabsContent value="modules">
            <TemplateModulesTab
              moduleKeys={draft.moduleKeys}
              modules={modules.items}
              isLoading={modules.isLoading}
              loadFailed={Boolean(modules.error)}
              locale={locale}
              errors={errors}
              onChange={(moduleKeys) => change({ moduleKeys })}
            />
          </TabsContent>
        </Tabs>
      </CardContent>

      <AlertDialog open={publishOpen} onOpenChange={(next) => !next && !publishing && setPublishOpen(false)}>
        <AlertDialogContent
          data-testid="template-publish-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            publishRef.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{item.isPublished ? t.editor.unpublishTitle : t.editor.publishTitle}</AlertDialogTitle>
            <AlertDialogDescription>{item.isPublished ? t.editor.unpublishDescription : fillPlaceholders(t.editor.publishDescription, { version: item.version })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={publishing}>{t.editor.cancel}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="template-publish-confirm"
              disabled={publishing}
              onClick={(event) => {
                event.preventDefault();
                void togglePublish();
              }}
            >
              {t.editor.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <TemplateKeyDialog
        key={duplicateNonce}
        open={duplicateOpen}
        mode="duplicate"
        title={fillPlaceholders(t.create.duplicateTitle, { name })}
        description={t.create.duplicateDescription}
        initialKey={suggestDuplicateKey(item.key, [])}
        initialName={{ en: `${item.name.en} (copy)`, fr: `${item.name.fr} (copie)` }}
        testId="template-duplicate-dialog"
        onCancel={() => setDuplicateOpen(false)}
        onSubmit={duplicate}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          duplicateRef.current?.focus();
        }}
      />
    </Card>
  );
}
