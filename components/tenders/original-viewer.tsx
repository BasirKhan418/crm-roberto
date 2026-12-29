'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';

import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, Loader2Icon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { MissingFileNotice } from '@/components/ui/missing-file-notice';
import type { TenderSourceType } from '@/lib/tenders/constants';
import { drawPdfPage } from '@/lib/tenders/pdf-canvas';
import type { EditorRow } from '@/lib/tenders/review-editor';
import { parseCsvRecords, sanitizeOriginalHtml, sheetColumnName } from '@/lib/tenders/original-preview';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
type Located = Pick<EditorRow, 'rowId' | 'sourceRef'> | null;

/** pdf.js worker, vendored next to the app (M04-D31; kept identical to node_modules by a unit test). */
const PDF_WORKER_SRC = '/vendor/pdf.worker.min.mjs';
/** OCR bboxes are pixels of the page rendered at 200 DPI (lib/tenders/extract/ocr.ts). */
const OCR_DPI = 200;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const SHEET_ROW_HEIGHT = 28;

async function fetchOriginal(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { code?: string } | null;
    throw new Error(body?.code === 'file_missing' ? 'file_missing' : `HTTP ${response.status}`);
  }
  return response.arrayBuffer();
}

function Toolbar({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1 border-b bg-muted/40 px-2 py-1.5">{children}</div>;
}

function ZoomButtons({ zoom, onZoom, t }: { zoom: number; onZoom: (zoom: number) => void; t: (key: string) => string }) {
  const index = ZOOMS.indexOf(zoom);
  return (
    <>
      <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('viewerZoomOut')} disabled={index <= 0} onClick={() => onZoom(ZOOMS[Math.max(0, index - 1)])}>
        <ZoomOutIcon className="size-4" aria-hidden />
      </Button>
      <span className="w-12 text-center text-xs tabular-nums" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('viewerZoomIn')} disabled={index >= ZOOMS.length - 1} onClick={() => onZoom(ZOOMS[Math.min(ZOOMS.length - 1, index + 1)])}>
        <ZoomInIcon className="size-4" aria-hidden />
      </Button>
    </>
  );
}

// ── PDF (text layer or scan) ─────────────────────────────────────────────────

type PdfDocument = Awaited<ReturnType<(typeof import('pdfjs-dist'))['getDocument']>['promise']>;

async function loadPdf(url: string): Promise<PdfDocument> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
  const data = new Uint8Array(await fetchOriginal(url));
  return pdfjs.getDocument({ data, isEvalSupported: false }).promise;
}

