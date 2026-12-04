'use client';

/**
 * M10/F1: "Export company data" button + dialog (include-files switch, personal-data warning) →
 * POST /api/admin/companies/[id]/exports { includeFiles }. The trigger gets the focus back on close (Radix).
 */
import { useState } from 'react';
import { Download, Loader2, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { sendAdminJson } from '@/hooks/useAdminCommercial';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';

export function RequestExportDialog({ companyId, locale, onRequested }: { companyId: string; locale: 'en' | 'fr'; onRequested: () => void }) {
  const [open, setOpen] = useState(false);
  const [includeFiles, setIncludeFiles] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const t = (key: string) => translate(locale, `adminCompanyExport.${key}`);

  async function submit() {
    setSubmitting(true);
    try {
      await sendAdminJson(`/api/admin/companies/${companyId}/exports`, 'POST', { includeFiles });
      toast.success(t('requested'));
      setOpen(false);
      setIncludeFiles(false);
      onRequested();
    } catch (error) {
      toast.error(resolveTranslatedText(locale, error instanceof Error ? error.message : null, t('requestError')));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (submitting ? undefined : setOpen(next))}>
      <DialogTrigger asChild>
        <Button className="min-h-11 w-full rounded-xl sm:w-auto" data-testid="admin-company-export-request">
          <Download className="size-4" aria-hidden="true" />
          {t('request')}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" data-testid="admin-company-export-dialog">
        <DialogHeader>
          <DialogTitle>{t('dialogTitle')}</DialogTitle>
          <DialogDescription>{t('dialogDescription')}</DialogDescription>
        </DialogHeader>

        <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="space-y-1">
            <Label htmlFor="admin-company-export-include-files" className="text-sm font-medium">
              {t('includeFiles')}
            </Label>
            <p id="admin-company-export-include-files-hint" className="text-xs text-slate-600 dark:text-slate-300">
              {t('includeFilesHint')}
            </p>
          </div>
          <Switch
            id="admin-company-export-include-files"
            data-testid="admin-company-export-include-files"
            aria-describedby="admin-company-export-include-files-hint"
            checked={includeFiles}
            onCheckedChange={setIncludeFiles}
            disabled={submitting}
          />
        </div>

        <div
          role="note"
          className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100"
          data-testid="admin-company-export-warning"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{t('personalDataWarning')}</span>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={submitting}>
            {t('cancel')}
          </Button>
          <Button type="button" className="min-h-11" onClick={() => void submit()} disabled={submitting} data-testid="admin-company-export-confirm">
            {submitting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            {t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
