'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import useSWR from 'swr';

import { Loader2Icon, PlusIcon, Trash2Icon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';

import { MoneyInput, TextCommitInput } from '@/components/tenders/respond/fields';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { zoneText, type PricingRow, type TenderPricing } from '@/lib/tenders/pricing';
import { clampZoneBox, ROW_ZONE_KINDS, TENDER_ZONE_KINDS, type TenderZone, type TenderZoneKind } from '@/lib/tenders/zones';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
type T = (key: string, vars?: Record<string, string | number>) => string;
type PageSize = { width: number; height: number };

/** pdf.js worker, vendored next to the app (same file as the review viewer). */
const PDF_WORKER_SRC = '/vendor/pdf.worker.min.mjs';
const ZOOMS = [0.75, 1, 1.25, 1.5, 2];
const NUMERIC_KINDS: ReadonlySet<TenderZoneKind> = new Set(['unit_price', 'line_total', 'carry_forward', 'carried', 'total']);
const DEFAULT_ZONE: Record<TenderZoneKind, [number, number]> = {
  unit_price: [70, 13],
  line_total: [80, 13],
  price_in_words: [260, 13],
  proposed_product: [220, 13],
  carry_forward: [90, 13],
  carried: [90, 13],
  total: [90, 13],
  free_text: [140, 13],
};

type PdfDocument = Awaited<ReturnType<(typeof import('pdfjs-dist'))['getDocument']>['promise']>;

async function loadPdf(url: string): Promise<{ pdf: PdfDocument; sizes: PageSize[] }> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()), isEvalSupported: false }).promise;
  const sizes: PageSize[] = [];
  for (let page = 1; page <= pdf.numPages; page += 1) {
    const viewport = (await pdf.getPage(page)).getViewport({ scale: 1 });
    sizes.push({ width: viewport.width, height: viewport.height });
  }
  return { pdf, sizes };
}

type Drag = { zoneId: string; mode: 'move' | 'resize'; startX: number; startY: number; bbox: [number, number, number, number]; scale: number };

export type ZoneLayerProps = {
  zones: TenderZone[];
  onZonesChange: (zones: TenderZone[]) => void;
  rowsById: ReadonlyMap<string, PricingRow>;
  pricing: TenderPricing;
  itemRows: PricingRow[];
  editable: boolean;
  editZones: boolean;
  selectedRowId: string | null;
  onSelectRow: (rowId: string | null) => void;
  onPrice: (rowId: string, cents: number | null) => void;
  onProduct: (rowId: string, text: string | null) => void;
  locale: Locale;
  t: T;
  /** Kinds offered by « Ajouter une zone » (default: all). The GC statement template (§4.2) only uses free text. */
  zoneKinds?: readonly TenderZoneKind[];
};

