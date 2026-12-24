import { getStorageDriver } from "@/lib/storage/driver";

/**
 * Client report 17 Dec 2026 (I16): the company logo in e-mails. Mail apps block remote images or cannot show the
 * stored format (SVG / WebP / HEIC, or a bucket that is not public), which drew a broken image. The logo is read on
 * the server (storage key first, then the public URL), turned into a PNG of 400 px at most, and attached inline
 * (Content-ID "company-logo"). The template wraps the <img> in LOGO_START / LOGO_END markers: when the logo cannot be
 * loaded the block is removed, so an e-mail never shows a broken image (the company name stays as text).
 */
export const EMAIL_LOGO_CID = "company-logo";
export const LOGO_START = "<!--company-logo-->";
export const LOGO_END = "<!--/company-logo-->";

export type InlineAttachment = { filename: string; content: Buffer; contentType: string; cid: string; contentDisposition: "inline" };

// Client report 18 Dec 2026 (I16): a big logo is downscaled, not dropped. This is only a safety cap on what is read;
// what is sent is always a small PNG.
const MAX_LOGO_BYTES = 25 * 1024 * 1024;
const LOAD_TIMEOUT_MS = 5000;

/** Where a logo is drawn: it is scaled to fit in this box (CSS pixels), never enlarged. */
export type LogoBox = { width: number; height: number };
/** Client report 18 Dec 2026 (I16): at most 200 px wide, so Outlook never draws the image at its natural size. */
export const EMAIL_LOGO_MAX_WIDTH = 200;
export const DEFAULT_LOGO_BOX: LogoBox = { width: 180, height: 60 };

function boxSizing(box: LogoBox): string {
  return `max-width:${box.width}px;max-height:${box.height}px;width:auto;height:auto;`;
}

/**
 * The <img> of the logo, inside its markers (the src is the inline attachment). `style` carries everything but the
 * size (display, margin, border…). The size comes from `box`: until the logo is loaded the image is only limited by
 * CSS; withInlineLogo then writes the exact width / height attributes (Outlook ignores max-width / max-height).
 */
export function emailLogoImg(alt: string, style: string, box: LogoBox = DEFAULT_LOGO_BOX): string {
  const fitted = { width: Math.min(EMAIL_LOGO_MAX_WIDTH, Math.max(1, Math.round(box.width))), height: Math.max(1, Math.round(box.height)) };
  const base = style.trim() && !style.trim().endsWith(";") ? `${style.trim()};` : style.trim();
  return `${LOGO_START}<img src="cid:${EMAIL_LOGO_CID}" alt="${alt}" data-logo-box="${fitted.width}x${fitted.height}" style="${base}${boxSizing(fitted)}">${LOGO_END}`;
}

/** Width and height of an image of `natural` size drawn inside `box` (ratio kept, never enlarged). */
export function fitLogo(natural: { width: number; height: number }, box: LogoBox): { width: number; height: number } {
  if (!(natural.width > 0) || !(natural.height > 0)) return { width: box.width, height: box.height };
  const scale = Math.min(box.width / natural.width, box.height / natural.height, 1);
  return { width: Math.max(1, Math.round(natural.width * scale)), height: Math.max(1, Math.round(natural.height * scale)) };
}

const LOGO_IMG_PATTERN = new RegExp(`<img src="cid:${EMAIL_LOGO_CID}"([^>]*?) data-logo-box="(\\d+)x(\\d+)" style="([^"]*)">`, "g");

/** Writes the real width / height (attributes and style) on every logo <img> of the HTML. */
export function sizeEmailLogo(html: string, natural: { width: number; height: number }): string {
  return html.replace(LOGO_IMG_PATTERN, (_tag, before: string, boxWidth: string, boxHeight: string, style: string) => {
    const box = { width: Number(boxWidth), height: Number(boxHeight) };
    const size = fitLogo(natural, box);
    const base = style.replace(boxSizing(box), "");
    return `<img src="cid:${EMAIL_LOGO_CID}"${before} width="${size.width}" height="${size.height}" style="${base}width:${size.width}px;height:auto;max-width:100%;">`;
  });
}

/** Storage key of a public object URL built by buildPublicObjectUrl (null for any other URL). */
export function storageKeyOfLogoUrl(logoUrl: string): string | null {
  try {
    const url = new URL(logoUrl);
    const bucket = process.env.AWS_S3_BUCKET || "";
    if (!bucket || !url.hostname.startsWith(`${bucket}.s3.`)) return null;
    const key = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    return key || null;
  } catch {
    return null;
  }
}

/**
 * Client report 18 Dec 2026 (I16): every storage key a stored logo URL may stand for, most likely first. The URL can
 * be our bucket's public URL, the app's own asset route (/api/public/asset/<key>), or the URL of another bucket (a
 * company moved from another environment: the object usually has the same key in ours).
 */
export function candidateStorageKeysOfLogoUrl(logoUrl: string): string[] {
  const keys: string[] = [];
  const add = (key: string | null | undefined) => {
    const value = (key ?? "").replace(/^\/+/, "");
    if (!value || value.includes("\0") || value.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) return;
    if (!keys.includes(value)) keys.push(value);
  };
  add(storageKeyOfLogoUrl(logoUrl));
  try {
    const url = new URL(logoUrl, "http://app.invalid");
    const path = decodeURIComponent(url.pathname);
    const route = "/api/public/asset/";
    if (path.startsWith(route)) add(path.slice(route.length));
    if (/\.amazonaws\.com$/i.test(url.hostname)) {
      if (/^s3[.-]/i.test(url.hostname)) add(path.replace(/^\/+/, "").split("/").slice(1).join("/")); // path style: /<bucket>/<key>
      else add(path);
    }
  } catch {
    // not a URL: no key
  }
  return keys;
}

