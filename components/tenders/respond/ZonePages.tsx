'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import useSWR from 'swr';

import { Loader2Icon, PlusIcon, Trash2Icon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';

import { MoneyInput, TextCommitInput } from '@/components/tenders/respond/fields';
import { Button } from '@/components/ui/button';
import { MissingFileNotice } from '@/components/ui/missing-file-notice';
import { Label } from '@/components/ui/label';
import { drawPdfPage, loadPdf, type PageSize, type PdfDocument } from '@/lib/tenders/pdf-canvas';
import { zoneText, type PricingRow, type TenderPricing } from '@/lib/tenders/pricing';
import { clampZoneBox, ROW_ZONE_KINDS, TENDER_ZONE_KINDS, USER_DELETED, ZONE_TEXT_MAX, ZONE_TEXT_RATIO, type TenderZone, type TenderZoneKind } from '@/lib/tenders/zones';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
type T = (key: string, vars?: Record<string, string | number>) => string;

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
  /**
   * Client report 24 Dec 2026 P2-10: the figures a zone can be linked to (general contractor's statement). The list of
   * « Nouvelle zone » then offers them, and a linked zone shows its figure.
   */
  linkedValues?: ReadonlyArray<{ key: string; label: string; value: string; numeric: boolean }>;
};

/** Width of a text in em. Helvetica: digits and letters are about 0.5 em wide, dots and spaces half of that. */
function textEm(text: string): number {
  return Array.from(text).reduce((sum, char) => sum + (/[.,:;'’ \u00a0\u202filjt]/.test(char) ? 0.28 : 0.55), 0);
}

/** Size of the text of a zone on the page, in points: the rule of the stamped PDF (lib/tenders/priced-file.ts fitFontSize). */
function stampedSize(text: string, width: number, height: number, preferred: number | null): number {
  const em = textEm(text);
  return Math.max(4, Math.min(preferred ?? ZONE_TEXT_MAX, height * ZONE_TEXT_RATIO, em > 0 ? (width - 2) / em : ZONE_TEXT_MAX));
}

/**
 * Client report 24 Dec 2026 P3-01: a box added by hand lines up with the fields of its line. The nearest detected or
 * placed box at the height of the click gives its height and position; without one, the usual height of the page.
 */
function snappedBox(at: { x: number; y: number }, width: number, pageZones: readonly TenderZone[]): [number, number, number, number] {
  const near = pageZones
    .map((zone) => ({ zone, distance: Math.abs(zone.bbox[1] + zone.bbox[3] / 2 - at.y) }))
    .sort((a, b) => a.distance - b.distance)[0];
  if (near && near.distance <= Math.max(10, near.zone.bbox[3])) return [at.x, near.zone.bbox[1], width, near.zone.bbox[3]];
  const heights = pageZones.map((zone) => zone.bbox[3]).sort((a, b) => a - b);
  const height = heights.length > 0 ? heights[Math.floor(heights.length / 2)] : 11;
  return [at.x, at.y - height / 2, width, height];
}

export function PageCanvas({ pdf, page, scale }: { pdf: PdfDocument; page: number; scale: number }) {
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
      task = drawPdfPage(proxy, canvas, scale).task;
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
  const [imageFailed, setImageFailed] = useState(false);
  const failed = kind === 'pdf' ? Boolean(pdf.error) : imageFailed;
  // An image that does not load gives no reason: the page is told apart from a missing file only for a PDF.
  const missing = (pdf.error as Error | undefined)?.message === 'file_missing';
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
        <span className="text-sm font-semibold">{t('original')}</span>
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('zoomOut')} disabled={index <= 0} onClick={() => setZoom(ZOOMS[Math.max(0, index - 1)])}>
          <ZoomOutIcon className="size-4" aria-hidden />
        </Button>
        <span className="w-12 text-center text-sm tabular-nums" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('zoomIn')} disabled={index >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, index + 1)])}>
          <ZoomInIcon className="size-4" aria-hidden />
        </Button>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto bg-muted/30 p-3" data-testid="respond-pages">
        {kind === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="hidden" onError={() => setImageFailed(true)} onLoad={(event) => setImage({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        ) : null}
        {failed ? (missing ? <MissingFileNotice locale={layer.locale} /> : <p className="p-4 text-sm text-rose-700">{t('loadFailed')}</p>) : null}
        {pages.length === 0 && !failed ? (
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

/** Smallest text on the document, in pixels: a page that fits its column shows its own text at about 6 px. */
const MIN_TEXT_PX = 10;
const MIN_HIT_PX = 13;
const TYPING_HEIGHT_PX = 26;

/** Width shown for a page: the prices of a bordereau without price columns go on added paper, right of the page. */
function shownWidth(size: PageSize, page: number, zones: readonly TenderZone[]): number {
  const right = zones.reduce((max, zone) => (zone.page === page ? Math.max(max, zone.bbox[0] + zone.bbox[2]) : max), 0);
  return right > size.width ? right + 10 : size.width;
}

type ShownBox = { left: number; top: number; width: number; height: number };

/**
 * A value on the document stays readable at every zoom: when the page is shown small, the text keeps MIN_TEXT_PX and its
 * box grows around it (amounts to the left, texts to the right), never beyond the page. From the zoom where the stamped
 * size is large enough, both are the same.
 */
export function readableBox(style: ShownBox, stamped: number, numeric: boolean, text: string, pageWidth: number): ShownBox & { fontSize: number } {
  const em = textEm(text);
  if (stamped >= MIN_TEXT_PX || em === 0) return { ...style, fontSize: Math.max(stamped, MIN_TEXT_PX) };
  const room = numeric ? style.left + style.width : pageWidth - style.left;
  const fontSize = Math.max(stamped, Math.min(MIN_TEXT_PX, (room - 6) / em));
  const width = Math.max(style.width, em * fontSize + 8);
  const height = Math.max(style.height, fontSize * 1.1);
  return { left: numeric ? style.left + style.width - width : style.left, top: style.top + (style.height - height) / 2, width, height, fontSize };
}

/** Box of a zone input: at least MIN_HIT_PX high to be clickable, and a comfortable size while it is being typed in
 * (price zones keep their right edge, text zones their left edge, both stay centred on the dotted line). */
function inputBox(shown: ShownBox & { fontSize: number }, numeric: boolean, typing: boolean): CSSProperties {
  const height = Math.max(shown.height, typing ? TYPING_HEIGHT_PX : MIN_HIT_PX);
  const width = typing ? Math.max(shown.width, numeric ? 104 : 220) : shown.width;
  return {
    position: 'absolute',
    left: numeric ? shown.left + shown.width - width : shown.left,
    top: shown.top + (shown.height - height) / 2,
    width,
    height,
    fontSize: typing ? 14 : shown.fontSize,
    zIndex: typing ? 30 : undefined,
  };
}

function PageWithZones({ page, size: pageSize, scale, layer, children }: { page: number; size: PageSize; scale: number; layer: ZoneLayerProps; children: React.ReactNode }) {
  const { zones, onZonesChange, rowsById, pricing, itemRows, editable, editZones, selectedRowId, onSelectRow, onPrice, onProduct, locale, t, linkedValues } = layer;
  const isDeleted = (zone: TenderZone) => Boolean(zone.rowId && rowsById.get(zone.rowId)?.hidden);
  const pageZones = useMemo(() => zones.filter((zone) => zone.page === page), [zones, page]);
  // Client report 24 Dec 2026 §3: the lines taken out of the offer, struck in red as on the PDF.
  const strikes = useMemo(
    () =>
      [...rowsById.values()].flatMap((row) => {
        if (!row.hidden || row.hiddenReason !== USER_DELETED) return [];
        const boxes = (row.sourceRef as { boxes?: number[][] } | null)?.boxes ?? [];
        return boxes.filter((box) => box[0] === page).map((box, index) => ({ key: `${row.rowId}-${index}`, box }));
      }),
    [page, rowsById],
  );
  const linkedOf = (zone: TenderZone) => (zone.valueKey ? linkedValues?.find((entry) => entry.key === zone.valueKey) : undefined);
  const shownText = (zone: TenderZone) => (zone.valueKey ? (linkedOf(zone)?.value ?? '') : (zoneText(zone, rowsById, pricing) ?? ''));
  const isNumeric = (zone: TenderZone) => NUMERIC_KINDS.has(zone.kind) || Boolean(linkedOf(zone)?.numeric);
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
        {strikes.map(({ key, box }) => (
          <span
            key={key}
            aria-hidden
            data-testid="zone-strike"
            className="pointer-events-none absolute bg-red-600"
            style={{ left: box[1] * scale, top: (box[2] + box[4] * 0.65) * scale, width: box[3] * scale, height: Math.max(1, box[4] * 0.09 * scale) }}
          />
        ))}
        {pageZones.map((zone) => {
          // Nothing is written for a deleted line: its boxes come back when it is restored.
          if (isDeleted(zone)) return null;
          const box = drag?.zoneId === zone.zoneId ? drag.live : zone.bbox;
          const style = { left: box[0] * scale, top: box[1] * scale, width: box[2] * scale, height: box[3] * scale };
          const shown = shownText(zone);
          const readable = readableBox(style, stampedSize(shown, box[2], box[3], zone.fontSize) * scale, isNumeric(zone), shown, size.width * scale);
          const row = zone.rowId ? rowsById.get(zone.rowId) : undefined;
          const highlighted = Boolean(row && row.rowId === selectedRowId);
          const label = linkedOf(zone)?.label ?? `${t(`zoneKinds.${zone.kind}`)}${row?.number ? ` ${row.number}` : ''}`;
          // Client report 24 Dec 2026 P2-01: « 8.2 · Prix unitaire · 62,00 » in each box.
          const caption = [row?.number, linkedOf(zone)?.label ?? t(`zoneKinds.${zone.kind}`), shown || null].filter(Boolean).join(' · ');
          if (editZones && editable) {
            const selected = selectedZoneId === zone.zoneId;
            return (
              <div
                key={zone.zoneId}
                role="button"
                tabIndex={0}
                aria-label={label}
                aria-pressed={selected}
                title={caption}
                data-testid={`zone-${zone.kind}-${zone.zoneId}`}
                className={cn(
                  'absolute cursor-move touch-none rounded-[2px] border border-dashed border-blue-600 bg-blue-500/15',
                  selected && 'border-solid ring-2 ring-blue-600',
                  highlighted && 'bg-amber-300/40'
                )}
                style={style}
                data-caption={caption}
                onPointerDown={(event) => startDrag(event, zone, 'move')}
                onFocus={() => setSelectedZoneId(zone.zoneId)}
                onKeyDown={(event) => onZoneKey(event, zone)}
              >
                <span
                  className={cn('pointer-events-none absolute inset-0 flex items-center overflow-hidden px-0.5 leading-none whitespace-nowrap text-blue-950 select-none', selected && 'z-10 overflow-visible')}
                  style={{ fontSize: Math.max(10, Math.min(13, box[3] * scale * 0.8)) }}
                  data-testid={`zone-caption-${zone.zoneId}`}
                >
                  <span className={cn('truncate', selected && 'rounded bg-blue-50 px-1 py-0.5 shadow-sm ring-1 ring-blue-300')}>{caption}</span>
                </span>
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
          const shared = inputBox(readable, zone.kind === 'unit_price', typingZoneId === zone.zoneId);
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
                className={cn('h-auto rounded-[2px] border-blue-500 bg-blue-50 px-0.5 py-0 leading-none text-blue-950 dark:bg-blue-950/80 dark:text-blue-50', highlighted && 'ring-2 ring-amber-500')}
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
                className={cn('h-auto rounded-[2px] border-blue-500 bg-blue-50 px-0.5 py-0 leading-none text-blue-950 dark:bg-blue-950/80 dark:text-blue-50', highlighted && 'ring-2 ring-amber-500')}
                onFocus={() => onSelectRow(row.rowId)}
              />
              </span>
            );
          }
          if (zone.kind === 'free_text' && !zone.valueKey) {
            return (
              <span key={zone.zoneId} className="contents" {...typing}>
              <TextCommitInput
                value={zone.text}
                onCommit={(text) => replaceZone(zone.zoneId, { text })}
                label={t('zoneKinds.free_text')}
                disabled={!editable}
                style={shared}
                className="h-auto rounded-[2px] border-blue-500 bg-blue-50 px-0.5 py-0 leading-none text-blue-950 dark:bg-blue-950/80 dark:text-blue-50"
              />
              </span>
            );
          }
          const text = shown;
          return (
            <div
              key={zone.zoneId}
              title={label}
              data-testid={`zone-value-${zone.kind}-${zone.zoneId}`}
              className={cn(
                'pointer-events-none absolute flex items-center overflow-hidden rounded-[2px] border border-dashed border-blue-500 px-0.5 leading-none whitespace-nowrap text-blue-950 dark:text-blue-50',
                isNumeric(zone) ? 'justify-end' : 'justify-start',
                text ? 'bg-white/95 dark:bg-slate-900/95' : 'bg-blue-500/10',
                highlighted && 'border-amber-500 bg-amber-100/90'
              )}
              style={text ? readable : style}
            >
              {text}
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
            pageZones={pageZones}
            linkedValues={linkedValues}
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
  pageZones,
  linkedValues,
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
  pageZones: readonly TenderZone[];
  linkedValues?: ZoneLayerProps['linkedValues'];
  kinds: readonly TenderZoneKind[];
  t: T;
  onCancel: () => void;
  onAdd: (zone: TenderZone) => void;
}) {
  // Client report 28 Dec 2026 BUG-01: neither the type nor the position is chosen for the user (a template with its own values keeps « Texte libre »).
  const [kind, setKind] = useState<TenderZoneKind | ''>(linkedValues ? (kinds[0] ?? 'free_text') : kinds.length === 1 ? kinds[0] : '');
  const [rowId, setRowId] = useState<string>('');
  const [valueKey, setValueKey] = useState('');
  const linked = linkedValues?.find((entry) => entry.key === valueKey);
  const [text, setText] = useState('');
  const needsRow = (ROW_ZONE_KINDS as readonly string[]).includes(kind);
  const valid = kind === '' ? false : needsRow ? Boolean(rowId) : kind !== 'free_text' || Boolean(linked) || text.trim().length > 0;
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
      {linkedValues ? (
        <div className="space-y-1">
          <Label htmlFor="add-zone-value" className="text-sm">
            {t('zoneKind')}
          </Label>
          <select id="add-zone-value" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={valueKey} onChange={(event) => setValueKey(event.target.value)} data-testid="respond-add-zone-value">
            <option value="">{t('zoneKinds.free_text')}</option>
            {linkedValues.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {[entry.label, entry.value].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
        </div>
      ) : (
      <div className="space-y-1">
        <Label htmlFor="add-zone-kind" className="text-sm">
          {t('zoneKind')}
        </Label>
        <select id="add-zone-kind" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={kind} onChange={(event) => setKind(event.target.value as TenderZoneKind | '')} data-testid="respond-add-zone-kind">
          {kinds.length > 1 ? <option value="">{t('zoneKindChoose')}</option> : null}
          {kinds.map((value) => (
            <option key={value} value={value}>
              {t(`zoneKinds.${value}`)}
            </option>
          ))}
        </select>
      </div>
      )}
      {needsRow || kind === '' ? (
        <div className="space-y-1">
          <Label htmlFor="add-zone-row" className="text-sm">
            {t('zoneRow')}
          </Label>
          <select id="add-zone-row" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={rowId} onChange={(event) => setRowId(event.target.value)} data-testid="respond-add-zone-row">
            <option value="">{t('zoneRowChoose')}</option>
            {itemRows.map((row) => (
              <option key={row.rowId} value={row.rowId}>
                {[row.number, (row.description ?? '').slice(0, 50)].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {kind === 'free_text' && !linked ? (
        <div className="space-y-1">
          <Label htmlFor="add-zone-text" className="text-sm">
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
            if (kind === '') return;
            const [width] = linked ? [linked.numeric ? 80 : 160] : DEFAULT_ZONE[kind];
            onAdd({
              zoneId: crypto.randomUUID(),
              rowId: needsRow ? rowId : null,
              kind,
              page,
              bbox: clampZoneBox(snappedBox(at, width, pageZones), size),
              userPlaced: true,
              fontSize: null,
              text: kind === 'free_text' && !linked ? text.trim() : null,
              ...(linked ? { valueKey: linked.key } : {}),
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
