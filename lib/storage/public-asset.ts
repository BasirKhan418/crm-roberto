/**
 * Client report 17 Dec 2026 (I16 / browser re-test): company logos and catalogue files are stored in the public areas
 * of the bucket, and the database keeps their bucket URL. When the bucket (or a test storage) is not publicly
 * readable, every page drawing that URL showed a broken image: quote signing page, invoice and quote pages, amendment
 * page, catalogue, product picker of the quote editor… Pages now draw them through the app's own route, which reads
 * the object from storage: /api/public/asset/<key>.
 *
 * Browser-safe (no env): any "https://<bucket>.s3.<region>.amazonaws.com/<key>" whose key is in a public area.
 */
export const PUBLIC_ASSET_ROUTE = "/api/public/asset";

/** The public areas: logos and catalogue (M01 "companies/<id>/<area>/…"), and pre-M01 "logos/…". */
const PUBLIC_KEY_PATTERN = /^(?:companies\/[a-f0-9]{24}\/(?:logos|catalogue)\/|logos\/)[^\\\0]+$/i;

/** True for a storage key of a public area, without empty, "." or ".." segments. */
export function isPublicAssetKey(key: string): boolean {
  if (!PUBLIC_KEY_PATTERN.test(key)) return false;
  return !key.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

/** The storage key of a bucket URL in a public area, or null. */
export function publicAssetKeyOfUrl(url: string | null | undefined): string | null {
  const value = url?.trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (!/\.s3[.-][a-z0-9-]*\.?amazonaws\.com$/i.test(parsed.hostname)) return null;
    const key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    return isPublicAssetKey(key) ? key : null;
  } catch {
    return null;
  }
}

/** The src / href to use for a stored logo or catalogue file: the app route for a bucket URL, the URL itself otherwise. */
export function publicAssetSrc(url: string | null | undefined): string | null {
  const value = url?.trim();
  if (!value) return null;
  const key = publicAssetKeyOfUrl(value);
  return key ? `${PUBLIC_ASSET_ROUTE}/${key.split("/").map(encodeURIComponent).join("/")}` : value;
}

/** A company logo: same rule. */
export const companyLogoSrc = publicAssetSrc;
