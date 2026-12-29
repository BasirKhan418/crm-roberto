import { createHmac, timingSafeEqual } from "crypto";
import { createReadStream, promises as fs } from "fs";
import path from "path";
import { Readable } from "stream";

import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { isNotFoundInStorage, StoredFileMissingError } from "@/lib/storage/missing-file";
import { getS3Client } from "@/utils/s3/s3Client";

/**
 * Storage abstraction. STORAGE_DRIVER=local (tests) writes to .local-storage/<key>;
 * anything else uses the existing S3 client. Existing upload routes are not migrated yet (M01 does that).
 */
export type PutObjectParams = { key: string; body: Buffer | Uint8Array | string; contentType?: string };
export type PresignPutParams = { key: string; contentType: string; expiresIn?: number; cacheControl?: string };
export type PresignGetParams = {
  key: string;
  expiresIn?: number;
  downloadFileName?: string;
  /** Content-Disposition type (default "attachment"); "inline" lets the browser display PDFs/images. */
  disposition?: "inline" | "attachment";
  /** Response Content-Type override (S3 only). */
  contentType?: string;
};

export interface StorageDriver {
  readonly name: "s3" | "local";
  putObject(params: PutObjectParams): Promise<void>;
  /** Throws StoredFileMissingError when the object is not there. */
  getObjectStream(key: string): Promise<Readable>;
  /** False only when the storage says it does not have the object; an unreachable storage is not a missing file. */
  exists(key: string): Promise<boolean>;
  /** Every key that starts with `prefix`. */
  listKeys(prefix: string): Promise<Set<string>>;
  copyObject(from: string, to: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
  presignPut(params: PresignPutParams): Promise<string>;
  presignGet(params: PresignGetParams): Promise<string>;
}

export const DEFAULT_PRESIGN_EXPIRES_SECONDS = 300;

function assertSafeKey(key: string): string {
  const normalized = key.replace(/\\/g, "/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    normalized.split("/").some((segment) => segment === ".." || segment === "." || segment === "") ||
    normalized.includes("\0")
  ) {
    throw new Error("Invalid storage key");
  }
  return normalized;
}

/** RFC 6266 Content-Disposition with an ASCII fallback and the UTF-8 original name (accents kept). */
export function buildContentDisposition(disposition: "inline" | "attachment", fileName: string): string {
  const cleaned = String(fileName || "file").replace(/[\r\n"\\]/g, "-").trim() || "file";
  const ascii = cleaned.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_");
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(cleaned)}`;
}

// ── S3 ────────────────────────────────────────────────────────────────────────

function requireBucket(): string {
  const bucket = process.env.AWS_S3_BUCKET || "";
  if (!bucket) {
    throw new Error("AWS_S3_BUCKET is not configured");
  }
  return bucket;
}

export function createS3StorageDriver(): StorageDriver {
  return {
    name: "s3",
    async putObject({ key, body, contentType }) {
      await getS3Client().send(
        new PutObjectCommand({ Bucket: requireBucket(), Key: assertSafeKey(key), Body: body, ContentType: contentType })
      );
    },
    async getObjectStream(key) {
      let result;
      try {
        result = await getS3Client().send(new GetObjectCommand({ Bucket: requireBucket(), Key: assertSafeKey(key) }));
      } catch (error) {
        throw isNotFoundInStorage(error) ? new StoredFileMissingError(key) : error;
      }
      if (!result.Body) {
        throw new Error("Object body is empty");
      }
      return result.Body as Readable;
    },
    async exists(key) {
      try {
        await getS3Client().send(new HeadObjectCommand({ Bucket: requireBucket(), Key: assertSafeKey(key) }));
        return true;
      } catch (error) {
        if (isNotFoundInStorage(error)) return false;
        console.warn("[storage] could not check a file", { error: (error as Error)?.name });
        return true;
      }
    },
    async listKeys(prefix) {
      const keys = new Set<string>();
      let token: string | undefined;
      do {
        const page = await getS3Client().send(new ListObjectsV2Command({ Bucket: requireBucket(), Prefix: prefix, ContinuationToken: token }));
        for (const item of page.Contents ?? []) if (item.Key) keys.add(item.Key);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
    async copyObject(from, to) {
      const source = `${requireBucket()}/${assertSafeKey(from)}`.split("/").map(encodeURIComponent).join("/");
      await getS3Client().send(new CopyObjectCommand({ Bucket: requireBucket(), CopySource: source, Key: assertSafeKey(to) }));
    },
    async deleteObject(key) {
      await getS3Client().send(new DeleteObjectCommand({ Bucket: requireBucket(), Key: assertSafeKey(key) }));
    },
    async presignPut({ key, contentType, expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS, cacheControl }) {
      return getSignedUrl(
        getS3Client(),
        new PutObjectCommand({ Bucket: requireBucket(), Key: assertSafeKey(key), ContentType: contentType, CacheControl: cacheControl }),
        { expiresIn }
      );
    },
    async presignGet({ key, expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS, downloadFileName, disposition = "attachment", contentType }) {
      return getSignedUrl(
        getS3Client(),
        new GetObjectCommand({
          Bucket: requireBucket(),
          Key: assertSafeKey(key),
          ResponseContentDisposition: downloadFileName ? buildContentDisposition(disposition, downloadFileName) : undefined,
          ResponseContentType: contentType || undefined,
        }),
        { expiresIn }
      );
    },
  };
}

/**
 * Direct (non-signed) URL of an object, used ONLY for public areas (company logos, catalogue images)
 * that PDFs, emails and <img> tags embed. Private files go through authorized download routes.
 */
export function buildPublicObjectUrl(key: string): string {
  const bucket = process.env.AWS_S3_BUCKET || "";
  const region = process.env.AWS_REGION || "eu-west-3";
  return `https://${bucket}.s3.${region}.amazonaws.com/${assertSafeKey(key)}`;
}

// ── Local (tests only) ────────────────────────────────────────────────────────

export const LOCAL_STORAGE_ROUTE_PREFIX = "/api/__test__/storage";

export function getLocalStorageRoot(): string {
  // turbopackIgnore: a runtime data folder, never part of the build output (otherwise Turbopack traces every stored
  // file into the server bundle: "file pattern matches 11,727 files").
  return process.env.LOCAL_STORAGE_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), ".local-storage");
}

