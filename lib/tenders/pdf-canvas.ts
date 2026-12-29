/** Drawing of a PDF page in the browser (client-only: pdf.js is loaded on demand). */
export type PdfDocument = Awaited<ReturnType<(typeof import('pdfjs-dist'))['getDocument']>['promise']>;
export type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>;
export type PageSize = { width: number; height: number };

/** pdf.js worker, vendored next to the app (kept identical to node_modules by a unit test). */
const PDF_WORKER_SRC = '/vendor/pdf.worker.min.mjs';
/** Phones refuse larger canvases (Safari: 16.7 million pixels). */
const MAX_PIXELS = 16_000_000;

export async function loadPdf(url: string): Promise<{ pdf: PdfDocument; sizes: PageSize[] }> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { code?: string } | null;
    throw new Error(body?.code === 'file_missing' ? 'file_missing' : `HTTP ${response.status}`);
  }
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()), isEvalSupported: false }).promise;
  const sizes: PageSize[] = [];
  for (let page = 1; page <= pdf.numPages; page += 1) {
    const viewport = (await pdf.getPage(page)).getViewport({ scale: 1 });
    sizes.push({ width: viewport.width, height: viewport.height });
  }
  return { pdf, sizes };
}

/** Pixels drawn per pixel shown: those of the screen, within what a canvas can hold. */
export function canvasRatio(size: PageSize, pixelRatio: number): number {
  return Math.min(Math.max(1, pixelRatio || 1), 3, Math.sqrt(MAX_PIXELS / Math.max(1, size.width * size.height)));
}

/** Draws a page at the resolution of the screen: drawn at its shown size, it was blurred on Retina screens and phones. */
export function drawPdfPage(proxy: PdfPage, canvas: HTMLCanvasElement, scale: number) {
  const shown = proxy.getViewport({ scale });
  const viewport = proxy.getViewport({ scale: scale * canvasRatio(shown, window.devicePixelRatio) });
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  return { shown, task: proxy.render({ canvas, viewport }) };
}
