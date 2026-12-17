/**
 * Client report 17 Dec 2026 (R5): the signature looked tiny on the quote PDF because the image sent was the whole
 * drawing area, mostly blank around the strokes. The signature is now cropped to its drawn pixels (plus a small
 * margin) when it is saved, so the PDF can scale the strokes up to fill the signature box.
 */

export interface PixelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A pixel counts as drawn when it is not transparent and not (near) white. */
function isInk(data: ArrayLike<number>, offset: number): boolean {
  const alpha = data[offset + 3];
  if (alpha < 16) return false;
  return !(data[offset] > 245 && data[offset + 1] > 245 && data[offset + 2] > 245);
}

/**
 * Bounding box of the drawn pixels of an RGBA image, grown by `padding` px on each side (kept inside the image).
 * Null when nothing is drawn.
 */
export function inkBounds(data: ArrayLike<number>, width: number, height: number, padding = 0): PixelBounds | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!isInk(data, (y * width + x) * 4)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const left = Math.max(0, minX - padding);
  const top = Math.max(0, minY - padding);
  const right = Math.min(width - 1, maxX + padding);
  const bottom = Math.min(height - 1, maxY + padding);
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * PNG data URL of the canvas cropped to its drawn pixels. Falls back to the whole canvas when it cannot be read
 * (no 2D context, tainted canvas) or when nothing is drawn.
 */
export function trimmedSignatureDataUrl(canvas: HTMLCanvasElement, padding = 8): string {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0 || canvas.height === 0) return canvas.toDataURL('image/png');
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const bounds = inkBounds(data, canvas.width, canvas.height, padding);
    if (!bounds || (bounds.width === canvas.width && bounds.height === canvas.height)) return canvas.toDataURL('image/png');
    const cropped = document.createElement('canvas');
    cropped.width = bounds.width;
    cropped.height = bounds.height;
    const croppedCtx = cropped.getContext('2d');
    if (!croppedCtx) return canvas.toDataURL('image/png');
    croppedCtx.drawImage(canvas, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
    return cropped.toDataURL('image/png');
  } catch {
    return canvas.toDataURL('image/png');
  }
}
