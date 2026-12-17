/**
 * R-01: the company logo of every PDF (invoice, quote, purchase order, amendment, completion report, legal notice).
 *
 * - No frame, no background, no padding: the logo is printed as uploaded (a grey area can only come from the file).
 * - A wide, left-aligned area: 200 × 68 pt (the height the old 68 × 68 box already used, so the header keeps its
 *   vertical allowance). `contain` keeps the aspect ratio of square, landscape and portrait logos: never stretched,
 *   never cropped; the logo sits against the left edge and the top of the area.
 * - Without a logo, the company name stands in (no "NO LOGO" box).
 */
import { Image, Text, View } from '@react-pdf/renderer';

import { loadLogoPng } from '@/lib/email-logo';

export const PDF_LOGO_AREA = { width: 200, height: 68 } as const;

const logoStyle = {
  width: PDF_LOGO_AREA.width,
  height: PDF_LOGO_AREA.height,
  objectFit: 'contain' as const,
  objectPositionX: 0,
  objectPositionY: 0,
};

const nameAreaStyle = {
  width: PDF_LOGO_AREA.width,
  minHeight: 40,
  justifyContent: 'center' as const,
};

const nameStyle = {
  fontSize: 15,
  fontWeight: 700,
  color: '#0f172a',
};

/** PNGs already read, by URL: a PDF can draw its header on every page; a batch renders many PDFs. */
const LOGO_CACHE_TTL_MS = 60_000;
const logoCache = new Map<string, { at: number; png: Promise<Buffer | null> }>();

function cachedLogoPng(logoUrl: string): Promise<Buffer | null> {
  const now = Date.now();
  const hit = logoCache.get(logoUrl);
  if (hit && now - hit.at < LOGO_CACHE_TTL_MS) return hit.png;
  if (logoCache.size > 50) logoCache.clear();
  // 3× the printed area: sharp at any zoom.
  const png = loadLogoPng(logoUrl, { width: PDF_LOGO_AREA.width * 3, height: PDF_LOGO_AREA.height * 3 });
  logoCache.set(logoUrl, { at: now, png });
  return png;
}

/**
 * Client report 17 Dec 2026 (I16 follow-up): the logo is read from storage and embedded as a PNG. Fetching the
 * bucket URL failed whenever the bucket is not public (the PDF then went out without its logo), and SVG logos
 * cannot be drawn by react-pdf. An unreadable logo falls back to the URL, as before.
 */
export async function pdfLogoSource(logoUrl: string): Promise<string | { data: Buffer; format: 'png' }> {
  const png = await cachedLogoPng(logoUrl);
  return png ? { data: png, format: 'png' } : logoUrl;
}

export function PdfLogo({ logoUrl, companyName }: { logoUrl?: string | null; companyName?: string | null }) {
  if (logoUrl) {
    // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt attribute
    return <Image style={logoStyle} src={() => pdfLogoSource(logoUrl)} />;
  }
  return (
    <View style={nameAreaStyle}>
      {companyName ? <Text style={nameStyle}>{companyName}</Text> : null}
    </View>
  );
}