function PageCanvas({ pdf, page, scale }: { pdf: PdfDocument; page: number; scale: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = holderRef.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => setVisible(entries.some((entry) => entry.isIntersecting)), { rootMargin: '600px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    void pdf.getPage(page).then((proxy) => {
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const viewport = proxy.getViewport({ scale });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = proxy.render({ canvas, viewport });
      void task.promise.catch(() => undefined);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [page, pdf, scale, visible]);

  return (
    <div ref={holderRef} className="absolute inset-0">
      <canvas ref={canvasRef} className="block size-full bg-white" aria-hidden />
    </div>
  );
}

/**
 * Client spec 21 Dec 2026 §2.4: the original document with its zones. View mode: the unit price and the proposed
 * product are typed in the zones (same values as the table), the other zones show what will be written (total, price
 * in words, carry-overs). « Ajuster les zones » mode: a zone moves by drag, resizes by its corner, a click on the page
 * adds one, Delete removes the selected one (arrows move it by 1 pt) — for scans, photos and crooked pages.
 */
export function ZonePages({ url, kind, ...layer }: ZoneLayerProps & { url: string; kind: 'pdf' | 'image' }) {
  const { t } = layer;
  const [zoom, setZoom] = useState(1);
  const pdf = useSWR(kind === 'pdf' ? ['tender-respond-pdf', url] : null, ([, key]) => loadPdf(key), { revalidateOnFocus: false, revalidateIfStale: false });
  const [image, setImage] = useState<PageSize | null>(null);
  const index = ZOOMS.indexOf(zoom);

  const pages: PageSize[] = kind === 'pdf' ? (pdf.data?.sizes ?? []) : image ? [image] : [];
  // 100 % = the widest page fits the column (laptop screens): the price zones on the right edge stay in view.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const widest = pages.reduce((max, size, pageIndex) => Math.max(max, shownWidth(size, pageIndex + 1, layer.zones)), 0);
  const fallback = kind === 'pdf' ? 1.25 : widest ? Math.min(1, 800 / widest) : 1;
  const baseScale = available > 0 && widest > 0 ? Math.min(kind === 'pdf' ? 1.6 : 1, available / widest) : fallback;
  const scale = baseScale * zoom;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b bg-muted/40 px-2 py-1.5">
        <span className="text-xs font-medium text-muted-foreground">{t('original')}</span>
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('zoomOut')} disabled={index <= 0} onClick={() => setZoom(ZOOMS[Math.max(0, index - 1)])}>
          <ZoomOutIcon className="size-4" aria-hidden />
        </Button>
        <span className="w-12 text-center text-xs tabular-nums" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('zoomIn')} disabled={index >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, index + 1)])}>
          <ZoomInIcon className="size-4" aria-hidden />
        </Button>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto bg-muted/30 p-3" data-testid="respond-pages">
        {kind === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="hidden" onLoad={(event) => setImage({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        ) : null}
        {kind === 'pdf' && pdf.error ? <p className="p-4 text-sm text-rose-700">{t('loadFailed')}</p> : null}
        {pages.length === 0 && !pdf.error ? (
          <div className="flex h-40 items-center justify-center">
            <Loader2Icon className="size-5 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ) : null}
        <div className="mx-auto flex w-fit flex-col gap-4">
          {pages.map((size, pageIndex) => (
            <PageWithZones key={pageIndex} page={pageIndex + 1} size={size} scale={scale} layer={layer}>
              {kind === 'pdf' && pdf.data ? (
                <PageCanvas pdf={pdf.data.pdf} page={pageIndex + 1} scale={scale} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt={t('page', { page: 1 })} className="absolute inset-0 size-full bg-white object-fill" draggable={false} />
              )}
            </PageWithZones>
          ))}
        </div>
      </div>
    </div>
  );
}

const MIN_HIT_PX = 14;
const TYPING_HEIGHT_PX = 26;

/** Width shown for a page: the prices of a bordereau without price columns go on added paper, right of the page. */
function shownWidth(size: PageSize, page: number, zones: readonly TenderZone[]): number {
  const right = zones.reduce((max, zone) => (zone.page === page ? Math.max(max, zone.bbox[0] + zone.bbox[2]) : max), 0);
  return right > size.width ? right + 10 : size.width;
}

/** Box of a zone input: at least MIN_HIT_PX high to be clickable, and a comfortable size while it is being typed in
 * (price zones keep their right edge, text zones their left edge, both stay centred on the dotted line). */
function inputBox(style: { left: number; top: number; width: number; height: number }, fontSize: number, numeric: boolean, typing: boolean): CSSProperties {
  const height = Math.max(style.height, typing ? TYPING_HEIGHT_PX : MIN_HIT_PX);
  const width = typing ? Math.max(style.width, numeric ? 104 : 220) : style.width;
  return {
    position: 'absolute',
    left: numeric ? style.left + style.width - width : style.left,
    top: style.top + (style.height - height) / 2,
    width,
    height,
    fontSize: typing ? 13 : fontSize,
    zIndex: typing ? 30 : undefined,
  };
}

function PageWithZones({ page, size: pageSize, scale, layer, children }: { page: number; size: PageSize; scale: number; layer: ZoneLayerProps; children: React.ReactNode }) {
  const { zones, onZonesChange, rowsById, pricing, itemRows, editable, editZones, selectedRowId, onSelectRow, onPrice, onProduct, locale, t } = layer;
  const pageZones = useMemo(() => zones.filter((zone) => zone.page === page), [zones, page]);
  const size = { width: shownWidth(pageSize, page, zones), height: pageSize.height };
  const [drag, setDrag] = useState<(Drag & { bbox: [number, number, number, number]; live: [number, number, number, number] }) | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  // The zone being typed in grows to a comfortable size: at 100 % a dotted field is only ~6 px high (browser re-test 22 Dec).
  const [typingZoneId, setTypingZoneId] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  function replaceZone(zoneId: string, patch: Partial<TenderZone>) {
    onZonesChange(zones.map((zone) => (zone.zoneId === zoneId ? { ...zone, ...patch, userPlaced: true } : zone)));
  }

  function startDrag(event: ReactPointerEvent, zone: TenderZone, mode: Drag['mode']) {
    if (!editZones || !editable) return;
    event.preventDefault();
    event.stopPropagation();
    (event.target as Element).setPointerCapture?.(event.pointerId);
    setSelectedZoneId(zone.zoneId);
    setAdding(null);
    setDrag({ zoneId: zone.zoneId, mode, startX: event.clientX, startY: event.clientY, bbox: zone.bbox, live: zone.bbox, scale });
  }

  function moveDrag(event: ReactPointerEvent) {
    if (!drag) return;
    const dx = (event.clientX - drag.startX) / drag.scale;
    const dy = (event.clientY - drag.startY) / drag.scale;
    const [x, y, width, height] = drag.bbox;
    const next = drag.mode === 'move' ? [x + dx, y + dy, width, height] : [x, y, width + dx, height + dy];
    setDrag({ ...drag, live: clampZoneBox(next, size) });
  }

  function endDrag() {
    if (!drag) return;
    if (drag.live.some((value, position) => value !== drag.bbox[position])) replaceZone(drag.zoneId, { bbox: drag.live });
    setDrag(null);
  }

  function onOverlayPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!editZones || !editable || event.target !== overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    setSelectedZoneId(null);
    setAdding({ x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale });
  }

  function onZoneKey(event: React.KeyboardEvent, zone: TenderZone) {
    if (!editZones || !editable) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onZonesChange(zones.filter((entry) => entry.zoneId !== zone.zoneId));
      setSelectedZoneId(null);
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const [x, y, width, height] = zone.bbox;
    replaceZone(zone.zoneId, { bbox: clampZoneBox([x + move[0], y + move[1], width, height], size) });
  }

  return (
    <div className="relative bg-white shadow" style={{ width: size.width * scale, height: size.height * scale }} data-testid={`respond-page-${page}`}>
      <div className="absolute inset-y-0 left-0" style={{ width: pageSize.width * scale }}>
        {children}
      </div>
      <div
        ref={overlayRef}
        className={cn('absolute inset-0', editZones && editable && 'cursor-crosshair')}
        onPointerDown={onOverlayPointerDown}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        aria-label={t('page', { page })}
        role="group"
      >
        {pageZones.map((zone) => {
          const box = drag?.zoneId === zone.zoneId ? drag.live : zone.bbox;
          const style = { left: box[0] * scale, top: box[1] * scale, width: box[2] * scale, height: box[3] * scale };
          // Inputs stay readable (min 8 px); computed values shrink to fit like on the stamped PDF (lib/tenders/priced-file.ts).
          const fontSize = Math.max(8, Math.min(14, box[3] * scale * 0.72));
          const row = zone.rowId ? rowsById.get(zone.rowId) : undefined;
          const highlighted = Boolean(row && row.rowId === selectedRowId);
          const label = `${t(`zoneKinds.${zone.kind}`)}${row?.number ? ` ${row.number}` : ''}`;
          if (editZones && editable) {
            const selected = selectedZoneId === zone.zoneId;
            return (
              <div
                key={zone.zoneId}
                role="button"
                tabIndex={0}
                aria-label={label}
                aria-pressed={selected}
                title={label}
                data-testid={`zone-${zone.kind}-${zone.zoneId}`}
                className={cn(
                  'absolute cursor-move touch-none rounded-[2px] border border-dashed border-blue-600 bg-blue-500/15',
                  selected && 'border-solid ring-2 ring-blue-600',
                  highlighted && 'bg-amber-300/40'
                )}
                style={style}
                onPointerDown={(event) => startDrag(event, zone, 'move')}
                onFocus={() => setSelectedZoneId(zone.zoneId)}
                onKeyDown={(event) => onZoneKey(event, zone)}
              >
                <span
                  className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-sm border border-white bg-blue-600"
                  onPointerDown={(event) => startDrag(event, zone, 'resize')}
                  aria-hidden
                />
                {selected ? (
                  <button
                    type="button"
                    className="absolute -top-7 right-0 inline-flex size-6 items-center justify-center rounded bg-rose-600 text-white shadow"
                    aria-label={t('removeZone')}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => {
                      onZonesChange(zones.filter((entry) => entry.zoneId !== zone.zoneId));
                      setSelectedZoneId(null);
                    }}
                  >
                    <Trash2Icon className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </div>
            );
          }
          const shared = inputBox(style, fontSize, zone.kind === 'unit_price', typingZoneId === zone.zoneId);
          const typing = {
            onBlurCapture: () => setTypingZoneId((current) => (current === zone.zoneId ? null : current)),
            onFocusCapture: () => setTypingZoneId(zone.zoneId),
          };
          if (zone.kind === 'unit_price' && row && !row.mention) {
            return (
              <span key={zone.zoneId} className="contents" {...typing}>
              <MoneyInput
                value={row.unitPriceExcludingTax}
                onCommit={(cents) => onPrice(row.rowId, cents)}
                locale={locale}
                label={t('priceLabel', { number: row.number ?? (row.description ?? '').slice(0, 30) })}
                disabled={!editable}
                style={shared}
                className={cn('h-auto rounded-[2px] border-blue-500 bg-blue-50/90 px-0.5 py-0 leading-none text-blue-950 dark:bg-blue-950/80 dark:text-blue-50', highlighted && 'ring-2 ring-amber-500')}
                testId={`zone-input-${row.rowId}`}
                onFocus={() => onSelectRow(row.rowId)}
              />
              </span>
            );
          }
          if (zone.kind === 'proposed_product' && row) {
            return (
              <span key={zone.zoneId} className="contents" {...typing}>
              <TextCommitInput
                value={row.proposedProduct ?? null}
                onCommit={(text) => onProduct(row.rowId, text)}
                label={t('productLabel', { number: row.number ?? '' })}
                placeholder={t('productPlaceholder')}
                disabled={!editable}
                style={shared}
                className={cn('h-auto rounded-[2px] border-blue-500 bg-blue-50/90 px-0.5 py-0 leading-none text-blue-950 dark:bg-blue-950/80 dark:text-blue-50', highlighted && 'ring-2 ring-amber-500')}
                onFocus={() => onSelectRow(row.rowId)}
              />
              </span>
            );
          }
          if (zone.kind === 'free_text') {
            return (
              <span key={zone.zoneId} className="contents" {...typing}>
              <TextCommitInput
                value={zone.text}
                onCommit={(text) => replaceZone(zone.zoneId, { text })}
                label={t('zoneKinds.free_text')}
                disabled={!editable}
                style={shared}
                className="h-auto rounded-[2px] border-blue-500 bg-blue-50/90 px-0.5 py-0 leading-none text-blue-950 dark:bg-blue-950/80 dark:text-blue-50"
              />
              </span>
            );
          }
          const text = zoneText(zone, rowsById, pricing);
          // Helvetica-like digits/letters are about 0.55 em wide: the whole value fits the zone's width.
          const fitted = text ? Math.max(4, Math.min(box[3] * scale * 0.72, 14, (box[2] * scale - 4) / (text.length * 0.55))) : fontSize;
          return (
            <div
              key={zone.zoneId}
              title={label}
              data-testid={`zone-value-${zone.kind}-${zone.zoneId}`}
              className={cn(
                'pointer-events-none absolute flex items-center overflow-hidden rounded-[2px] border border-dashed border-blue-400/70 px-0.5 leading-none whitespace-nowrap text-blue-900 dark:text-blue-100',
                NUMERIC_KINDS.has(zone.kind) ? 'justify-end' : 'justify-start',
                text ? 'bg-white/85 dark:bg-slate-900/85' : 'bg-blue-500/10',
                highlighted && 'border-amber-500 bg-amber-100/90'
              )}
              style={{ ...style, fontSize: fitted }}
            >
              {text ?? ''}
            </div>
          );
        })}
        {adding ? (
          <AddZonePopover
            at={adding}
            scale={scale}
            page={page}
            size={size}
            itemRows={itemRows}
            defaultRowId={selectedRowId}
            kinds={layer.zoneKinds ?? TENDER_ZONE_KINDS}
            t={t}
            onCancel={() => setAdding(null)}
            onAdd={(zone) => {
              onZonesChange([...zones, zone]);
              setAdding(null);
              setSelectedZoneId(zone.zoneId);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function AddZonePopover({
  at,
  scale,
  page,
  size,
  itemRows,
  defaultRowId,
  kinds,
  t,
  onCancel,
  onAdd,
}: {
  at: { x: number; y: number };
  scale: number;
  page: number;
  size: PageSize;
  itemRows: PricingRow[];
  defaultRowId: string | null;
  kinds: readonly TenderZoneKind[];
  t: T;
  onCancel: () => void;
  onAdd: (zone: TenderZone) => void;
}) {
  const [kind, setKind] = useState<TenderZoneKind>(kinds[0] ?? 'unit_price');
  const [rowId, setRowId] = useState<string>(defaultRowId && itemRows.some((row) => row.rowId === defaultRowId) ? defaultRowId : (itemRows[0]?.rowId ?? ''));
  const [text, setText] = useState('');
  const needsRow = (ROW_ZONE_KINDS as readonly string[]).includes(kind);
  const valid = needsRow ? Boolean(rowId) : kind !== 'free_text' || text.trim().length > 0;
  const left = Math.min(at.x * scale, size.width * scale - 260);
  const top = Math.min(at.y * scale + 8, size.height * scale - 200);
  // Zoomed in, the page is wider than the viewer: bring the whole popover into view and focus its first field.
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    boxRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    boxRef.current?.querySelector<HTMLSelectElement>('select')?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={boxRef}
      className="absolute z-10 w-64 space-y-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg"
      style={{ left: Math.max(0, left), top: Math.max(0, top) }}
      role="dialog"
      aria-label={t('addZoneTitle')}
      onPointerDown={(event) => event.stopPropagation()}
      data-testid="respond-add-zone"
    >
      <p className="text-sm font-semibold">{t('addZoneTitle')}</p>
      <div className="space-y-1">
        <Label htmlFor="add-zone-kind" className="text-xs">
          {t('zoneKind')}
        </Label>
        <select id="add-zone-kind" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={kind} onChange={(event) => setKind(event.target.value as TenderZoneKind)}>
          {kinds.map((value) => (
            <option key={value} value={value}>
              {t(`zoneKinds.${value}`)}
            </option>
          ))}
        </select>
      </div>
      {needsRow ? (
        <div className="space-y-1">
          <Label htmlFor="add-zone-row" className="text-xs">
            {t('zoneRow')}
          </Label>
          <select id="add-zone-row" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={rowId} onChange={(event) => setRowId(event.target.value)}>
            {itemRows.map((row) => (
              <option key={row.rowId} value={row.rowId}>
                {[row.number, (row.description ?? '').slice(0, 50)].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {kind === 'free_text' ? (
        <div className="space-y-1">
          <Label htmlFor="add-zone-text" className="text-xs">
            {t('zoneText')}
          </Label>
          <input id="add-zone-text" className="h-9 w-full rounded-md border bg-background px-2 text-sm" maxLength={300} value={text} onChange={(event) => setText(event.target.value)} />
        </div>
      ) : null}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!valid}
          data-testid="respond-add-zone-confirm"
          onClick={() => {
            const [width, height] = DEFAULT_ZONE[kind];
            onAdd({
              zoneId: crypto.randomUUID(),
              rowId: needsRow ? rowId : null,
              kind,
              page,
              bbox: clampZoneBox([at.x, at.y - height / 2, width, height], size),
              userPlaced: true,
              fontSize: null,
              text: kind === 'free_text' ? text.trim() : null,
            });
          }}
        >
          <PlusIcon className="size-4" aria-hidden />
          {t('addZone')}
        </Button>
      </div>
    </div>
  );
}
