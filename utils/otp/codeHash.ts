import { createHash, timingSafeEqual } from "crypto";

/** The stored form of a one-time code: bound to its key (purpose + email) and peppered. */
export function hashOneTimeCode(key: string, code: string): string {
  return createHash("sha256").update(`${key}:${code}:${process.env.PASSWORD_PEPPER || ""}`).digest("hex");
}

export function sameCodeHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}
