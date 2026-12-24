'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { trimmedSignatureDataUrl } from '@/lib/signature/trim-canvas';

interface SignatureCanvasProps {
  onSignatureChange: (dataUrl: string | null) => void;
  /**
   * M07/F4 (additive, optional): accessible name of the drawing area. When set, the canvas gets role="img" with this
   * name. Unset (app/sign/[token]): the original aria-label and markup.
   */
  label?: string;
  /** M07/F4: fixed drawing height in CSS px (e.g. sized to the viewport). Unset: 180 px on phones, 220 px otherwise. */
  height?: number;
  /**
   * M07/F4 (M07 T6): a typed-name input as the accessible alternative to drawing. Typing renders the name in the
   * drawing area (the signature image sent is that rendering); drawing again clears it. Unset: no input.
   */
  typedName?: { inputId: string; label: string; hint?: string; testId?: string };
  /**
   * Client report I11: the page already asks for the signer's name, so instead of a second name input the accessible
   * alternative is a button that writes THAT name in the signature box (empty name = disabled).
   */
  typedFromName?: { value: string; label: string; hint?: string; testId?: string };
  /** M07/F4: data-testid of the canvas / of the Clear button. */
  canvasTestId?: string;
  clearTestId?: string;
}

const TYPED_FONT = '"Segoe Script", "Brush Script MT", "Snell Roundhand", cursive';

function getCanvasHeight(): number {
  if (typeof window === 'undefined') {
    return 220;
  }

  return window.matchMedia('(max-width: 640px)').matches ? 180 : 220;
}

function drawTypedName(ctx: CanvasRenderingContext2D, text: string, width: number, height: number) {
  let fontSize = Math.min(56, Math.floor(height * 0.4));
  ctx.font = `italic ${fontSize}px ${TYPED_FONT}`;
  while (fontSize > 14 && ctx.measureText(text).width > width - 32) {
    fontSize -= 2;
    ctx.font = `italic ${fontSize}px ${TYPED_FONT}`;
  }
  ctx.fillStyle = 'rgb(17, 24, 39)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2, width - 32);
}

function applyCtxStyles(ctx: CanvasRenderingContext2D, dpr: number) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgb(17, 24, 39)';
  ctx.lineWidth = 2;
}

