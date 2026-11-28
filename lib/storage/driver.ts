import { createHmac, timingSafeEqual } from "crypto";
import { createReadStream, promises as fs } from "fs";
import path from "path";
import { Readable } from "stream";

import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { getS3Client } from "@/utils/s3/s3Client";

/**
 * Storage abstraction. STORAGE_DRIVER=local (tests) writes to .local-storage/<key>;
 * anything else uses the existing S3 client. Existing upload routes are not migrated yet (M01 does that).
 */
export type PutObjectParams = { key: string; body: Buffer | Uint8Array | string; contentType?: string };
export type PresignPutParams = { key: string; contentType: string; expiresIn?: number };
export type PresignGetParams = { key: string; expiresIn?: number; downloadFileName?: string };

export interface StorageDriver {
  readonly name: "s3" | "local";
  putObject(params: PutObjectParams): Promise<void>;
  getObjectStream(key: string): Promise<Readable>;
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
      const result = await getS3Client().send(new GetObjectCommand({ Bucket: requireBucket(), Key: assertSafeKey(key) }));
      if (!result.Body) {
        throw new Error("Object body is empty");
      }
      return result.Body as Readable;
    },
    async deleteObject(key) {
      await getS3Client().send(new DeleteObjectCommand({ Bucket: requireBucket(), Key: assertSafeKey(key) }));
    },
    async presignPut({ key, contentType, expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS }) {
      return getSignedUrl(
        getS3Client(),
        new PutObjectCommand({ Bucket: requireBucket(), Key: assertSafeKey(key), ContentType: contentType }),
        { expiresIn }
      );
    },
    async presignGet({ key, expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS, downloadFileName }) {
      return getSignedUrl(
        getS3Client(),
        new GetObjectCommand({
          Bucket: requireBucket(),
          Key: assertSafeKey(key),
          ResponseContentDisposition: downloadFileName
            ? `attachment; filename="${downloadFileName.replace(/["\r\n]/g, "")}"`
            : undefined,
        }),
        { expiresIn }
      );
    },
  };
}

// ── Local (tests only) ────────────────────────────────────────────────────────

export const LOCAL_STORAGE_ROUTE_PREFIX = "/api/__test__/storage";

export function getLocalStorageRoot(): string {
  return process.env.LOCAL_STORAGE_DIR || path.join(process.cwd(), ".local-storage");
}

function localPathFor(key: string): string {
  const root = path.resolve(getLocalStorageRoot());
  const target = path.resolve(root, assertSafeKey(key));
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
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, typeof body === "string" ? body : Buffer.from(body));
    },
    async getObjectStream(key) {
      const target = localPathFor(key);
      await fs.access(target);
      return createReadStream(target);
    },
    async deleteObject(key) {
      await fs.rm(localPathFor(key), { force: true });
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