function localPathFor(key: string): string {
  const root = path.resolve(/* turbopackIgnore: true */ getLocalStorageRoot());
  const target = path.resolve(/* turbopackIgnore: true */ root, assertSafeKey(key));
  if (!target.startsWith(root + path.sep)) {
    throw new Error("Invalid storage key");
  }
  return target;
}

function localSigningSecret(): string {
  return process.env.LOCAL_STORAGE_SECRET || process.env.JWT_SECRET || "local-storage-test-secret";
}

export function signLocalStorageUrl(method: "GET" | "PUT", key: string, expiresAtSeconds: number): string {
  return createHmac("sha256", localSigningSecret()).update(`${method}:${key}:${expiresAtSeconds}`).digest("hex");
}

export function verifyLocalStorageSignature(params: {
  method: "GET" | "PUT";
  key: string;
  expires: string | null;
  signature: string | null;
  nowSeconds?: number;
}): boolean {
  const expiresAt = Number(params.expires);
  if (!params.signature || !Number.isFinite(expiresAt)) return false;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (expiresAt < now) return false;
  const expected = Buffer.from(signLocalStorageUrl(params.method, params.key, expiresAt), "hex");
  const received = Buffer.from(params.signature, "hex");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function localBaseUrl(): string {
  return (process.env.LOCAL_STORAGE_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3100").replace(/\/+$/, "");
}

function buildLocalUrl(method: "GET" | "PUT", key: string, expiresIn: number): string {
  const safeKey = assertSafeKey(key);
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
  const encodedKey = safeKey.split("/").map(encodeURIComponent).join("/");
  const query = new URLSearchParams({ expires: String(expiresAt), sig: signLocalStorageUrl(method, safeKey, expiresAt) });
  return `${localBaseUrl()}${LOCAL_STORAGE_ROUTE_PREFIX}/${encodedKey}?${query.toString()}`;
}

export function createLocalStorageDriver(): StorageDriver {
  return {
    name: "local",
    async putObject({ key, body }) {
      const target = localPathFor(key);
      await fs.mkdir(/* turbopackIgnore: true */ path.dirname(target), { recursive: true });
      await fs.writeFile(/* turbopackIgnore: true */ target, typeof body === "string" ? body : Buffer.from(body));
    },
    async getObjectStream(key) {
      const target = localPathFor(key);
      try {
        await fs.access(/* turbopackIgnore: true */ target);
      } catch {
        throw new StoredFileMissingError(key);
      }
      return createReadStream(/* turbopackIgnore: true */ target);
    },
    async exists(key) {
      return fs.access(/* turbopackIgnore: true */ localPathFor(key)).then(
        () => true,
        () => false
      );
    },
    async listKeys(prefix) {
      const root = path.resolve(/* turbopackIgnore: true */ getLocalStorageRoot());
      const names = await fs.readdir(/* turbopackIgnore: true */ localPathFor(prefix.replace(/\/+$/, "")), { recursive: true, withFileTypes: true }).catch(() => []);
      return new Set(names.filter((item) => item.isFile()).map((item) => path.relative(root, path.join(item.parentPath, item.name)).split(path.sep).join("/")));
    },
    async copyObject(from, to) {
      const target = localPathFor(to);
      await fs.mkdir(/* turbopackIgnore: true */ path.dirname(target), { recursive: true });
      await fs.copyFile(/* turbopackIgnore: true */ localPathFor(from), /* turbopackIgnore: true */ target);
    },
    async deleteObject(key) {
      await fs.rm(/* turbopackIgnore: true */ localPathFor(key), { force: true });
    },
    async presignPut({ key, expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS }) {
      return buildLocalUrl("PUT", key, expiresIn);
    },
    async presignGet({ key, expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS }) {
      return buildLocalUrl("GET", key, expiresIn);
    },
  };
}

export function getStorageDriver(): StorageDriver {
  return process.env.STORAGE_DRIVER === "local" ? createLocalStorageDriver() : createS3StorageDriver();
}
