/**
 * KI-004 (M09): one synchronous deflate per PDF stream instead of one asynchronous zlib job per PDF operator.
 *
 * Root cause measured in M09: @react-pdf/pdfkit 4.x compresses every PDF stream (page content, fonts, …) through a
 * `zlib.createDeflate()` Transform and writes each operator line into it separately (`moveTo`, `lineTo`, `Tj`, …).
 * The 125-line DPGF quote of the m04/import-xlsx spec makes 33 175 writes into 6 deflate streams. An async zlib
 * stream handles one chunk at a time: every write is a libuv threadpool job plus a callback on the main thread, so the
 * render needs ~5 500 sequential event-loop round trips per stream before `renderToBuffer` resolves. On an idle
 * machine that is invisible (320 ms for the whole render), but every round trip waits for whatever else the event
 * loop or the 4-thread pool is doing: with 1 ms of other synchronous work per loop turn the same render took 6.8–7.8 s,
 * with 5 ms 33–34 s, and with the threadpool kept busy (4 × pbkdf2) 6.0–6.9 s. That is the CI symptom
 * (`[slow] POST /api/quotes/[id]/send … pdf=9584ms` while auth / load / email took milliseconds).
 *
 * The fix keeps pdfkit's own algorithm and output: a compressed stream collects its raw chunks (exactly like the
 * uncompressed path already does) and, when the stream ends, compresses them in ONE `zlib.deflateSync` call with the
 * same default options. Deflate without intermediate flushes does not depend on how the input was chunked, so the PDF
 * bytes are identical (proved by tests/unit/pdf/pdfkit-sync-deflate.test.ts). The render no longer depends on the
 * event loop or the threadpool being free. The synchronous deflate of a whole stream costs a few milliseconds.
 *
 * `@react-pdf/pdfkit` does not export its PDFReference class; it is reached through a throw-away document's `ref()`.
 * The package must resolve to the same module instance as the one @react-pdf/renderer uses, so it is listed in
 * next.config.ts `serverExternalPackages` (Next already loads @react-pdf/renderer from node_modules).
 * Idempotent; server-only; nothing runs at import time.
 */
import { Writable } from "stream";
import zlib from "zlib";

import PDFDocument from "@react-pdf/pdfkit";
import { Font, renderToBuffer } from "@react-pdf/renderer";

const INSTALLED = Symbol.for("roby.pdfkit.syncDeflate");

/** The fields of pdfkit's PDFReference this patch relies on (all set by its constructor). */
type PdfReference = Writable & {
  compress: boolean;
  data: { Filter?: string; Length?: number } & Record<string, unknown>;
  chunks: Uint8Array[];
  uncompressedLength: number;
  deflate: unknown;
  finalize: () => unknown;
  /** Raw chunks of a compressed stream, compressed once on end(). */
  rawChunks?: Uint8Array[] | null;
};

type PdfReferencePrototype = {
  _write: (this: PdfReference, chunk: unknown, encoding: BufferEncoding, callback: (error?: Error | null) => void) => void;
  end: (this: PdfReference, ...args: unknown[]) => unknown;
  [INSTALLED]?: true;
};

function referencePrototype(): PdfReferencePrototype {
  const document = new PDFDocument({ autoFirstPage: false });
  return Object.getPrototypeOf(document.ref()) as PdfReferencePrototype;
}

/** Installs the synchronous deflate on pdfkit's PDFReference (once per process). Returns true when it is active. */
let installed = false;

export function installPdfkitSyncDeflate(): boolean {
  if (installed) return true;
  const proto = referencePrototype();
  if (proto[INSTALLED]) return (installed = true);
  // Guard: only patch the shape this code was written against (@react-pdf/pdfkit 4.x).
  if (typeof proto._write !== "function" || typeof proto.end !== "function" || typeof (proto as { finalize?: unknown }).finalize !== "function") {
    return false;
  }

  proto._write = function syncDeflateWrite(chunk, _encoding, callback) {
    const bytes = chunk instanceof Uint8Array ? chunk : Buffer.from(`${String(chunk)}\n`, "binary");
    this.uncompressedLength += bytes.length;
    if (this.data.Length == null) this.data.Length = 0;
    if (this.compress) {
      (this.rawChunks ??= []).push(bytes);
    } else {
      this.chunks.push(bytes);
      this.data.Length += bytes.length;
    }
    callback();
  };

  proto.end = function syncDeflateEnd(...args) {
    Writable.prototype.end.apply(this, args as Parameters<Writable["end"]>);
    const raw = this.rawChunks;
    if (raw && raw.length > 0) {
      this.rawChunks = null;
      const compressed = zlib.deflateSync(Buffer.concat(raw));
      this.data.Filter = "FlateDecode";
      this.chunks.push(compressed);
      this.data.Length = (this.data.Length ?? 0) + compressed.length;
    }
    return this.finalize();
  };

  proto[INSTALLED] = true;
  installed = true;
  return true;
}

/**
 * Client report 17 Dec 2026 I13/R27: react-pdf hyphenates long words with its English rules ("intem-péries" in a
 * French report). Words are kept whole: a line breaks between words only. Global, once per process.
 */
let hyphenationDisabled = false;

export function disablePdfHyphenation(): void {
  if (hyphenationDisabled) return;
  Font.registerHyphenationCallback((word) => [word]);
  hyphenationDisabled = true;
}

/** `renderToBuffer` of @react-pdf/renderer with the synchronous deflate installed first. Every server PDF uses it. */
export function renderPdfToBuffer(element: Parameters<typeof renderToBuffer>[0]): Promise<Buffer> {
  installPdfkitSyncDeflate();
  disablePdfHyphenation();
  return renderToBuffer(element);
}
