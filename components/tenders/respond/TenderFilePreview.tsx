'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';

import { DownloadIcon, ExternalLinkIcon, Loader2Icon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';

import { PageCanvas } from '@/components/tenders/respond/ZonePages';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { loadPdf } from '@/lib/tenders/pdf-canvas';

type T = (key: string, vars?: Record<string, string | number>) => string;
export type TenderPreview = { title: string; url: string; downloadUrl: string };

const ZOOMS = [1, 1.25, 1.5, 2, 3];

/**
 * The pages, drawn by the app: phones do not show a PDF inside a page (Android shows nothing, iPhone the first page only),
 * and a browser's own PDF frame keeps the keyboard, so Escape no longer closed the window.
 */
function PdfPages({ url, t }: { url: string; t: T }) {
  const { data, error } = useSWR(['tender-preview-pdf', url], ([, key]) => loadPdf(key), { revalidateOnFocus: false, revalidateIfStale: false });
  const [zoom, setZoom] = useState(1);
  const [available, setAvailable] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const widest = data?.sizes.reduce((max, size) => Math.max(max, size.width), 0) ?? 0;
  const scale = (widest > 0 && available > 0 ? Math.min(1.6, available / widest) : 1) * zoom;
  const index = ZOOMS.indexOf(zoom);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border">
      <div className="flex items-center justify-end gap-1 border-b bg-muted/40 px-2 py-1">
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('zoomOut')} disabled={index <= 0} onClick={() => setZoom(ZOOMS[index - 1])}>
          <ZoomOutIcon className="size-4" aria-hidden />
        </Button>
        <span className="w-12 text-center text-sm tabular-nums" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('zoomIn')} disabled={index >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[index + 1])}>
          <ZoomInIcon className="size-4" aria-hidden />
        </Button>
      </div>
      <div ref={scrollRef} tabIndex={0} role="region" aria-label={t('previewPages')} className="min-h-0 flex-1 overflow-auto bg-muted/50 p-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:p-4" data-testid="respond-preview-pages">
        {error ? <p className="p-4 text-sm text-rose-700">{t('loadFailed')}</p> : null}
        {!data && !error ? (
          <div className="flex h-40 items-center justify-center">
            <Loader2Icon className="size-6 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ) : null}
        <div className="mx-auto flex w-fit flex-col gap-4">
          {data?.sizes.map((size, position) => (
            <div key={position} role="img" aria-label={t('page', { page: position + 1 })} className="relative bg-white shadow" style={{ width: size.width * scale, height: size.height * scale }}>
              <PageCanvas pdf={data.pdf} page={position + 1} scale={scale} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Client report 28 Dec 2026: the priced file or the offer letter opens as soon as it is made. */
export function TenderFilePreview({ preview, onClose, t }: { preview: TenderPreview | null; onClose: () => void; t: T }) {
  return (
    <Dialog open={preview !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] flex-col gap-3 p-3 sm:h-[calc(100dvh-3rem)] sm:max-w-5xl sm:p-5" data-testid="respond-preview">
        <DialogHeader className="pr-10">
          <DialogTitle>{preview?.title}</DialogTitle>
          <DialogDescription>{t('previewDescription')}</DialogDescription>
        </DialogHeader>
        {preview ? <PdfPages key={preview.url} url={preview.url} t={t} /> : null}
        {preview ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <Button asChild variant="outline">
              <a href={preview.url} target="_blank" rel="noreferrer noopener">
                <ExternalLinkIcon className="size-4" aria-hidden />
                {t('previewNewTab')}
              </a>
            </Button>
            <Button asChild>
              <a href={preview.downloadUrl} data-testid="respond-preview-download">
                <DownloadIcon className="size-4" aria-hidden />
                {t('previewDownload')}
              </a>
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