async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += buffer.length;
    if (size > MAX_LOGO_BYTES) throw new Error("logo too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function loadLogoBytes(logoUrl: string): Promise<Buffer | null> {
  for (const key of candidateStorageKeysOfLogoUrl(logoUrl)) {
    try {
      const bytes = await readStream(await getStorageDriver().getObjectStream(key));
      if (bytes.length > 0) return bytes;
    } catch {
      // next key, then the URL
    }
  }
  if (!/^https?:\/\//i.test(logoUrl)) return null;
  try {
    // Bounded: 5 s, and never more than MAX_LOGO_BYTES read.
    const response = await fetch(logoUrl, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
    if (!response.ok) return null;
    const declared = Number(response.headers?.get?.("content-length") ?? 0);
    if (declared > MAX_LOGO_BYTES) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > 0 && bytes.length <= MAX_LOGO_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Client report 24 Dec 2026 P3-30: a logo file with wide empty margins left a white space at the top of the e-mails.
 * The transparent or white margins are cut; a logo on a coloured background is left as it is.
 */
async function withoutBlankMargins(bytes: Buffer): Promise<Buffer> {
  try {
    const { default: sharp } = await import("sharp");
    const png = await sharp(bytes, { density: 200 }).ensureAlpha().png().toBuffer();
    const corner = await sharp(png).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    const blank = corner[3] < 8 || (corner[0] > 245 && corner[1] > 245 && corner[2] > 245);
    return blank ? await sharp(png).trim({ threshold: 12 }).png().toBuffer() : bytes;
  } catch {
    return bytes; // nothing but margins, or an unreadable file: used as it is
  }
}

/**
 * The logo read from storage (any format: SVG, WebP, HEIC…) as a PNG that fits in `box`, or null when there is none
 * or it cannot be read. Never throws. Used by e-mails and, client report 17 Dec 2026 (I16 follow-up), by every PDF:
 * neither depends on the bucket being publicly readable.
 */
export async function loadLogoPng(logoUrl: string | null | undefined, box: { width: number; height: number }, options: { trim?: boolean } = {}): Promise<Buffer | null> {
  const url = logoUrl?.trim();
  if (!url) return null;
  try {
    const bytes = await loadLogoBytes(url);
    if (!bytes) return null;
    const { default: sharp } = await import("sharp");
    const source = options.trim ? await withoutBlankMargins(bytes) : bytes;
    return await sharp(source, { density: 200 })
      .resize({ width: box.width, height: box.height, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

/** The logo as an inline PNG attachment, or null when there is none or it cannot be read. Never throws. */
export async function loadInlineLogo(logoUrl: string | null | undefined): Promise<InlineAttachment | null> {
  return (await loadSizedInlineLogo(logoUrl))?.attachment ?? null;
}

/** The inline logo with the pixel size of the PNG sent (twice the display box at most, for sharp screens). */
export async function loadSizedInlineLogo(logoUrl: string | null | undefined): Promise<{ attachment: InlineAttachment; width: number; height: number } | null> {
  const png = await loadLogoPng(logoUrl, { width: EMAIL_LOGO_MAX_WIDTH * 2, height: 160 }, { trim: true });
  if (!png) return null;
  try {
    const { default: sharp } = await import("sharp");
    const meta = await sharp(png).metadata();
    if (!meta.width || !meta.height) return null;
    return {
      attachment: { filename: "logo.png", content: png, contentType: "image/png", cid: EMAIL_LOGO_CID, contentDisposition: "inline" },
      width: meta.width,
      height: meta.height,
    };
  } catch {
    return null;
  }
}

/** Removes the logo block of an e-mail (no logo available). */
export function stripEmailLogo(html: string): string {
  let out = html;
  for (;;) {
    const start = out.indexOf(LOGO_START);
    if (start < 0) return out;
    const end = out.indexOf(LOGO_END, start);
    if (end < 0) return out.slice(0, start);
    out = out.slice(0, start) + out.slice(end + LOGO_END.length);
  }
}

/**
 * The HTML and the attachment to send: the inline logo when the HTML asks for it and it loads; otherwise the HTML
 * without its logo block. Client report 18 Dec 2026 (I16): without a logo URL the logo of `companyId`'s profile is
 * used, so a sender only has to know the company; the <img> gets its exact width and height.
 */
export async function withInlineLogo(
  html: string,
  logoUrl: string | null | undefined,
  companyId?: unknown
): Promise<{ html: string; attachments: InlineAttachment[] }> {
  if (!html.includes(LOGO_START)) return { html, attachments: [] };
  const url = logoUrl?.trim() || (await companyLogoUrlOf(companyId));
  const logo = await loadSizedInlineLogo(url);
  return logo ? { html: sizeEmailLogo(html, logo), attachments: [logo.attachment] } : { html: stripEmailLogo(html), attachments: [] };
}

/** The company's logo URL (its profile), or null. Never throws. */
export async function companyLogoUrlOf(companyId: unknown): Promise<string | null> {
  if (!companyId) return null;
  try {
    const { default: CompanyProfile } = await import("@/db/models/CompanyProfile");
    const row = await CompanyProfile.findOne({ companyId }).select("logoUrl").lean<{ logoUrl?: string | null } | null>();
    return row?.logoUrl?.trim() || null;
  } catch {
    return null;
  }
}