function PdfThumb({ pdf, page, active, label, onClick }: { pdf: PdfDocument; page: number; active: boolean; label: string; onClick: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    void pdf.getPage(page).then((proxy) => {
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const viewport = proxy.getViewport({ scale: 0.15 });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      void proxy.render({ canvas, viewport }).promise.catch(() => undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [pdf, page]);
  return (
    <button type="button" onClick={onClick} aria-label={label} aria-current={active ? 'page' : undefined} className={cn('shrink-0 rounded border p-0.5', active ? 'border-primary ring-2 ring-primary/40' : 'border-border')}>
      <canvas ref={canvasRef} className="block bg-white" aria-hidden />
      <span className="block text-center text-xs tabular-nums">{page}</span>
    </button>
  );
}

function PdfViewer({ url, scan, located, t }: { url: string; scan: boolean; located: Located; t: (key: string, vars?: Record<string, string | number>) => string }) {
  const { data: pdf, error } = useSWR(['tender-original-pdf', url], ([, key]) => loadPdf(key), { revalidateOnFocus: false, revalidateIfStale: false });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [choice, setChoice] = useState<{ page: number; rowId: string | null }>({ page: 1, rowId: null });
  const [size, setSize] = useState<{ width: number; height: number; page: number } | null>(null);
  const rowPage = located?.sourceRef.page ?? null;
  // The page of the selected line wins until the user picks another page for it.
  const page = rowPage && choice.rowId !== located?.rowId ? rowPage : choice.page;
  const pageCount = pdf?.numPages ?? 0;
  const scale = zoom * 1.25;

  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    void pdf.getPage(Math.min(Math.max(page, 1), pdf.numPages)).then((proxy) => {
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const drawn = drawPdfPage(proxy, canvas, scale);
      const viewport = drawn.shown;
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      task = drawn.task;
      void task.promise.then(
        () => {
          if (!cancelled) setSize({ width: viewport.width, height: viewport.height, page });
        },
        () => undefined
      );
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [page, pdf, scale]);

  const bbox = located?.sourceRef.bbox && rowPage === page && size?.page === page ? located.sourceRef.bbox : null;
  const factor = scale * (scan ? 72 / OCR_DPI : 1);
  const highlight = bbox ? { left: bbox[0] * factor - 4, top: bbox[1] * factor - 3, width: bbox[2] * factor + 8, height: bbox[3] * factor + 6 } : null;

  useEffect(() => {
    if (!highlight || !scrollRef.current) return;
    const element = scrollRef.current;
    element.scrollTo({ top: Math.max(0, highlight.top - element.clientHeight / 3), left: Math.max(0, highlight.left - 24), behavior: 'smooth' });
  }, [highlight?.top, highlight?.left]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ViewerFailed t={t} missing={(error as Error).message === 'file_missing'} />;
  if (!pdf) return <ViewerLoading t={t} />;
  const go = (next: number) => setChoice({ page: Math.min(Math.max(next, 1), pageCount), rowId: located?.rowId ?? null });
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('viewerPrevPage')} disabled={page <= 1} onClick={() => go(page - 1)}>
          <ChevronLeftIcon className="size-4" aria-hidden />
        </Button>
        <span className="text-xs tabular-nums" data-testid="original-page">
          {t('viewerPage', { page, pages: pageCount })}
        </span>
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('viewerNextPage')} disabled={page >= pageCount} onClick={() => go(page + 1)}>
          <ChevronRightIcon className="size-4" aria-hidden />
        </Button>
        <span className="flex-1" />
        <ZoomButtons zoom={zoom} onZoom={setZoom} t={t} />
      </Toolbar>
      {pageCount > 1 ? (
        <nav aria-label={t('viewerPages')} className="flex gap-1.5 overflow-x-auto border-b px-2 py-1.5">
          {Array.from({ length: Math.min(pageCount, 50) }, (_, index) => index + 1).map((value) => (
            <PdfThumb key={value} pdf={pdf} page={value} active={value === page} label={t('viewerGoToPage', { page: value })} onClick={() => go(value)} />
          ))}
        </nav>
      ) : null}
      <div tabIndex={0} role="region" aria-label={t('viewerScroll')} ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto bg-muted/30 p-3">
        <div className="relative mx-auto w-fit shadow">
          <canvas ref={canvasRef} className="block bg-white" aria-label={t('viewerPage', { page, pages: pageCount })} role="img" />
          {highlight ? <div className="pointer-events-none absolute rounded-sm border-2 border-amber-500 bg-amber-300/25" style={highlight} data-testid="original-highlight" /> : null}
        </div>
      </div>
    </div>
  );
}

// ── image (photo of a printed BOQ) ───────────────────────────────────────────

function ImageViewer({ url, fileName, located, t }: { url: string; fileName: string; located: Located; t: (key: string, vars?: Record<string, string | number>) => string }) {
  const [zoom, setZoom] = useState(1);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState(600);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setFrame(Math.max(200, element.clientWidth - 24)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const width = natural ? Math.min(natural.width, frame) * zoom : undefined;
  const factor = natural && width ? width / natural.width : 1;
  const bbox = located?.sourceRef.bbox ?? null;
  const highlight = bbox && natural ? { left: bbox[0] * factor - 4, top: bbox[1] * factor - 3, width: bbox[2] * factor + 8, height: bbox[3] * factor + 6 } : null;
  useEffect(() => {
    if (!highlight || !scrollRef.current) return;
    scrollRef.current.scrollTo({ top: Math.max(0, highlight.top - scrollRef.current.clientHeight / 3), behavior: 'smooth' });
  }, [highlight?.top]); // eslint-disable-line react-hooks/exhaustive-deps
  if (failed) return <ViewerFailed t={t} />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <span className="flex-1 truncate text-xs">{fileName}</span>
        <ZoomButtons zoom={zoom} onZoom={setZoom} t={t} />
      </Toolbar>
      <div tabIndex={0} role="region" aria-label={t('viewerScroll')} ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto bg-muted/30 p-3">
        <div className="relative mx-auto w-fit">
          {/* eslint-disable-next-line @next/next/no-img-element -- private file behind an authorized redirect, not optimizable */}
          <img
            src={url}
            alt={fileName}
            style={width ? { width } : undefined}
            className="block max-w-none bg-white"
            onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            onError={() => setFailed(true)}
          />
          {highlight ? <div className="pointer-events-none absolute rounded-sm border-2 border-amber-500 bg-amber-300/25" style={highlight} data-testid="original-highlight" /> : null}
        </div>
      </div>
    </div>
  );
}

// ── spreadsheet (XLSX) and CSV: read-only grid of the original ───────────────

type Sheet = { name: string; firstRow: number; firstCol: number; rows: string[][]; lineOfRow?: number[] };

async function loadSheets(url: string, csv: boolean): Promise<Sheet[]> {
  const bytes = await fetchOriginal(url);
  if (csv) {
    const records = parseCsvRecords(bytes);
    return [{ name: 'CSV', firstRow: 0, firstCol: 0, rows: records.map((record) => record.cells), lineOfRow: records.map((record) => record.line) }];
  }
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(new Uint8Array(bytes), { type: 'array', cellDates: false });
  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    const range = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : { s: { r: 0, c: 0 }, e: { r: -1, c: -1 } };
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '', blankrows: true });
    return { name, firstRow: range.s.r, firstCol: range.s.c, rows: rows.map((cells) => cells.map((cell) => String(cell ?? ''))) };
  });
}