export default function SignatureCanvas({ onSignatureChange, label, height, typedName, typedFromName, canvasTestId, clearTestId }: SignatureCanvasProps) {
  const { locale } = useLocale();
  const t = {
    en: {
      placeholder: 'Draw your signature here',
      ariaLabel: 'Signature canvas',
      clear: 'Clear and start again',
    },
    fr: {
      placeholder: 'Dessinez votre signature ici',
      ariaLabel: 'Zone de signature',
      clear: 'Effacer et recommencer',
    },
  }[locale];

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const typedNameRef = useRef('');
  const pointerIdRef = useRef<number | null>(null);
  const canvasHeightRef = useRef(height ?? getCanvasHeight());
  const fixedHeightRef = useRef(height);
  const hasStrokeRef = useRef(false);
  /** Client report 24 Dec 2026 P1-08 / P2-25: the strokes (0–1 of the width / height), redrawn at once at any size. */
  const strokesRef = useRef<Array<Array<{ x: number; y: number }>>>([]);
  const sizeRef = useRef({ width: 0, height: 0, dpr: 0 });
  const onSignatureChangeRef = useRef(onSignatureChange);
  const [hasStroke, setHasStroke] = useState(false);
  const [typedValue, setTypedValue] = useState('');

  // Keep callback ref in sync so closures never go stale
  useEffect(() => {
    onSignatureChangeRef.current = onSignatureChange;
  }, [onSignatureChange]);

  // Sync the ref whenever React state changes (for resize snapshot logic)
  useEffect(() => {
    hasStrokeRef.current = hasStroke;
  }, [hasStroke]);

  const emitSignature = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !hasStrokeRef.current) {
      onSignatureChangeRef.current(null);
      return;
    }

    // Client report 17 Dec 2026 (R5): crop the blank edges so the PDF can show the signature at full size.
    onSignatureChangeRef.current(trimmedSignatureDataUrl(canvas));
  }, []);

  /** Draws what the box holds now: the typed name OR the strokes, never both. */
  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { width, height: boxHeight, dpr } = sizeRef.current;
    applyCtxStyles(ctx, dpr || 1);
    ctx.clearRect(0, 0, width, boxHeight);
    const text = typedNameRef.current.trim();
    if (text) {
      drawTypedName(ctx, text, width, boxHeight);
      return;
    }
    for (const stroke of strokesRef.current) {
      if (stroke.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(stroke[0].x * width, stroke[0].y * boxHeight);
      for (const point of stroke.slice(1)) ctx.lineTo(point.x * width, point.y * boxHeight);
      ctx.stroke();
    }
  }, []);
  const redrawRef = useRef(redraw);

  const resizeCanvas = useCallback(() => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) {
      return;
    }

    // The width INSIDE the borders, without the opening animation of the window: the canvas never makes its frame
    // (and the window around it) grow.
    const dpr = window.devicePixelRatio || 1;
    const displayWidth = Math.max(wrapper.clientWidth, 1);
    const displayHeight = canvasHeightRef.current;
    const size = sizeRef.current;
    if (size.width === displayWidth && size.height === displayHeight && size.dpr === dpr) return;
    sizeRef.current = { width: displayWidth, height: displayHeight, dpr };
    canvas.width = Math.floor(displayWidth * dpr);
    canvas.height = Math.floor(displayHeight * dpr);
    canvas.style.height = `${displayHeight}px`;
    redrawRef.current();
  }, []);

  // Respond to viewport breakpoint changes
  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px)');
    canvasHeightRef.current = fixedHeightRef.current ?? (media.matches ? 180 : 220);
    resizeCanvas();

    const listener = (event: MediaQueryListEvent) => {
      canvasHeightRef.current = fixedHeightRef.current ?? (event.matches ? 180 : 220);
      resizeCanvas();
    };

    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    }

    media.addListener(listener);
    return () => media.removeListener(listener);
  }, [resizeCanvas]);

  // M07/F4: a new fixed height (viewport resize / rotation of the on-site signing screen)
  useEffect(() => {
    fixedHeightRef.current = height;
    if (height === undefined) {
      return;
    }
    canvasHeightRef.current = height;
    resizeCanvas();
  }, [height, resizeCanvas]);

  // Respond to container size changes
  useEffect(() => {
    resizeCanvas();

    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }

    const observer = new ResizeObserver(() => resizeCanvas());
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [resizeCanvas]);

  const getCoordinates = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return { x: 0, y: 0 };
    }

    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }, []);

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) {
      return;
    }

    event.preventDefault();
    if (typedNameRef.current) {
      // Drawing replaces a typed signature (M07/F4).
      typedNameRef.current = '';
      setTypedValue('');
      strokesRef.current = [];
      redraw();
      hasStrokeRef.current = false;
      setHasStroke(false);
    }
    canvas.setPointerCapture(event.pointerId);
    pointerIdRef.current = event.pointerId;
    isDrawingRef.current = true;

    const { x, y } = getCoordinates(event);
    strokesRef.current.push([{ x: x / Math.max(1, sizeRef.current.width), y: y / Math.max(1, sizeRef.current.height) }]);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }, [getCoordinates, redraw]);

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || pointerIdRef.current !== event.pointerId) {
      return;
    }

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) {
      return;
    }

    event.preventDefault();
    const { x, y } = getCoordinates(event);
    strokesRef.current.at(-1)?.push({ x: x / Math.max(1, sizeRef.current.width), y: y / Math.max(1, sizeRef.current.height) });
    ctx.lineTo(x, y);
    ctx.stroke();

    if (!hasStrokeRef.current) {
      hasStrokeRef.current = true;
      setHasStroke(true);
    }
  }, [getCoordinates]);

  const finishDrawing = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    if (pointerIdRef.current === event.pointerId) {
      event.preventDefault();
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
      pointerIdRef.current = null;
      isDrawingRef.current = false;
      emitSignature();
    }
  }, [emitSignature]);

  const clearSignature = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) {
      return;
    }

    strokesRef.current = [];
    typedNameRef.current = '';
    redraw();
    hasStrokeRef.current = false;
    setHasStroke(false);
    setTypedValue('');
    onSignatureChangeRef.current(null);
  }, [redraw]);

  /** M07/F4: renders the typed name in the drawing area and emits that image (empty text = cleared). */
  const handleTypedName = useCallback((value: string) => {
    setTypedValue(value);
    typedNameRef.current = value;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) {
      return;
    }

    // The name replaces the drawing: the box never holds both.
    strokesRef.current = [];
    redraw();
    if (!value.trim()) {
      hasStrokeRef.current = false;
      setHasStroke(false);
      onSignatureChangeRef.current(null);
      return;
    }
    hasStrokeRef.current = true;
    setHasStroke(true);
    onSignatureChangeRef.current(trimmedSignatureDataUrl(canvas));
  }, [redraw]);

  // The signature written from the signer's name follows that name (client report 24 Dec 2026 P2-25).
  const sourceName = typedFromName?.value.trim() ?? '';
  useEffect(() => {
    if (!typedNameRef.current || !sourceName || typedNameRef.current === sourceName) return;
    const frame = window.requestAnimationFrame(() => handleTypedName(sourceName));
    return () => window.cancelAnimationFrame(frame);
  }, [handleTypedName, sourceName]);

  return (
    <div className="space-y-3">
      <div
        ref={wrapperRef}
        className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-50"
        style={{ touchAction: 'none' }}
      >
        {!hasStroke ? (
          <span className={`pointer-events-none absolute left-4 top-4 text-xs font-medium ${label ? 'text-slate-600' : 'text-slate-400'}`}>{t.placeholder}</span>
        ) : null}

        <canvas
          ref={canvasRef}
          className="block w-full"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrawing}
          onPointerLeave={finishDrawing}
          onPointerCancel={finishDrawing}
          aria-label={label ?? t.ariaLabel}
          {...(label ? { role: 'img' } : {})}
          {...(canvasTestId ? { 'data-testid': canvasTestId } : {})}
        />
      </div>

      {typedName ? (
        <div className="space-y-1.5">
          <label htmlFor={typedName.inputId} className="block text-sm font-medium text-slate-800">
            {typedName.label}
          </label>
          {typedName.hint ? (
            <p id={`${typedName.inputId}-hint`} className="text-xs text-slate-600">
              {typedName.hint}
            </p>
          ) : null}
          <input
            id={typedName.inputId}
            type="text"
            value={typedValue}
            maxLength={200}
            autoComplete="name"
            onChange={(event) => handleTypedName(event.target.value)}
            aria-describedby={typedName.hint ? `${typedName.inputId}-hint` : undefined}
            data-testid={typedName.testId}
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:outline-none"
          />
        </div>
      ) : null}

      {typedFromName ? (
        <div className="space-y-1.5">
          {typedFromName.hint ? (
            <p id="signature-typed-from-name-hint" className="text-xs text-slate-600">
              {typedFromName.hint}
            </p>
          ) : null}
          <button
            type="button"
            disabled={!typedFromName.value.trim()}
            onClick={() => handleTypedName(typedFromName.value)}
            aria-describedby={typedFromName.hint ? 'signature-typed-from-name-hint' : undefined}
            {...(typedFromName.testId ? { 'data-testid': typedFromName.testId } : {})}
            className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            {typedFromName.label}
          </button>
        </div>
      ) : null}

      <button
        type="button"
        onClick={clearSignature}
        {...(clearTestId ? { 'data-testid': clearTestId } : {})}
        className="inline-flex min-h-10 items-center rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
      >
        {t.clear}
      </button>
    </div>
  );
}