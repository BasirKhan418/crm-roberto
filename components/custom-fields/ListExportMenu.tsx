'use client';

import { useState } from 'react';

import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';

function fileNameFrom(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain ? plain[1] : fallback;
}

/**
 * M02/F3: "Export" dropdown (CSV / Excel) for a list. Calls the B3 export endpoint (`path`) with the list's
 * current filters (`params`, built when clicked) and downloads the file. Render only with the export permission.
 */
export function ListExportMenu({ path, buildParams, fileBase }: { path: string; buildParams: () => URLSearchParams; fileBase: string }) {
  const { locale } = useLocale();
  const [busy, setBusy] = useState(false);

  async function run(format: 'csv' | 'xlsx') {
    setBusy(true);
    try {
      const params = buildParams();
      params.delete('page');
      params.delete('limit');
      params.set('format', format);
      params.set('locale', locale);
      const response = await fetch(`${path}?${params.toString()}`, { cache: 'no-store' });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(resolveTranslatedText(locale, payload.message, translate(locale, 'customFields.list.exportFailed')));
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileNameFrom(response.headers.get('content-disposition'), `${fileBase}.${format}`);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(translate(locale, 'customFields.list.exportDone'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate(locale, 'customFields.list.exportFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-10" disabled={busy} data-testid="list-export">
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
          {busy ? translate(locale, 'customFields.list.exporting') : translate(locale, 'customFields.list.export')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void run('csv')} data-testid="list-export-csv">
          {translate(locale, 'customFields.list.exportCsv')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run('xlsx')} data-testid="list-export-xlsx">
          {translate(locale, 'customFields.list.exportXlsx')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