function decodeCell(ref: string | null | undefined): { r: number; c: number } | null {
  const match = ref ? /^([A-Z]+)(\d+)$/.exec(ref.toUpperCase()) : null;
  if (!match) return null;
  let c = 0;
  for (const letter of match[1]) c = c * 26 + (letter.charCodeAt(0) - 64);
  return { r: Number(match[2]) - 1, c: c - 1 };
}

function SheetViewer({ url, csv, located, t }: { url: string; csv: boolean; located: Located; t: (key: string, vars?: Record<string, string | number>) => string }) {
  const { data: sheets, error } = useSWR(['tender-original-sheet', url, csv], ([, key, isCsv]) => loadSheets(key, isCsv), { revalidateOnFocus: false, revalidateIfStale: false });
  const [choice, setChoice] = useState<{ sheet: string; rowId: string | null } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(500);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setViewport(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [sheets]);

  const rowSheet = located?.sourceRef.sheet ?? null;
  const activeName = rowSheet && choice?.rowId !== located?.rowId ? rowSheet : (choice?.sheet ?? sheets?.[0]?.name ?? null);
  const sheet = sheets?.find((value) => value.name === activeName) ?? sheets?.[0] ?? null;

  const target = useMemo(() => {
    if (!sheet || !located) return null;
    if (sheet.lineOfRow) {
      const index = located.sourceRef.line ? sheet.lineOfRow.indexOf(located.sourceRef.line) : -1;
      return index >= 0 ? { row: index, col: null as number | null } : null;
    }
    if (located.sourceRef.sheet && located.sourceRef.sheet !== sheet.name) return null;
    const cell = decodeCell(located.sourceRef.cell);
    return cell ? { row: cell.r - sheet.firstRow, col: cell.c - sheet.firstCol } : null;
  }, [located, sheet]);

  useEffect(() => {
    if (!target || !scrollRef.current) return;
    const element = scrollRef.current;
    element.scrollTop = Math.max(0, target.row * SHEET_ROW_HEIGHT - element.clientHeight / 3);
  }, [target]);

  if (error) return <ViewerFailed t={t} missing={(error as Error).message === 'file_missing'} />;
  if (!sheets || !sheet) return <ViewerLoading t={t} />;
  const columns = Math.max(1, ...sheet.rows.map((cells) => cells.length));
  const start = Math.max(0, Math.floor(scrollTop / SHEET_ROW_HEIGHT) - 10);
  const end = Math.min(sheet.rows.length, Math.ceil((scrollTop + viewport) / SHEET_ROW_HEIGHT) + 10);
  return (
    <div className="flex h-full min-h-0 flex-col">
      {sheets.length > 1 ? (
        <Toolbar>
          <span className="text-xs text-muted-foreground">{t('viewerSheet')}</span>
          {sheets.map((value) => (
            <Button
              key={value.name}
              type="button"
              size="sm"
              variant={value.name === sheet.name ? 'default' : 'ghost'}
              aria-pressed={value.name === sheet.name}
              onClick={() => setChoice({ sheet: value.name, rowId: located?.rowId ?? null })}
            >
              {value.name}
            </Button>
          ))}
        </Toolbar>
      ) : null}
      <div tabIndex={0} role="region" aria-label={t('viewerScroll')} ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto" onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
        <table className="w-max min-w-full border-separate border-spacing-0 text-xs" aria-label={sheet.name}>
          <thead className="sticky top-0 z-10 bg-muted">
            <tr style={{ height: SHEET_ROW_HEIGHT }}>
              <th scope="col" className="w-12 border-r border-b px-1 text-muted-foreground">
                #
              </th>
              {Array.from({ length: columns }, (_, col) => (
                <th key={col} scope="col" className="min-w-24 border-r border-b px-2 text-left font-medium text-muted-foreground">
                  {sheet.lineOfRow ? col + 1 : sheetColumnName(sheet.firstCol + col)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {start > 0 ? <tr style={{ height: start * SHEET_ROW_HEIGHT }} aria-hidden /> : null}
            {sheet.rows.slice(start, end).map((cells, offset) => {
              const index = start + offset;
              const isTarget = target?.row === index;
              return (
                <tr key={index} style={{ height: SHEET_ROW_HEIGHT }} className={cn(isTarget && 'bg-amber-100 dark:bg-amber-900/40')} data-testid={isTarget ? 'original-highlight' : undefined}>
                  <th scope="row" className="border-r border-b px-1 text-right font-normal text-muted-foreground tabular-nums">
                    {sheet.lineOfRow ? sheet.lineOfRow[index] : sheet.firstRow + index + 1}
                  </th>
                  {Array.from({ length: columns }, (_, col) => (
                    <td key={col} className={cn('max-w-96 truncate border-r border-b px-2 whitespace-nowrap', isTarget && target?.col === col && 'outline-2 -outline-offset-2 outline-amber-500')} title={cells[col] || undefined}>
                      {cells[col] ?? ''}
                    </td>
                  ))}
                </tr>
              );
            })}
            {end < sheet.rows.length ? <tr style={{ height: (sheet.rows.length - end) * SHEET_ROW_HEIGHT }} aria-hidden /> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Word (DOCX): sanitized HTML ──────────────────────────────────────────────

async function loadDocx(url: string): Promise<string> {
  const bytes = await fetchOriginal(url);
  const mammoth = await import('mammoth');
  const { value } = await mammoth.convertToHtml({ arrayBuffer: bytes });
  return sanitizeOriginalHtml(value);
}

function DocxViewer({ url, located, t }: { url: string; located: Located; t: (key: string, vars?: Record<string, string | number>) => string }) {
  const { data: html, error } = useSWR(['tender-original-docx', url], ([, key]) => loadDocx(key), { revalidateOnFocus: false, revalidateIfStale: false });
  const containerRef = useRef<HTMLDivElement>(null);
  const line = located?.sourceRef.line ?? null;
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !html) return;
    container.querySelectorAll('[data-highlight]').forEach((element) => element.removeAttribute('data-highlight'));
    if (!line) return;
    const element = container.querySelector(`[data-line="${line}"]`);
    if (element) {
      element.setAttribute('data-highlight', 'true');
      // v3 I15: only the document panel scrolls to the selected line (never the whole page).
      const region = container.parentElement;
      if (region) {
        const top = element.getBoundingClientRect().top - region.getBoundingClientRect().top + region.scrollTop;
        region.scrollTo({ top: Math.max(0, top - region.clientHeight / 3), behavior: 'smooth' });
      }
    }
  }, [html, line]);
  if (error) return <ViewerFailed t={t} missing={(error as Error).message === 'file_missing'} />;
  if (html === undefined) return <ViewerLoading t={t} />;
  return (
    <div tabIndex={0} role="region" aria-label={t('viewerScroll')} className="min-h-0 flex-1 overflow-auto p-4">
      <div
        ref={containerRef}
        className="prose prose-sm max-w-none text-sm [&_[data-highlight]]:bg-amber-100 [&_[data-highlight]]:outline-2 [&_[data-highlight]]:outline-amber-500 dark:[&_[data-highlight]]:bg-amber-900/40 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}

function ViewerLoading({ t }: { t: (key: string) => string }) {
  return (
    <div className="flex h-full items-center justify-center gap-2 p-6 text-sm text-muted-foreground" aria-busy="true">
      <Loader2Icon className="size-4 animate-spin" aria-hidden />
      {t('viewerLoading')}
    </div>
  );
}

/** `missing`: the storage does not have the original; the extracted lines are not touched. */
function ViewerFailed({ t, missing = false }: { t: (key: string) => string; missing?: boolean }) {
  const { locale } = useLocale();
  if (!missing) return <p className="p-6 text-center text-sm text-muted-foreground">{t('viewerFailed')}</p>;
  return <MissingFileNotice locale={locale} />;
}

/**
 * M04/F2: the untouched original, next to the extracted lines. PDF pages are drawn with pdf.js (thumbnails, zoom,
 * the selected line's box highlighted); photos with zoom/scroll; XLSX/CSV as a read-only grid with the source cell
 * highlighted; DOCX as sanitized HTML with the source block highlighted. Bytes come from GET /api/tenders/[id]/original.
 */
export function OriginalViewer({
  tenderId,
  sourceType,
  fileName,
  located,
  locale,
}: {
  tenderId: string;
  sourceType: TenderSourceType;
  fileName: string;
  located: Located;
  locale: Locale;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenders.review.ui.${key}`, vars);
  const url = `/api/tenders/${tenderId}/original`;
  const noPosition = located && !located.sourceRef.page && !located.sourceRef.cell && !located.sourceRef.line;
  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card" aria-label={t('original')} data-testid="original-viewer" data-source-type={sourceType}>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{fileName}</h2>
        <Button asChild variant="ghost" size="sm">
          <a href={`${url}?download=1`} data-testid="original-download">
            <DownloadIcon className="size-4" aria-hidden />
            {t('downloadOriginal')}
          </a>
        </Button>
      </div>
      {noPosition ? <p className="border-b bg-muted/40 px-3 py-1 text-xs text-muted-foreground">{t('notLocated')}</p> : null}
      <div className="flex min-h-0 flex-1 flex-col">
        {sourceType === 'pdf_text' || sourceType === 'pdf_scan' ? (
          <PdfViewer url={url} scan={sourceType === 'pdf_scan'} located={located} t={t} />
        ) : sourceType === 'image' ? (
          <ImageViewer url={url} fileName={fileName} located={located} t={t} />
        ) : sourceType === 'xlsx' || sourceType === 'csv' ? (
          <SheetViewer url={url} csv={sourceType === 'csv'} located={located} t={t} />
        ) : (
          <DocxViewer url={url} located={located} t={t} />
        )}
      </div>
    </section>
  );
}
