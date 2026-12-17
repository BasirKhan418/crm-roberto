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

const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const LOAD_TIMEOUT_MS = 5000;

/** The <img> of the logo, inside its markers (the src is the inline attachment). */
export function emailLogoImg(alt: string, style: string): string {
  return `${LOGO_START}<img src="cid:${EMAIL_LOGO_CID}" alt="${alt}" style="${style}">${LOGO_END}`;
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
  const key = storageKeyOfLogoUrl(logoUrl);
  if (key) {
    try {
      return await readStream(await getStorageDriver().getObjectStream(key));
    } catch {
      // fall back to the URL
    }
  }
  if (!/^https?:\/\//i.test(logoUrl)) return null;
  try {
    const response = await fetch(logoUrl, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > 0 && bytes.length <= MAX_LOGO_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * The logo read from storage (any format: SVG, WebP, HEIC…) as a PNG that fits in `box`, or null when there is none
 * or it cannot be read. Never throws. Used by e-mails and, client report 17 Dec 2026 (I16 follow-up), by every PDF:
 * neither depends on the bucket being publicly readable.
 */
export async function loadLogoPng(logoUrl: string | null | undefined, box: { width: number; height: number }): Promise<Buffer | null> {
  const url = logoUrl?.trim();
  if (!url) return null;
  try {
    const bytes = await loadLogoBytes(url);
    if (!bytes) return null;
    const { default: sharp } = await import("sharp");
    return await sharp(bytes, { density: 200 })
      .resize({ width: box.width, height: box.height, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

/** The logo as an inline PNG attachment, or null when there is none or it cannot be read. Never throws. */
export async function loadInlineLogo(logoUrl: string | null | undefined): Promise<InlineAttachment | null> {
  const png = await loadLogoPng(logoUrl, { width: 400, height: 160 });
  return png ? { filename: "logo.png", content: png, contentType: "image/png", cid: EMAIL_LOGO_CID, contentDisposition: "inline" } : null;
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
 * without its logo block.
 */
export async function withInlineLogo(html: string, logoUrl: string | null | undefined): Promise<{ html: string; attachments: InlineAttachment[] }> {
  if (!html.includes(LOGO_START)) return { html, attachments: [] };
  const logo = await loadInlineLogo(logoUrl);
  return logo ? { html, attachments: [logo] } : { html: stripEmailLogo(html), attachments: [] };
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
